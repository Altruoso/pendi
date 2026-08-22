import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AvailabilityGrant, AvailabilityScope } from '@pendi/types';
import {
  AvailabilityGrantRepository,
  CircleMembershipRepository,
  CircleRepository,
  UserRepository,
  type StoredGrant,
} from '@pendi/data';

/**
 * The authority on availability visibility. Free/busy is visible only where its
 * owner GRANTED it — to everyone they are connected to, to a circle, or to one
 * person, each forever or until an expiry. Grants are the single source of
 * truth, and the per-circle and per-friend "share" toggles write one.
 */
@Injectable()
export class AvailabilityVisibilityService {
  constructor(
    private readonly grants: AvailabilityGrantRepository,
    private readonly members: CircleMembershipRepository,
    private readonly users: UserRepository,
    private readonly circles: CircleRepository,
  ) {}

  private isLive(g: StoredGrant): boolean {
    return !g.expiresAt || Date.parse(g.expiresAt) > Date.now();
  }

  /** Expired grants are filtered here and physically dropped only by the
   *  mutations, so this path never writes and cannot race one. */
  async activeGrants(userId: string): Promise<StoredGrant[]> {
    return (await this.grants.getFor(userId)).filter((g) => this.isLive(g));
  }

  async canSee(
    ownerId: string,
    viewerId: string,
    opts?: { circleId?: string },
  ): Promise<boolean> {
    if (ownerId === viewerId) return true;
    const grants = await this.activeGrants(ownerId);
    if (grants.some((g) => g.scope === 'everyone')) return true;
    if (grants.some((g) => g.scope === 'person' && g.target === viewerId)) {
      return true;
    }
    const circleGrants = grants
      .filter((g) => g.scope === 'circle' && g.target)
      .map((g) => g.target as string);
    if (!circleGrants.length) return false;
    if (opts?.circleId && circleGrants.includes(opts.circleId)) return true;
    const viewerCircles = new Set(
      (await this.members.listByUser(viewerId)).map((m) => m.circle),
    );
    return circleGrants.some((cid) => viewerCircles.has(cid));
  }

  async sharesWithCircle(userId: string, circleId: string): Promise<boolean> {
    const grants = await this.activeGrants(userId);
    return grants.some(
      (g) =>
        g.scope === 'everyone' ||
        (g.scope === 'circle' && g.target === circleId),
    );
  }

  /** Enriched for display, with grants pointing at a deleted person or circle
   *  dropped rather than rendered blank. */
  async getGrants(userId: string): Promise<AvailabilityGrant[]> {
    const grants = await this.activeGrants(userId);
    // Circles are batched; persons are few enough to resolve one at a time.
    const circleIds = [
      ...new Set(
        grants
          .filter((g) => g.scope === 'circle' && g.target)
          .map((g) => g.target as string),
      ),
    ];
    const circleMap = new Map(
      (await this.circles.byIds(circleIds)).map((c) => [c.id, c]),
    );
    const out: AvailabilityGrant[] = [];
    for (const g of grants) {
      const base = {
        id: g.id,
        ...(g.expiresAt ? { expiresAt: g.expiresAt } : {}),
        createdAt: g.createdAt,
      };
      if (g.scope === 'everyone') {
        out.push({ ...base, scope: 'everyone' });
      } else if (g.scope === 'person' && g.target) {
        const u = await this.users.publicById(g.target);
        if (u) {
          out.push({
            ...base,
            scope: 'person',
            person: { id: u.id, name: u.name, email: u.email },
          });
        }
      } else if (g.scope === 'circle' && g.target) {
        const c = circleMap.get(g.target);
        if (c) {
          out.push({
            ...base,
            scope: 'circle',
            circle: {
              id: c.id,
              name: c.name,
              ...(c.emoji ? { emoji: c.emoji } : {}),
            },
          });
        }
      }
    }
    return out;
  }

  async addGrant(
    userId: string,
    scope: AvailabilityScope,
    targetId: string | undefined,
    expiresAt: string | undefined,
  ): Promise<AvailabilityGrant[]> {
    if (scope === 'circle') {
      if (!targetId || !(await this.members.get(targetId, userId))) {
        throw new BadRequestException('You are not in that circle');
      }
    } else if (scope === 'person') {
      if (!targetId || !(await this.users.publicById(targetId))) {
        throw new BadRequestException('No such person');
      }
      if (targetId === userId) {
        throw new BadRequestException("You can't grant yourself");
      }
    } else {
      targetId = undefined; // everyone takes no target
    }
    const all = (await this.grants.getFor(userId)).filter((g) =>
      this.isLive(g),
    );
    // One grant per (scope, target), so re-granting only moves the expiry.
    const next = all.filter(
      (g) => !(g.scope === scope && (g.target ?? '') === (targetId ?? '')),
    );
    next.push({
      id: randomUUID(),
      scope,
      ...(targetId ? { target: targetId } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      createdAt: new Date().toISOString(),
    });
    await this.grants.setFor(userId, next);
    return this.getGrants(userId);
  }

  async removeGrant(userId: string, id: string): Promise<AvailabilityGrant[]> {
    const all = await this.grants.getFor(userId);
    await this.grants.setFor(
      userId,
      all.filter((g) => g.id !== id && this.isLive(g)),
    );
    return this.getGrants(userId);
  }

  async setPersonGrant(
    userId: string,
    personId: string,
    on: boolean,
    expiresAt?: string,
  ): Promise<void> {
    if (on) {
      await this.addGrant(userId, 'person', personId, expiresAt);
      return;
    }
    const all = await this.grants.getFor(userId);
    await this.grants.setFor(
      userId,
      all.filter(
        (g) =>
          this.isLive(g) && !(g.scope === 'person' && g.target === personId),
      ),
    );
  }

  async setCircleGrant(
    userId: string,
    circleId: string,
    on: boolean,
    expiresAt?: string,
  ): Promise<void> {
    if (on) {
      await this.addGrant(userId, 'circle', circleId, expiresAt);
      return;
    }
    const all = await this.grants.getFor(userId);
    await this.grants.setFor(
      userId,
      all.filter(
        (g) =>
          this.isLive(g) && !(g.scope === 'circle' && g.target === circleId),
      ),
    );
  }
}
