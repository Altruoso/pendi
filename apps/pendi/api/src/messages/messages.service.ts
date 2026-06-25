import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AI_CONVERSATION_ID,
  circleConversationId,
  dmConversationId,
  mediaPreviewLabel,
  parseConversationId,
  DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES,
  MAX_ATTACHMENTS,
  MAX_REPLIES,
  type AddReactionRequest,
  type ClipKind,
  type ConversationSummary,
  type Message,
  type MessageEmbed,
  type MessageMedia,
  type MessageMediaKind,
  type MessagePage,
  type MessageReply,
  type PresignedUpload,
  type PresignUploadRequest,
  type PublicUser,
  type ReactionSummary,
  type SendAttachment,
} from '@pendi/types';
import {
  AvatarRepository,
  ChatMessageRepository,
  CircleMembershipRepository,
  CircleRepository,
  ConversationReadRepository,
  DeletedUserRepository,
  FriendshipRepository,
  LibraryRepository,
  MessageReactionRepository,
  MessageRepository,
  UserBlockRepository,
  UserRepository,
  type MessageMediaRow,
  type MessageReplyRow,
  type MessageRow,
} from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClipsService } from '../clips/clips.service';
import { StorageService } from '../storage/storage.service';
import { EmbedService } from './embed.service';

/** ClipKind subset of MessageMediaKind — the kinds Klipy can track. */
const CLIP_KINDS = new Set<MessageMediaKind>([
  'gif',
  'sticker',
  'clip',
  'meme',
]);
const asClipKind = (k: MessageMediaKind): ClipKind | undefined =>
  CLIP_KINDS.has(k) ? (k as ClipKind) : undefined;

/** Mime types allowed for user-uploaded message attachments. */
const ATTACH_MIME = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'application/pdf',
  // Voice notes (MediaRecorder output + common uploaded audio). The client
  // strips any `;codecs=…` parameter before presigning so these match exactly.
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/mpeg',
  'audio/wav',
]);
const DEFAULT_ATTACH_MAX_BYTES = DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;

/** Strip undefined keys so the schemaless row/wire never carries nulls. */
function clean<T>(obj: Record<string, unknown>): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as T;
}

/** Read marker for a conversation never opened — everything counts as unread. */
const EPOCH = '1970-01-01T00:00:00.000Z';
const PREVIEW_LEN = 140;
/** How much of the parent message to snapshot into a reply quote. */
const REPLY_PREVIEW_LEN = 200;

/**
 * Human↔human (friend DM) and circle group messaging. Conversations are derived
 * ids (`dm:<lo>:<hi>` / `circle:<id>`), never a stored table. The AI assistant
 * is synthesized as the pinned `ai:pendi` summary from `chat_message` and is
 * NOT a message thread here. Server-only. Supports multi-reply, edit, soft
 * delete, user-uploaded attachments (private S3 + presigned GET on read), and
 * async link embeds.
 */
@Injectable()
export class MessagesService {
  private readonly attachMaxBytes: number;

  constructor(
    private readonly messages: MessageRepository,
    private readonly reads: ConversationReadRepository,
    private readonly friendships: FriendshipRepository,
    private readonly members: CircleMembershipRepository,
    private readonly circles: CircleRepository,
    private readonly users: UserRepository,
    private readonly deletedUsers: DeletedUserRepository,
    private readonly avatars: AvatarRepository,
    private readonly chatMessages: ChatMessageRepository,
    private readonly blocks: UserBlockRepository,
    private readonly reactions: MessageReactionRepository,
    private readonly library: LibraryRepository,
    config: ConfigService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly clips?: ClipsService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly embed?: EmbedService,
  ) {
    this.attachMaxBytes =
      Number(config.get<string>('MESSAGE_ATTACHMENT_MAX_BYTES')) ||
      DEFAULT_ATTACH_MAX_BYTES;
  }

  // ── Conversation list ──────────────────────────────────────────────────────

