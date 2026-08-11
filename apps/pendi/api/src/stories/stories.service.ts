import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CircleMembershipRepository,
  FriendshipRepository,
  StoryRepository,
  StoryViewRepository,
  UserBlockRepository,
  UserRepository,
  type StoryAudienceRow,
  type StoryRow,
} from '@pendi/data';
import {
  STORY_MAX_BYTES,
  STORY_WINDOW_MS,
  type CreateStoryPresignRequest,
  type FinalizeStoryRequest,
  type MyStory,
  type MyStorySlide,
  type PublicUser,
  type StoryAudience,
  type StoryFeed,
  type StoryGroup,
  type StoryMime,
  type StoryPresignResponse,
  type StorySlide,
} from '@pendi/types';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UserResolver } from '../db/user-resolver.service';

/** Story media presigned-GET lifetime — short; the viewer re-mints on demand. */
const STORY_GET_TTL = 5 * 60; // 5 min
/** A draft presigned but never finalized is reaped after this long. */
const STORY_DRAFT_TTL_MS = 60 * 60 * 1000; // 1h

/** The viewer's social graph, resolved once per request. */
interface ViewerContext {
  friendIds: Set<string>;
  circleIds: Set<string>;
}

/**
 * Ephemeral 24h stories with a per-story audience ACL. Generalizes
 * `CirclesService.canSeeUser`: a story is visible to its author, to anyone
 * listed explicitly, to all of the author's friends (when `allFriends`), or to
 * members of any circle in the audience — and never across a block.
 */
@Injectable()
export class StoriesService {
  private readonly log = new Logger('StoriesService');

  constructor(
    private readonly stories: StoryRepository,
    private readonly storyViews: StoryViewRepository,
    private readonly friendships: FriendshipRepository,
    private readonly members: CircleMembershipRepository,
    private readonly blocks: UserBlockRepository,
    private readonly users: UserRepository,
    private readonly userResolver: UserResolver,
    private readonly storage: StorageService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Upload lifecycle ───────────────────────────────────────────────────────

  async presign(
    userId: string,
    req: CreateStoryPresignRequest,
  ): Promise<StoryPresignResponse> {
    const id = randomUUID();
    const key = `stories/${userId}/${id}`;
    await this.stories.createDraft(id, {
      user: userId,
      mediaKey: key,
      mimeType: req.contentType,
      kind: req.contentType.startsWith('video/') ? 'video' : 'image',
      status: 'uploading',
      audience: { allFriends: false, circleIds: [], userIds: [] },
      createdAt: new Date().toISOString(),
    });
    const presigned = await this.storage.presignPut(key, req.contentType, {
      sha256Hex: req.sha256,
    });
    return {
      storyId: id,
      key,
      uploadUrl: presigned.url,
      requiredHeaders: presigned.requiredHeaders,
      expiresAt: presigned.expiresAt,
    };
  }

  async finalize(
    userId: string,
    req: FinalizeStoryRequest,
  ): Promise<StorySlide> {
    const row = await this.stories.byId(req.storyId);
    if (!row || row.user !== userId) {
      throw new NotFoundException('Story not found');
    }
    if (row.status === 'completed') {
      return this.toSlide(row, true); // idempotent retry
    }
    const head = await this.storage.headObjectAfterUpload(row.mediaKey);
    if (!head) {
      await this.stories.finalize(req.storyId, { status: 'failed' });
      throw new BadRequestException('Upload not found');
    }
    if (head.size > STORY_MAX_BYTES) {
      await this.storage.deleteObject(row.mediaKey).catch(() => undefined);
      await this.stories.finalize(req.storyId, { status: 'failed' });
      throw new BadRequestException('Story media is too large');
    }
    const audience = await this.validateAudience(userId, req.audience);
    const nowMs = Date.now();
    const patch: Partial<StoryRow> = {
      status: 'completed',
      audience,
      publishedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + STORY_WINDOW_MS).toISOString(),
    };
    if (req.width !== undefined) patch.width = req.width;
    if (req.height !== undefined) patch.height = req.height;
    if (req.durationSeconds !== undefined) {
      patch.durationSeconds = req.durationSeconds;
    }
    if (req.caption) patch.caption = req.caption;
    const updated = (await this.stories.finalize(req.storyId, patch)) ?? {
      ...row,
      ...patch,
    };

    // Tell the resolved audience a story landed (push is wired by the
    // notifications service; realtime refreshes the rings for open clients).
    const recipients = await this.resolveAudienceUserIds(userId, audience);
    if (recipients.length) {
      this.realtime?.emitToUsers(recipients, {
        type: 'story.created',
        authorId: userId,
      });
      void this.pushStory(recipients, userId, req.storyId);
    }
    return this.toSlide(updated, true);
  }

