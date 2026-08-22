import { Injectable } from '@nestjs/common';
import {
  AvatarRepository,
  DeletedUserRepository,
  UserRepository,
} from '@pendi/data';
import type { PublicUser } from '@pendi/types';

/**
 * The single home for id → `PublicUser`: every feature shares it rather than
 * re-deriving `publicById → hasAvatarFor`.
 */
@Injectable()
export class UserResolver {
  constructor(
    private readonly users: UserRepository,
    private readonly avatars: AvatarRepository,
    private readonly deletedUsers: DeletedUserRepository,
  ) {}

  /**
   * An unknown id is OMITTED unless `tombstoneDeleted` is set, which surfaces a
   * hard-deleted account as a generic tombstone so its retained messages still
   * render.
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