  async listConversationSummaries(
    userId: string,
  ): Promise<ConversationSummary[]> {
    // Enumerate from CURRENT relationships, not the message table — so empty
    // threads still list and dropped relationships disappear.
    const friendRows = await this.friendships.listFor(userId);
    const friendIds = friendRows
      .filter((f) => f.status === 'accepted')
      .map((f) => (f.requester === userId ? f.addressee : f.requester));
    const memberRows = await this.members.listByUser(userId);
    const circleRows = await this.circles.byIds(
      memberRows.map((m) => m.circle),
    );

    const reads = await this.reads.getMany(userId);
    const peers = await this.resolveUsers(friendIds);

    const summaries: ConversationSummary[] = [];

    for (const fid of friendIds) {
      const peer = peers.get(fid);
      if (!peer) continue;
      const cid = dmConversationId(userId, fid);
      summaries.push({
        ...(await this.summaryStats(cid, reads, userId)),
        conversationId: cid,
        kind: 'dm',
        title: peer.name,
        peer,
      });
    }

    for (const c of circleRows) {
      const cid = circleConversationId(c.id);
      const iconUrl =
        c.iconKey && this.storage
          ? (await this.storage.presignGet(c.iconKey)).url
          : undefined;
      summaries.push({
        ...(await this.summaryStats(cid, reads, userId)),
        conversationId: cid,
        kind: 'circle',
        title: c.name,
        circleId: c.id,
        ...(c.emoji ? { emoji: c.emoji } : {}),
        ...(c.color ? { color: c.color } : {}),
        ...(iconUrl ? { iconUrl } : {}),
      });
    }

    // Most recently active first; never-messaged threads sink down but stay listed.
    summaries.sort((a, b) =>
      (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''),
    );

    // The AI is always pinned at the very top — synthesized from chat history.
    const aiLast = (await this.chatMessages.history(userId, 1))[0];
    summaries.unshift({
      conversationId: AI_CONVERSATION_ID,
      kind: 'ai',
      title: 'Pendi',
      lastPreview:
        aiLast?.text.slice(0, PREVIEW_LEN) ??
        'Tell Pendi what changed — it adjusts your day with you.',
      ...(aiLast?.createdAt ? { lastActivityAt: aiLast.createdAt } : {}),
      unread: 0,
    });

    return summaries;
  }

  /** Last-message preview + unread for one conversation. */
  private async summaryStats(
    conversationId: string,
    reads: Map<string, string>,
    userId: string,
  ): Promise<{
    lastPreview: string;
    lastSenderId?: string;
    lastActivityAt?: string;
    unread: number;
  }> {
    const last = await this.messages.lastMessage(conversationId);
    if (!last) return { lastPreview: '', unread: 0 };
    const since = reads.get(conversationId) ?? EPOCH;
    const unread = await this.messages.unreadCount(
      conversationId,
      since,
      userId,
    );
    return {
      lastPreview: this.previewFor(last),
      lastSenderId: last.sender,
      lastActivityAt: last.createdAt,
      unread,
    };
  }

  // ── Thread ─────────────────────────────────────────────────────────────────

  async getThread(
    userId: string,
    conversationId: string,
    before: string | undefined,
    limit = 30,
  ): Promise<MessagePage> {
    await this.requireParticipant(userId, conversationId);
    const { rows, hasMore } = await this.messages.historyPage(
      conversationId,
      before,
      Math.min(Math.max(limit, 1), 100),
    );
    const senders = await this.resolveUsers(rows.map((r) => r.sender));
    const messages = await Promise.all(
      rows.map((r) => this.toWire(r, senders)),
    );
    await this.enrichReactions(messages, userId);
    return { messages, hasMore };
  }

  /** A single message by id (used by the client to patch on `message.updated`). */
  async getMessage(userId: string, messageId: string): Promise<Message> {
    const row = await this.messages.byId(messageId);
    if (!row) throw new NotFoundException('Message not found');
    await this.requireParticipant(userId, row.conversation);
    const msg = await this.toWireOne(row);
    await this.enrichReactions([msg], userId);
    return msg;
  }

