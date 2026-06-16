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
 * The authority on availability visibility. My free/busy is visible to someone
 * only if I've granted it: to EVERYONE I'm connected to, to a CIRCLE (its
 * members), or to a specific PERSON — each forever or until an expiry. Grants
 * are the single source of truth; the per-circle / per-friend "share" toggles
 * write circle / person grants.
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

  /**
   * Live grants. Read-only — expired grants are filtered here and physically
   * dropped only by the explicit mutations (add/remove), so the read path never
   * writes (avoids a read-modify-write race with a concurrent mutation).
   */
  async activeGrants(userId: string): Promise<StoredGrant[]> {
    return (await this.grants.getFor(userId)).filter((g) => this.isLive(g));
  }

  /** Does `viewer` get to see `owner`'s free/busy right now? */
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

  /** Do I share my free/busy with this circle (a circle grant, or everyone)? */
  async sharesWithCircle(userId: string, circleId: string): Promise<boolean> {
    const grants = await this.activeGrants(userId);
    return grants.some(
      (g) =>
        g.scope === 'everyone' ||
        (g.scope === 'circle' && g.target === circleId),
    );
  }

  /** My grants, enriched for display (dead person/circle refs dropped). */
  async getGrants(userId: string): Promise<AvailabilityGrant[]> {
    const grants = await this.activeGrants(userId);
    // Batch the circle lookups (persons are few — resolved individually).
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
    // One grant per (scope, target) — re-granting just updates the expiry.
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

  /** Toggle a person grant (the per-friend "share my free time" switch). */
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

  /** Toggle a circle grant (the per-circle "share with this circle" switch). */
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
