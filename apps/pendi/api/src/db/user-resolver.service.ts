import { Injectable } from '@nestjs/common';
import {
  AvatarRepository,
  DeletedUserRepository,
  UserRepository,
} from '@pendi/data';
import type { PublicUser } from '@pendi/types';

/**
 * Resolve user ids to wire `PublicUser`s (name/email + hasAvatar). The single
 * home for this mapping — circles, messages, projects, stories, and moderation
 * all share it instead of each re-deriving `publicById → hasAvatarFor`.
 */
@Injectable()
export class UserResolver {
  constructor(
    private readonly users: UserRepository,
    private readonly avatars: AvatarRepository,
    private readonly deletedUsers: DeletedUserRepository,
  ) {}

  /**
   * Map ids → PublicUser (deduped). Unknown ids are omitted unless
   * `tombstoneDeleted` is set, in which case hard-deleted accounts surface as a
   * generic "Deleted user" tombstone so their retained content (circle/DM
   * messages) still renders.
   */
  async resolve(
    ids: string[],
    opts: { tombstoneDeleted?: boolean } = {},
  ): Promise<Map<string, PublicUser>> {
    const uniq = [...new Set(ids)];
    const map = new Map<string, PublicUser>();
    const missing: string[] = [];
    for (const id of uniq) {
      const u = await this.users.publicById(id);
      if (u) map.set(id, { id: u.id, name: u.name, email: u.email });
      else missing.push(id);
    }
    if (opts.tombstoneDeleted && missing.length) {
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