  /** Fill each message's `reactions[]` with the viewer-aware grouped summary,
   *  re-signing every custom emoji/sticker image fresh from its stable key (so
   *  stored reactions never carry an expiring or client-forged url). */
  private async enrichReactions(
    messages: Message[],
    viewerId: string,
  ): Promise<void> {
    const ids = messages.filter((m) => !m.deleted).map((m) => m.id);
    if (!ids.length) return;
    const map = await this.reactions.summaries(ids, viewerId);

    // Presign each distinct custom-emoji key once for this page.
    const keys = new Set<string>();
    for (const list of map.values()) {
      for (const s of list) if (s.imageKey) keys.add(s.imageKey);
    }
    const urls = new Map<string, string>();
    if (this.storage && keys.size) {
      await Promise.all(
        [...keys].map(async (k) => {
          try {
            urls.set(k, (await this.storage!.presignGet(k)).url);
          } catch {
            /* asset gone — the pill falls back to its shortcode text */
          }
        }),
      );
    }

    for (const m of messages) {
      const list = map.get(m.id);
      if (!list) continue;
      m.reactions = list.map((s) =>
        clean<ReactionSummary>({
          value: s.value,
          kind: s.kind,
          count: s.count,
          me: s.me,
          imageUrl: s.imageKey ? urls.get(s.imageKey) : undefined,
        }),
      );
    }
  }

  // ── Reactions ────────────────────────────────────────────────────────────────

  async addReaction(
    userId: string,
    messageId: string,
    input: AddReactionRequest,
  ): Promise<void> {
    const row = await this.messages.byId(messageId);
    if (!row || row.deleted) throw new NotFoundException('Message not found');
    await this.requireParticipant(userId, row.conversation);
    // For a custom reaction, resolve the shortcode against the reactor's own
    // library (their personal items + global) and store the STABLE key — never
    // a client-supplied url. enrichReactions re-signs it fresh on every read.
    let imageKey: string | undefined;
    if (input.kind === 'custom') {
      const item = await this.library.findByShortcode(userId, input.value);
      if (!item || item.source !== 'upload' || !item.key) {
        throw new BadRequestException('Unknown emoji');
      }
      imageKey = item.key;
    }
    await this.reactions.add({
      message: row.id,
      conversation: row.conversation,
      user: userId,
      kind: input.kind,
      value: input.value,
      ...(imageKey ? { imageKey } : {}),
      createdAt: new Date().toISOString(),
    });
    this.emitReaction(
      await this.audienceOf(row.conversation),
      row.conversation,
      messageId,
    );
  }

  async removeReaction(
    userId: string,
    messageId: string,
    value: string,
  ): Promise<void> {
    const row = await this.messages.byId(messageId);
    if (!row) return; // idempotent
    await this.requireParticipant(userId, row.conversation);
    await this.reactions.remove(row.id, userId, value);
    this.emitReaction(
      await this.audienceOf(row.conversation),
      row.conversation,
      messageId,
    );
  }

  async markRead(userId: string, conversationId: string): Promise<void> {
    await this.requireParticipant(userId, conversationId);
    await this.reads.markRead(userId, conversationId, new Date().toISOString());
  }

  // ── Sending ────────────────────────────────────────────────────────────────

  async sendDirectMessage(
    userId: string,
    otherUserId: string,
    text: string,
    attachments: SendAttachment[],
    replyToIds: string[],
    clientMsgId?: string,
  ): Promise<Message> {
    if (userId === otherUserId) {
      throw new BadRequestException('You cannot message yourself');
    }
    const f = await this.friendships.between(userId, otherUserId);
    if (!f || f.status !== 'accepted') {
      throw new ForbiddenException('You can only message accepted friends');
    }
    if (await this.blocks.isBlockedEitherWay(userId, otherUserId)) {
      throw new ForbiddenException('You cannot message this person');
    }
    const conversationId = dmConversationId(userId, otherUserId);
    const [normAttach, replyTos] = await Promise.all([
      this.normalizeAttachments(userId, attachments),
      this.resolveReplies(conversationId, replyToIds),
    ]);
    if (!text && !normAttach.length) {
      throw new BadRequestException('A message needs text or an attachment');
    }
    const row = await this.persist(
      conversationId,
      'dm',
      userId,
      text,
      normAttach,
      replyTos,
      clientMsgId,
    );
    const audience = [userId, otherUserId];
    this.emitCreated(audience, row);
    void this.pushDirect(row, userId, otherUserId);
    this.trackClipShares(userId, normAttach);
    void this.resolveEmbeds(row, audience);
    return this.toWireOne(row);
  }