  /** Push a new story to its resolved audience (best-effort). */
  private async pushStory(
    recipientIds: string[],
    authorId: string,
    storyId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const author = await this.users.publicById(authorId);
      const who = author?.name || 'Someone';
      await this.notifications.notifyUsers(
        recipientIds,
        {
          title: `${who} shared a story`,
          body: 'Tap to watch.',
          // `storyId` has always been on the wire; omitting it left the tap
          // landing on the story list instead of the story.
          data: { kind: 'story', actorId: authorId, storyId },
        },
        'stories',
      );
    } catch {
      /* best-effort */
    }
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** The viewer's story feed: connections' active stories they're allowed to
   *  see, grouped by author, unseen-first. */
  async feed(viewerId: string): Promise<StoryFeed> {
    const ctx = await this.viewerContext(viewerId);
    const mates = await this.circleMateIds([...ctx.circleIds], viewerId);
    const blocked = new Set(await this.blocks.blockedEitherWayIds(viewerId));
    const authorIds = [...new Set([...ctx.friendIds, ...mates])].filter(
      (id) => id !== viewerId && !blocked.has(id),
    );
    const now = new Date().toISOString();
    const rows = (
      await this.stories.listActiveByAuthors(authorIds, now)
    ).filter((r) => this.matchesAudience(viewerId, r, ctx));
    if (!rows.length) return [];

    const seen = await this.storyViews.seenStoryIds(
      viewerId,
      rows.map((r) => r.id),
    );
    const authors = await this.resolvePublicUsers(rows.map((r) => r.user));
    const byAuthor = new Map<string, StoryRow[]>();
    for (const r of rows) {
      const list = byAuthor.get(r.user) ?? [];
      list.push(r);
      byAuthor.set(r.user, list);
    }
    const groups: StoryGroup[] = [];
    for (const [authorId, list] of byAuthor) {
      const author = authors.get(authorId);
      if (!author) continue;
      list.sort((a, b) =>
        (a.publishedAt ?? '').localeCompare(b.publishedAt ?? ''),
      );
      const slides = await Promise.all(
        list.map((r) => this.toSlide(r, seen.has(r.id))),
      );
      groups.push({
        author,
        slides,
        hasUnseen: slides.some((s) => !s.seen),
        latestAt: slides[slides.length - 1]?.publishedAt ?? now,
      });
    }
    // Unseen groups first, then most recent.
    groups.sort((a, b) => {
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestAt.localeCompare(a.latestAt);
    });
    return groups;
  }

  /** One author's active slides the viewer is allowed to see.
   *
   *  Every refusal in this file says the same sentence on purpose. A block and
   *  an audience the viewer is not in are both 403s, and wording them apart
   *  would let someone tell which one they hit — so the copy stays uniform and
   *  says only what is true either way: it can't be shown. */
  async authorStory(viewerId: string, authorId: string): Promise<StorySlide[]> {
    if (
      viewerId !== authorId &&
      (await this.blocks.isBlockedEitherWay(viewerId, authorId))
    ) {
      throw new ForbiddenException('That story isn’t available.');
    }
    const ctx = await this.viewerContext(viewerId);
    const now = new Date().toISOString();
    const rows = (
      await this.stories.listActiveByAuthors([authorId], now)
    ).filter((r) => this.matchesAudience(viewerId, r, ctx));
    if (!rows.length) throw new NotFoundException('No story');
    rows.sort((a, b) =>
      (a.publishedAt ?? '').localeCompare(b.publishedAt ?? ''),
    );
    const seen = await this.storyViews.seenStoryIds(
      viewerId,
      rows.map((r) => r.id),
    );
    return Promise.all(rows.map((r) => this.toSlide(r, seen.has(r.id))));
  }

  /** The signed-in user's own active stories, with viewer counts. */
  async mine(userId: string): Promise<MyStory> {
    const now = new Date().toISOString();
    const rows = await this.stories.listMineActive(userId, now);
    if (!rows.length) return { slides: [] };
    const counts = await this.storyViews.viewerCountByStory(
      rows.map((r) => r.id),
    );
    const slides: MyStorySlide[] = await Promise.all(
      rows.map(async (r) => ({
        ...(await this.toSlide(r, true)),
        viewerCount: counts.get(r.id) ?? 0,
      })),
    );
    return { slides };
  }

  async markSeen(viewerId: string, storyId: string): Promise<void> {
    const row = await this.stories.byId(storyId);
    if (!row || row.status !== 'completed') {
      throw new NotFoundException('Story not found');
    }
    if (row.user === viewerId) return; // own view — nothing to record
    if (await this.blocks.isBlockedEitherWay(viewerId, row.user)) {
      throw new ForbiddenException('That story isn’t available.');
    }
    const ctx = await this.viewerContext(viewerId);
    if (!this.matchesAudience(viewerId, row, ctx)) {
      throw new ForbiddenException('That story isn’t available.');
    }
    await this.storyViews.markSeen(storyId, viewerId, new Date().toISOString());
  }

