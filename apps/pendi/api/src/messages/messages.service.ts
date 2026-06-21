import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  AI_CONVERSATION_ID,
  circleConversationId,
  dmConversationId,
  parseConversationId,
  type ConversationSummary,
  type Message,
  type MessagePage,
  type PublicUser,
} from '@pendi/types';
import {
  AvatarRepository,
  ChatMessageRepository,
  CircleMembershipRepository,
  CircleRepository,
  ConversationReadRepository,
  DeletedUserRepository,
  FriendshipRepository,
  MessageRepository,
  UserBlockRepository,
  UserRepository,
  type MessageRow,
} from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';

/** Read marker for a conversation never opened — everything counts as unread. */
const EPOCH = '1970-01-01T00:00:00.000Z';
const PREVIEW_LEN = 140;
/** How much of the parent message to snapshot into a reply quote. */
const REPLY_PREVIEW_LEN = 200;

/** Denormalized reply fields persisted on a message row. */
type ReplySnapshot = Pick<
  MessageRow,
  'replyToId' | 'replyToSender' | 'replyToText'
>;

/**
 * Human↔human (friend DM) and circle group messaging. Conversations are derived
 * ids (`dm:<lo>:<hi>` / `circle:<id>`), never a stored table. The AI assistant
 * is synthesized as the pinned `ai:pendi` summary from `chat_message` and is
 * NOT a message thread here. Server-only — like circles, it has no on-device
 * counterpart. Free-time calculation is untouched.
 */
@Injectable()
export class MessagesService {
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
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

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
      summaries.push({
        ...(await this.summaryStats(cid, reads, userId)),
        conversationId: cid,
        kind: 'circle',
        title: c.name,
        circleId: c.id,
        ...(c.emoji ? { emoji: c.emoji } : {}),
        ...(c.color ? { color: c.color } : {}),
      });
    }

    // Most recently active first; never-messaged threads (no activity) sink down
    // but stay listed so you can start a chat with any friend/circle.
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
      lastPreview: last.text.slice(0, PREVIEW_LEN),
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
    return { messages: rows.map((r) => this.toWire(r, senders)), hasMore };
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
    clientMsgId?: string,
    replyToId?: string,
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
    const reply = await this.resolveReply(conversationId, replyToId);
    const row = await this.persist(
      conversationId,
      'dm',
      userId,
      text,
      clientMsgId,
      reply,
    );
    this.emitCreated([userId, otherUserId], row);
    void this.pushDirect(row, userId, otherUserId);
    return this.toWireOne(row);
  }

  async sendCircleMessage(
    userId: string,
    circleId: string,
    text: string,
    clientMsgId?: string,
    replyToId?: string,
  ): Promise<Message> {
    if (!(await this.members.get(circleId, userId))) {
      throw new ForbiddenException('You are not in this circle');
    }
    const conversationId = circleConversationId(circleId);
    const reply = await this.resolveReply(conversationId, replyToId);
    const row = await this.persist(
      conversationId,
      'circle',
      userId,
      text,
      clientMsgId,
      reply,
    );
    const memberIds = (await this.members.listByCircle(circleId)).map(
      (m) => m.user,
    );
    this.emitCreated(memberIds, row);
    void this.pushCircle(row, userId, circleId, memberIds);
    return this.toWireOne(row);
  }

  private async persist(
    conversationId: string,
    scope: 'dm' | 'circle',
    sender: string,
    text: string,
    clientMsgId?: string,
    reply?: ReplySnapshot,
  ): Promise<MessageRow> {
    const row = await this.messages.append({
      conversation: conversationId,
      scope,
      sender,
      text,
      ...(clientMsgId ? { clientMsgId } : {}),
      ...(reply ?? {}),
      createdAt: new Date().toISOString(),
    });
    // The sender's own send is never unread for them.
    await this.reads.markRead(sender, conversationId, row.createdAt);
    return row;
  }

  /**
   * Snapshot the parent message for a reply, frozen at send time. Returns
   * undefined for a missing parent or one in another conversation — a bad
   * replyToId just sends a normal message rather than failing the send.
   */
  private async resolveReply(
    conversationId: string,
    replyToId?: string,
  ): Promise<ReplySnapshot | undefined> {
    if (!replyToId) return undefined;
    const parent = await this.messages.byId(replyToId);
    if (!parent || parent.conversation !== conversationId) return undefined;
    const users = await this.resolveUsers([parent.sender]);
    return {
      replyToId: parent.id,
      replyToSender: users.get(parent.sender)?.name ?? 'Someone',
      replyToText: parent.text.slice(0, REPLY_PREVIEW_LEN),
    };
  }

  private emitCreated(userIds: string[], row: MessageRow): void {
    this.realtime?.emitToUsers(userIds, {
      type: 'message.created',
      conversationId: row.conversation,
      senderId: row.sender,
      ...(row.clientMsgId ? { clientMsgId: row.clientMsgId } : {}),
      preview: row.text.slice(0, PREVIEW_LEN),
      createdAt: row.createdAt,
    });
  }

  // ── Push (offline/other-device delivery; best-effort, never blocks send) ────
  // Push recipient sets differ from the SSE emit: the actor is always excluded,
  // and blocks are filtered. Failures are swallowed.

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
          body: row.text.slice(0, PREVIEW_LEN),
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
          body: row.text.slice(0, PREVIEW_LEN),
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

  // ── Wire mapping (resolve sender → PublicUser, with avatar flag) ────────────

  private async toWireOne(row: MessageRow): Promise<Message> {
    const users = await this.resolveUsers([row.sender]);
    return this.toWire(row, users);
  }

  private toWire(row: MessageRow, users: Map<string, PublicUser>): Message {
    const sender = users.get(row.sender) ?? {
      id: row.sender,
      name: 'Someone',
      email: '',
    };
    return {
      id: row.id,
      conversationId: row.conversation,
      scope: row.scope,
      sender,
      text: row.text,
      ...(row.replyToId
        ? {
            replyTo: {
              id: row.replyToId,
              senderName: row.replyToSender ?? 'Someone',
              text: row.replyToText ?? '',
            },
          }
        : {}),
      ...(row.clientMsgId ? { clientMsgId: row.clientMsgId } : {}),
      createdAt: row.createdAt,
    };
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
    // row — surface a tombstoned "Deleted user" (plain "D" avatar) so those
    // messages still render with an identity instead of a live profile.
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