  async sendCircleMessage(
    userId: string,
    circleId: string,
    text: string,
    attachments: SendAttachment[],
    replyToIds: string[],
    clientMsgId?: string,
  ): Promise<Message> {
    if (!(await this.members.get(circleId, userId))) {
      throw new ForbiddenException('You are not in this circle');
    }
    const conversationId = circleConversationId(circleId);
    const [normAttach, replyTos] = await Promise.all([
      this.normalizeAttachments(userId, attachments),
      this.resolveReplies(conversationId, replyToIds),
    ]);
    if (!text && !normAttach.length) {
      throw new BadRequestException('A message needs text or an attachment');
    }
    const row = await this.persist(
      conversationId,
      'circle',
      userId,
      text,
      normAttach,
      replyTos,
      clientMsgId,
    );
    const memberIds = (await this.members.listByCircle(circleId)).map(
      (m) => m.user,
    );
    this.emitCreated(memberIds, row);
    void this.pushCircle(row, userId, circleId, memberIds);
    this.trackClipShares(userId, normAttach);
    void this.resolveEmbeds(row, memberIds);
    return this.toWireOne(row);
  }

  private async persist(
    conversationId: string,
    scope: 'dm' | 'circle',
    sender: string,
    text: string,
    attachments: MessageMediaRow[],
    replyTos: MessageReplyRow[],
    clientMsgId?: string,
  ): Promise<MessageRow> {
    const row = await this.messages.append({
      conversation: conversationId,
      scope,
      sender,
      text,
      ...(attachments.length ? { attachments } : {}),
      ...(replyTos.length ? { replyTos } : {}),
      ...(clientMsgId ? { clientMsgId } : {}),
      createdAt: new Date().toISOString(),
    });
    // The sender's own send is never unread for them.
    await this.reads.markRead(sender, conversationId, row.createdAt);
    return row;
  }

  // ── Edit / delete / embeds ──────────────────────────────────────────────────

  async editMessage(
    userId: string,
    messageId: string,
    text: string | undefined,
  ): Promise<Message> {
    const row = await this.messages.byId(messageId);
    if (!row || row.deleted) throw new NotFoundException('Message not found');
    // Participant check first so a non-participant can't tell "exists but not
    // yours" from "doesn't exist".
    await this.requireParticipant(userId, row.conversation);
    if (row.sender !== userId) {
      throw new ForbiddenException('You can only edit your own messages');
    }
    const newText = (text ?? '').trim();
    const hasAttachments = (row.attachments?.length ?? 0) > 0 || !!row.media;
    if (!newText && !hasAttachments) {
      throw new BadRequestException('A message needs text or an attachment');
    }
    // Clear stale embeds now; re-enable resolution so the new text re-unfurls.
    const updated = await this.messages.update(messageId, {
      text: newText,
      editedAt: new Date().toISOString(),
      embeds: [],
      embedsCleared: false,
    });
    if (!updated) throw new NotFoundException('Message not found');
    const audience = await this.audienceOf(row.conversation);
    this.emitUpdated(audience, row.conversation, messageId);
    void this.resolveEmbeds(updated, audience);
    return this.toWireOne(updated);
  }

  async deleteMessage(userId: string, messageId: string): Promise<void> {
    const row = await this.messages.byId(messageId);
    if (!row || row.deleted) return; // idempotent
    await this.requireParticipant(userId, row.conversation);
    if (row.sender !== userId) {
      throw new ForbiddenException('You can only delete your own messages');
    }
    await this.messages.update(messageId, {
      deleted: true,
      deletedAt: new Date().toISOString(),
      deletedBy: userId,
    });
    // Best-effort: drop the uploaded objects so deleted media doesn't linger.
    // Library-sourced keys (`library/…`) are shared/reusable, so never delete
    // those — only the message's own `messages/{userId}/…` uploads.
    if (this.storage) {
      for (const a of row.attachments ?? []) {
        if (a.source === 'upload' && a.key && a.key.startsWith('messages/')) {
          void this.storage.deleteObject(a.key).catch(() => undefined);
        }
      }
    }
    void this.reactions.removeForMessage(messageId).catch(() => undefined);
    this.emitUpdated(
      await this.audienceOf(row.conversation),
      row.conversation,
      messageId,
    );
  }