  async deleteStory(userId: string, storyId: string): Promise<void> {
    const row = await this.stories.deleteOwn(userId, storyId);
    if (!row) throw new NotFoundException('Story not found');
    await this.storage.deleteObject(row.mediaKey).catch(() => undefined);
    await this.storyViews.removeForStories([storyId]).catch(() => undefined);
  }

  /** Reclaim expired stories + abandoned drafts (called hourly by the poller). */
  async sweepExpired(): Promise<number> {
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - STORY_DRAFT_TTL_MS).toISOString();
    const reaped = await this.stories.reapExpired(now, stale);
    if (!reaped.length) return 0;
    for (const r of reaped) {
      await this.storage.deleteObject(r.mediaKey).catch(() => undefined);
    }
    await this.storyViews
      .removeForStories(reaped.map((r) => r.id))
      .catch(() => undefined);
    return reaped.length;
  }

  // ── Audience: validation, resolution, visibility ─────────────────────────────

  /** Validate a chosen audience against the creator's real friends/circles —
   *  silently dropping stale ids, rejecting only an empty result. */
  private async validateAudience(
    userId: string,
    audience: StoryAudience,
  ): Promise<StoryAudienceRow> {
    const [friendIds, circleIds] = await Promise.all([
      this.acceptedFriendIds(userId),
      this.myCircleIds(userId),
    ]);
    const friendSet = new Set(friendIds);
    const circleSet = new Set(circleIds);
    const userIds = (audience.userIds ?? []).filter(
      (id) => id !== userId && friendSet.has(id),
    );
    const circles = (audience.circleIds ?? []).filter((id) =>
      circleSet.has(id),
    );
    if (!audience.allFriends && !userIds.length && !circles.length) {
      throw new BadRequestException('Choose at least one valid audience');
    }
    return { allFriends: !!audience.allFriends, circleIds: circles, userIds };
  }

  /** Everyone (other than the author, minus blocks) who can see the story —
   *  the realtime/push recipient set. */
  private async resolveAudienceUserIds(
    authorId: string,
    audience: StoryAudienceRow,
  ): Promise<string[]> {
    const ids = new Set<string>(audience.userIds ?? []);
    if (audience.allFriends) {
      for (const id of await this.acceptedFriendIds(authorId)) ids.add(id);
    }
    for (const circleId of audience.circleIds ?? []) {
      for (const m of await this.members.listByCircle(circleId))
        ids.add(m.user);
    }
    ids.delete(authorId);
    if (!ids.size) return [];
    const blocked = new Set(await this.blocks.blockedEitherWayIds(authorId));
    return [...ids].filter((id) => !blocked.has(id));
  }

  private matchesAudience(
    viewerId: string,
    row: StoryRow,
    ctx: ViewerContext,
  ): boolean {
    if (row.user === viewerId) return true;
    const a = row.audience;
    if (a.userIds?.includes(viewerId)) return true;
    if (a.allFriends && ctx.friendIds.has(row.user)) return true;
    if (a.circleIds?.some((c) => ctx.circleIds.has(c))) return true;
    return false;
  }

  private async viewerContext(userId: string): Promise<ViewerContext> {
    const [friends, circles] = await Promise.all([
      this.acceptedFriendIds(userId),
      this.myCircleIds(userId),
    ]);
    return { friendIds: new Set(friends), circleIds: new Set(circles) };
  }

  private async acceptedFriendIds(userId: string): Promise<string[]> {
    const rows = await this.friendships.listFor(userId);
    return rows
      .filter((r) => r.status === 'accepted')
      .map((r) => (r.requester === userId ? r.addressee : r.requester));
  }

  private async myCircleIds(userId: string): Promise<string[]> {
    return (await this.members.listByUser(userId)).map((m) => m.circle);
  }

  private async circleMateIds(
    circleIds: string[],
    self: string,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    for (const cid of circleIds) {
      for (const m of await this.members.listByCircle(cid)) {
        if (m.user !== self) out.add(m.user);
      }
    }
    return out;
  }

  // ── Wire mapping ─────────────────────────────────────────────────────────────

  private async toSlide(row: StoryRow, seen: boolean): Promise<StorySlide> {
    const got = await this.storage.presignGet(row.mediaKey, STORY_GET_TTL);
    const slide: StorySlide = {
      id: row.id,
      kind: row.kind,
      mediaUrl: got.url,
      mimeType: row.mimeType as StoryMime,
      publishedAt: row.publishedAt ?? row.createdAt,
      expiresAt: row.expiresAt ?? row.createdAt,
      seen,
    };
    if (row.width !== undefined) slide.width = row.width;
    if (row.height !== undefined) slide.height = row.height;
    if (row.durationSeconds !== undefined) {
      slide.durationSeconds = row.durationSeconds;
    }
    if (row.caption) slide.caption = row.caption;
    return slide;
  }

  private resolvePublicUsers(ids: string[]): Promise<Map<string, PublicUser>> {
    return this.userResolver.resolve(ids);
  }
}
