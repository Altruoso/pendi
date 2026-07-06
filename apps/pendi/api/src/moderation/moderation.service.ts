import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BlockedUser,
  CreateReportRequest,
  PublicUser,
} from '@pendi/types';
import {
  AvatarRepository,
  ContentReportRepository,
  FriendshipRepository,
  MessageRepository,
  UserBlockRepository,
  UserRepository,
} from '@pendi/data';
import { EventsPublisher } from '@pendi/events';

/**
 * User safety: blocking and reporting. Blocking is mutual-effect — a block
 * severs the friendship and stops messaging in both directions. Reports are
 * queued for staff review in the admin console.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly blocks: UserBlockRepository,
    private readonly reports: ContentReportRepository,
    private readonly friendships: FriendshipRepository,
    private readonly users: UserRepository,
    private readonly avatars: AvatarRepository,
    private readonly messages: MessageRepository,
    private readonly events: EventsPublisher,
  ) {}

  async block(blocker: string, blocked: string): Promise<void> {
    if (blocker === blocked) {
      throw new BadRequestException('You cannot block yourself');
    }
    await this.blocks.block(blocker, blocked);
    // Severing the friendship hides each from the other (lists, availability,
    // messaging). Messaging is also guarded by the block check itself.
    await this.friendships.remove(blocker, blocked).catch(() => undefined);
  }

  async unblock(blocker: string, blocked: string): Promise<void> {
    await this.blocks.unblock(blocker, blocked);
  }

  async listBlocked(userId: string): Promise<BlockedUser[]> {
    const rows = await this.blocks.listBlocked(userId);
    if (!rows.length) return [];
    const ids = rows.map((r) => r.blocked);
    const withAvatar = await this.avatars.hasAvatarFor(ids);
    const out: BlockedUser[] = [];
    for (const row of rows) {
      const u = await this.users.publicById(row.blocked);
      const user: PublicUser = u
        ? {
            id: u.id,
            name: u.name,
            email: u.email,
            hasAvatar: withAvatar.has(u.id),
          }
        : { id: row.blocked, name: 'Unknown', email: '' };
      out.push({ user, createdAt: row.createdAt });
    }
    return out;
  }

  async isBlockedEitherWay(a: string, b: string): Promise<boolean> {
    return this.blocks.isBlockedEitherWay(a, b);
  }

  async report(reporter: string, req: CreateReportRequest): Promise<void> {
    if (req.kind === 'user') {
      if (req.targetId === reporter) {
        throw new BadRequestException('You cannot report yourself');
      }
      // Don't queue reports against accounts that don't exist.
      if (!(await this.users.publicById(req.targetId))) {
        throw new NotFoundException('That account does not exist');
      }
    }
    if (req.kind === 'message') {
      const message = await this.messages.byId(req.targetId);
      if (!message) throw new NotFoundException('That message does not exist');
      if (message.sender === reporter) {
        throw new BadRequestException('You cannot report your own message');
      }
    }
    // Idempotent: one open report per (reporter, target). Quietly succeed so the
    // UI always confirms, without creating duplicate moderation work.
    if (await this.reports.hasOpenFor(reporter, req.kind, req.targetId)) {
      return;
    }
    await this.reports.createRow({
      reporter,
      kind: req.kind,
      targetId: req.targetId,
      ...(req.conversation ? { conversation: req.conversation } : {}),
      reason: req.reason,
      ...(req.note ? { note: req.note } : {}),
    });
    // Nudge the admin dashboard's Moderation view for the new report.
    this.events.emitToAdmins({ type: 'moderation.changed' });
  }
}