  async clearEmbeds(userId: string, messageId: string): Promise<Message> {
    const row = await this.messages.byId(messageId);
    if (!row || row.deleted) throw new NotFoundException('Message not found');
    await this.requireParticipant(userId, row.conversation);
    if (row.sender !== userId) {
      throw new ForbiddenException('You can only edit your own messages');
    }
    // Mark cleared so an in-flight async resolution doesn't re-add the preview.
    const updated = await this.messages.update(messageId, {
      embeds: [],
      embedsCleared: true,
    });
    if (!updated) throw new NotFoundException('Message not found');
    this.emitUpdated(
      await this.audienceOf(row.conversation),
      row.conversation,
      messageId,
    );
    return this.toWireOne(updated);
  }

  /** Resolve link previews for a freshly sent/edited message, then patch + emit.
   *  Re-reads the row before writing so a slow resolution can't resurrect a
   *  preview the author just cleared, or stamp stale-text embeds onto an edit. */
  private async resolveEmbeds(
    row: MessageRow,
    audience: string[],
  ): Promise<void> {
    if (!this.embed || !row.text) return;
    try {
      const embeds = await this.embed.resolveFromContent(row.text);
      if (!embeds.length) return;
      const current = await this.messages.byId(row.id);
      if (
        !current ||
        current.deleted ||
        current.embedsCleared ||
        current.text !== row.text
      ) {
        return; // cleared / edited / deleted while we were resolving
      }
      const updated = await this.messages.update(row.id, { embeds });
      if (updated) this.emitUpdated(audience, row.conversation, row.id);
    } catch {
      /* best-effort */
    }
  }

  // ── Attachments (presign; finalize folded into send via HEAD) ───────────────

  async presignAttachment(
    userId: string,
    req: PresignUploadRequest,
  ): Promise<PresignedUpload> {
    if (!this.storage) {
      throw new ServiceUnavailableException('Uploads are not available');
    }
    if (!ATTACH_MIME.has(req.contentType)) {
      throw new BadRequestException('Unsupported file type');
    }
    if (req.size > this.attachMaxBytes) {
      throw new BadRequestException('File is too large');
    }
    const key = `messages/${userId}/${randomUUID()}`;
    const signed = await this.storage.presignPut(
      key,
      req.contentType,
      req.sha256 ? { sha256Hex: req.sha256 } : undefined,
    );
    return {
      key,
      uploadUrl: signed.url,
      requiredHeaders: signed.requiredHeaders,
      expiresAt: signed.expiresAt,
    };
  }

  // ── Validation / normalization ──────────────────────────────────────────────

  /**
   * Validate + normalize send-time attachments to row form. Klipy entries echo
   * CDN urls (host-allowlisted); uploads reference an S3 key under the sender's
   * own prefix which we HEAD (existence + size) — a client can never smuggle an
   * arbitrary url or another user's object.
   */
  private async normalizeAttachments(
    userId: string,
    attachments?: SendAttachment[],
  ): Promise<MessageMediaRow[]> {
    if (!attachments?.length) return [];
    if (attachments.length > MAX_ATTACHMENTS) {
      throw new BadRequestException('Too many attachments');
    }
    const out: MessageMediaRow[] = [];
    for (const a of attachments) {
      if (a.source === 'klipy') {
        const ok = (u?: string): boolean =>
          !u || !!this.clips?.isAllowedMediaUrl(u);
        if (!ok(a.url) || !ok(a.previewUrl) || !ok(a.mp4Url)) {
          throw new BadRequestException('Unrecognized media url');
        }
        out.push(
          clean<MessageMediaRow>({
            source: 'klipy',
            kind: a.kind,
            url: a.url,
            previewUrl: a.previewUrl,
            mp4Url: a.mp4Url,
            width: a.width,
            height: a.height,
            blurPreview: a.blurPreview,
            title: a.title,
            sourceId: a.sourceId,
          }),
        );
      } else {
        if (!this.storage) {
          throw new BadRequestException('Uploads are not available');
        }
        // Reject anything that could escape the prefix allowlist below: the key
        // is an opaque client string, so a `..` / leading-slash / backslash /
        // double-slash could (on some S3 gateways) resolve a different object.
        // Also block the pre-transcode `raw/` staging area.
        if (
          a.key.includes('..') ||
          a.key.includes('//') ||
          a.key.includes('\\') ||
          a.key.startsWith('/') ||
          a.key.includes('/raw/')
        ) {
          throw new BadRequestException('Invalid attachment key');
        }
        // The sender's own message uploads, or a reusable library asset they're
        // allowed to send (their own personal library, or the shared global one).
        const isLibrary =
          a.key.startsWith(`library/${userId}/`) ||
          a.key.startsWith('library/global/');
        if (!a.key.startsWith(`messages/${userId}/`) && !isLibrary) {
          throw new BadRequestException('Invalid attachment key');
        }
        // Don't trust the client's mimeType/kind — re-validate the mime against
        // the allowlist. For ordinary uploads the render kind is DERIVED from the
        // mime; library assets are pre-transcoded WebP, so honor the picked
        // gif/sticker kind (else they'd render as a plain image).
        if (!ATTACH_MIME.has(a.mimeType)) {
          throw new BadRequestException('Unsupported file type');
        }
        const kind: MessageMediaRow['kind'] =
          isLibrary && (a.kind === 'gif' || a.kind === 'sticker')
            ? a.kind
            : a.mimeType.startsWith('image/')
              ? 'image'
              : a.mimeType.startsWith('video/')
                ? 'video'
                : a.mimeType.startsWith('audio/')
                  ? 'audio'
                  : 'file';
        const head = await this.storage.headObjectAfterUpload(a.key);
        if (!head) throw new BadRequestException('Attachment was not uploaded');
        if (head.size > this.attachMaxBytes) {
          throw new BadRequestException('Attachment is too large');
        }
        // A voice note carries its waveform peaks + duration so every viewer
        // renders the same bars without decoding the (maybe-undecodable) blob.
        const isAudio = kind === 'audio';
        out.push(
          clean<MessageMediaRow>({
            source: 'upload',
            kind,
            key: a.key,
            mimeType: a.mimeType,
            width: a.width,
            height: a.height,
            filename: a.filename,
            size: head.size,
            durationMs: isAudio ? a.durationMs : undefined,
            waveform: isAudio ? a.waveform : undefined,
          }),
        );
      }
    }
    return out;
  }

  /** Snapshot up to MAX_REPLIES valid same-conversation parents (frozen at send). */
  private async resolveReplies(
    conversationId: string,
    replyToIds?: string[],
  ): Promise<MessageReplyRow[]> {
    if (!replyToIds?.length) return [];
    const out: MessageReplyRow[] = [];
    const seen = new Set<string>();
    for (const id of replyToIds.slice(0, MAX_REPLIES)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const parent = await this.messages.byId(id);
      if (!parent || parent.conversation !== conversationId) continue;
      const users = await this.resolveUsers([parent.sender]);
      out.push({
        id: parent.id,
        senderName: users.get(parent.sender)?.name ?? 'Someone',
        text: this.previewFor(parent).slice(0, REPLY_PREVIEW_LEN),
      });
    }
    return out;
  }

  /** Fire Klipy's required share signal for each Klipy attachment (best-effort). */
  private trackClipShares(
    userId: string,
    attachments: MessageMediaRow[],
  ): void {
    if (!this.clips) return;
    for (const a of attachments) {
      if (a.source !== 'klipy' || !a.sourceId) continue;
      const kind = asClipKind(a.kind);
      if (!kind) continue;
      void this.clips
        .track(userId, { kind, slug: a.sourceId, action: 'share' })
        .catch(() => undefined);
    }
  }

  /** Conversation/notification preview: tombstone, text, a media label, or both. */
  private previewFor(row: MessageRow): string {
    if (row.deleted) return 'Message removed';
    const first = row.attachments?.[0] ?? row.media;
    const label = first ? mediaPreviewLabel(first.kind) : '';
    if (row.text && label)
      return `${label} · ${row.text}`.slice(0, PREVIEW_LEN);
    if (label) return label;
    return row.text.slice(0, PREVIEW_LEN);
  }

  // ── Realtime ────────────────────────────────────────────────────────────────

  private emitCreated(userIds: string[], row: MessageRow): void {
    this.realtime?.emitToUsers(userIds, {
      type: 'message.created',
      conversationId: row.conversation,
      senderId: row.sender,
      ...(row.clientMsgId ? { clientMsgId: row.clientMsgId } : {}),
      preview: this.previewFor(row),
      createdAt: row.createdAt,
    });
  }

  private emitUpdated(
    userIds: string[],
    conversationId: string,
    messageId: string,
  ): void {
    this.realtime?.emitToUsers(userIds, {
      type: 'message.updated',
      conversationId,
      messageId,
    });
  }

  private emitReaction(
    userIds: string[],
    conversationId: string,
    messageId: string,
  ): void {
    this.realtime?.emitToUsers(userIds, {
      type: 'message.reaction',
      conversationId,
      messageId,
    });
  }

  /** Everyone who should see an update to a conversation (dm pair / circle members). */
  private async audienceOf(conversationId: string): Promise<string[]> {
    if (conversationId.startsWith('dm:')) {
      return conversationId.slice(3).split(':').filter(Boolean);
    }
    const ref = parseConversationId(conversationId);
    if (ref.kind === 'circle') {
      return (await this.members.listByCircle(ref.circleId)).map((m) => m.user);
    }
    return [];
  }

  // ── Push (offline/other-device delivery; best-effort, never blocks send) ────

  private async pushDirect(
    row: MessageRow,
    senderId: string,
    recipientId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const sender = await this.users.publicById(senderId);
      await this.notifications.notifyUsers(
        [recipientId],
        {
          title: sender?.name || 'New message',
          body: this.previewFor(row),
          data: {
            kind: 'message',
            conversationId: row.conversation,
            actorId: senderId,
            collapseKey: row.conversation,
          },
        },
        'messages',
      );
    } catch {
      /* best-effort */
    }
  }

  private async pushCircle(
    row: MessageRow,
    senderId: string,
    circleId: string,
    memberIds: string[],
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const blocked = new Set(await this.blocks.blockedEitherWayIds(senderId));
      const recipients = memberIds.filter(
        (id) => id !== senderId && !blocked.has(id),
      );
      if (!recipients.length) return;
      const [sender, circle] = await Promise.all([
        this.users.publicById(senderId),
        this.circles.byId(circleId),
      ]);
      const who = sender?.name || 'Someone';
      await this.notifications.notifyUsers(
        recipients,
        {
          title: circle ? `${who} · ${circle.name}` : who,
          body: this.previewFor(row),
          data: {
            kind: 'message',
            conversationId: row.conversation,
            circleId,
            actorId: senderId,
            collapseKey: row.conversation,
          },
        },
        'messages',
      );
    } catch {
      /* best-effort */
    }
  }

  // ── Permission ─────────────────────────────────────────────────────────────

  private async requireParticipant(
    userId: string,
    conversationId: string,
  ): Promise<void> {
    const ref = parseConversationId(conversationId, userId);
    if (ref.kind === 'ai') {
      throw new BadRequestException(
        'The AI conversation is not a message thread',
      );
    }
    if (ref.kind === 'dm') {
      // Guards against a forged id whose pair does not include the caller.
      if (dmConversationId(userId, ref.otherUserId) !== conversationId) {
        throw new ForbiddenException('Not your conversation');
      }
      const f = await this.friendships.between(userId, ref.otherUserId);
      if (!f || f.status !== 'accepted') {
        throw new ForbiddenException('You are not friends');
      }
    } else if (!(await this.members.get(ref.circleId, userId))) {
      throw new ForbiddenException('You are not in this circle');
    }
  }

  // ── Wire mapping (resolve sender → PublicUser, mint presigned GETs) ──────────

  private async toWireOne(row: MessageRow): Promise<Message> {
    const users = await this.resolveUsers([row.sender]);
    return this.toWire(row, users);
  }

  private async toWire(
    row: MessageRow,
    users: Map<string, PublicUser>,
  ): Promise<Message> {
    const sender = users.get(row.sender) ?? {
      id: row.sender,
      name: 'Someone',
      email: '',
    };
    const base = {
      id: row.id,
      conversationId: row.conversation,
      scope: row.scope,
      sender,
      ...(row.clientMsgId ? { clientMsgId: row.clientMsgId } : {}),
      createdAt: row.createdAt,
    };
    if (row.deleted) {
      return {
        ...base,
        text: '',
        attachments: [],
        replyTos: [],
        embeds: [],
        reactions: [],
        deleted: true,
        ...(row.deletedAt ? { deletedAt: row.deletedAt } : {}),
        ...(row.deletedBy ? { deletedBy: row.deletedBy } : {}),
      };
    }
    return {
      ...base,
      text: row.text,
      attachments: await this.wireAttachments(row),
      replyTos: this.wireReplies(row),
      embeds: (row.embeds ?? []) as MessageEmbed[],
      // Populated by enrichReactions() where the viewer is known (thread/single
      // reads); new/edited messages carry none yet.
      reactions: [],
      ...(row.editedAt ? { editedAt: row.editedAt } : {}),
    };
  }

  private async wireAttachments(row: MessageRow): Promise<MessageMedia[]> {
    const rows = row.attachments ?? (row.media ? [row.media] : []);
    const wired = await Promise.all(rows.map((a) => this.wireAttachment(a)));
    // Drop any that couldn't resolve a url (e.g. storage gone) so one bad
    // attachment never fails the whole message's wire parse.
    return wired.filter((a): a is MessageMedia => !!a.url);
  }

  private async wireAttachment(a: MessageMediaRow): Promise<MessageMedia> {
    let url = a.url;
    if (a.source === 'upload' && a.key && this.storage) {
      try {
        url = (await this.storage.presignGet(a.key)).url;
      } catch {
        url = undefined;
      }
    }
    return clean<MessageMedia>({
      kind: a.kind,
      source: a.source,
      url,
      previewUrl: a.previewUrl,
      mp4Url: a.mp4Url,
      width: a.width,
      height: a.height,
      blurPreview: a.blurPreview,
      title: a.title,
      mimeType: a.mimeType,
      sourceId: a.sourceId,
      filename: a.filename,
      size: a.size,
      durationMs: a.durationMs,
      waveform: a.waveform,
    });
  }

  private wireReplies(row: MessageRow): MessageReply[] {
    if (row.replyTos?.length) {
      return row.replyTos.map((r) => ({
        id: r.id,
        senderName: r.senderName,
        text: r.text,
      }));
    }
    if (row.replyToId) {
      return [
        {
          id: row.replyToId,
          senderName: row.replyToSender ?? 'Someone',
          text: row.replyToText ?? '',
        },
      ];
    }
    return [];
  }

  private async resolveUsers(ids: string[]): Promise<Map<string, PublicUser>> {
    const uniq = [...new Set(ids)];
    const map = new Map<string, PublicUser>();
    const missing: string[] = [];
    for (const id of uniq) {
      const u = await this.users.publicById(id);
      if (u) map.set(id, { id: u.id, name: u.name, email: u.email });
      else missing.push(id);
    }
    // A hard-deleted account keeps its circle messages but loses its `user`
    // row — surface a tombstoned "Deleted user" so those messages still render.
    if (missing.length) {
      const deleted = await this.deletedUsers.filterDeleted(missing);
      for (const id of deleted) {
        map.set(id, { id, name: 'Deleted user', email: '', deleted: true });
      }
    }
    const withAvatar = await this.avatars.hasAvatarFor([...map.keys()]);
    for (const [id, u] of map) {
      map.set(id, { ...u, hasAvatar: withAvatar.has(id) });
    }
    return map;
  }
}
