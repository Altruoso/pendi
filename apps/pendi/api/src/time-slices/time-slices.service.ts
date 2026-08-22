import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateTimeSliceRequest,
  type TimeSlice,
  type TimeSliceContainer,
  type TimeSliceTarget,
  type UpdateTimeSliceRequest,
} from '@pendi/types';
import {
  ProfileRepository,
  ProjectRepository,
  PursuitRepository,
  TimeSliceRepository,
  TodoRepository,
} from '@pendi/data';

/**
 * Time slices — the declared split of time the person ALREADY committed (#180,
 * L2 of the timeline). This service owns referential honesty and nothing else:
 * a container and a target that exist and are theirs, and `days` that narrows
 * the container's days rather than widening them (the type's own promise, and
 * the write is the only place it can be kept).
 *
 * It deliberately does NOT clamp `minutesPerDay` against
 * `Commitment.headspaceMin`. That is placement arithmetic and belongs in the
 * engine; refusing the write would turn a ceiling into a prohibition, and
 * docs/WELLBEING_EVIDENCE.md §0.0 spends judgment on defaults, never capability.
 */
/** Every message this service produces is user-facing, and a wire code reads as
 *  noise: "does not run on MO, TU". */
const DAY_NAMES: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};

/** "MO","WE","FR" → "Monday, Wednesday and Friday". */
function fmtDays(days: readonly string[]): string {
  const names = days.map((d) => DAY_NAMES[d] ?? d);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

@Injectable()
export class TimeSlicesService {
  constructor(
    private readonly slices: TimeSliceRepository,
    private readonly profiles: ProfileRepository,
    private readonly pursuits: PursuitRepository,
    private readonly projects: ProjectRepository,
    private readonly todos: TodoRepository,
  ) {}

  async list(userId: string): Promise<TimeSlice[]> {
    return this.slices.listByUser(userId);
  }

  async listByContainer(
    userId: string,
    containerId: string,
  ): Promise<TimeSlice[]> {
    return this.slices.listByContainer(userId, containerId);
  }

  async create(
    userId: string,
    req: CreateTimeSliceRequest,
  ): Promise<TimeSlice> {
    await this.assertContainer(userId, req.container);
    await this.assertTarget(userId, req.target);
    await this.assertDaysNarrow(userId, req.container, req.days);
    return this.slices.createFor(userId, {
      ...req,
      archived: false,
      createdAt: new Date().toISOString(),
    });
  }

  async update(
    userId: string,
    id: string,
    patch: UpdateTimeSliceRequest,
  ): Promise<TimeSlice> {
    const existing = await this.slices.get(userId, id);
    if (!existing) throw new NotFoundException('No such time slice');
    if (patch.container) await this.assertContainer(userId, patch.container);
    if (patch.target) await this.assertTarget(userId, patch.target);
    // A patch may move the slice, narrow its days, or both, so validate the
    // RESULTING pair rather than the half that happened to be sent.
    const container = patch.container ?? existing.container;
    // `days` is NULLABLE and a plain `??` is wrong: it folds an explicit `null`
    // ("clear the narrowing") into "not sent", then validates the STORED days
    // against the NEW container and rejects a row that has no days at all.
    // Three states, not two. Same idiom as engine/src/exam-planner.ts.
    const days =
      patch.days === null ? undefined : (patch.days ?? existing.days);
    await this.assertDaysNarrow(userId, container, days);
    const updated = await this.slices.patch(userId, id, patch);
    if (!updated) throw new NotFoundException('No such time slice');
    return updated;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.slices.remove(userId, id);
  }

  /** For a pursuit deleted or a commitment leaving the profile: a slice of time
   *  that no longer exists is unreachable, so it goes rather than lingering as a
   *  row the purge still has to carry. */
  async removeForContainer(userId: string, containerId: string): Promise<void> {
    await this.slices.removeByContainer(userId, containerId);
  }

  async removeForTarget(userId: string, targetId: string): Promise<void> {
    await this.slices.removeByTarget(userId, targetId);
  }

  private async assertContainer(
    userId: string,
    container: TimeSliceContainer,
  ): Promise<void> {
    if (container.kind === 'commitment') {
      const profile = await this.profiles.get(userId).catch(() => null);
      if (!(profile?.commitments ?? []).some((c) => c.id === container.id)) {
        throw new BadRequestException(
          'That commitment does not exist on your profile.',
        );
      }
      return;
    }
    if (!(await this.pursuits.get(userId, container.id))) {
      throw new BadRequestException(
        "We couldn't find that. It may have been deleted somewhere else, so try reloading.",
      );
    }
  }

  private async assertTarget(
    userId: string,
    target: TimeSliceTarget,
  ): Promise<void> {
    switch (target.kind) {
      // The label IS the target, so there is nothing to look up.
      case 'open':
        return;
      case 'project':
        if (!(await this.projects.get(userId, target.id))) {
          throw new BadRequestException(
            "We couldn't find that project. It may have been deleted somewhere else, so try reloading.",
          );
        }
        return;
      case 'pursuit':
        if (!(await this.pursuits.get(userId, target.id))) {
          throw new BadRequestException(
            "We couldn't find that. It may have been deleted somewhere else, so try reloading.",
          );
        }
        return;
      case 'todo': {
        // TodoRepository has no by-id read, and a to-do list is small and
        // already user-scoped, so the check rides the list rather than growing
        // that repository's surface.
        const todos = await this.todos.listByUser(userId).catch(() => []);
        if (!todos.some((t) => t.id === target.id)) {
          throw new BadRequestException(
            "We couldn't find that to-do. It may have been ticked off or deleted somewhere else, so try reloading.",
          );
        }
        return;
      }
    }
  }

  /**
   * Only a commitment container has weekdays to narrow, so a pursuit container
   * accepts whatever the person picked.
   *
   * REJECTED rather than silently intersected, because an intersection can come
   * back empty and a slice quietly running on no days at all is worse than a
   * sentence about the overlap. A commitment whose days change LATER is not an
   * error: the stored slice degrades to the intersection at read.
   */
  private async assertDaysNarrow(
    userId: string,
    container: TimeSliceContainer,
    days: TimeSlice['days'],
  ): Promise<void> {
    if (!days?.length || container.kind !== 'commitment') return;
    const profile = await this.profiles.get(userId).catch(() => null);
    const commitment = (profile?.commitments ?? []).find(
      (c) => c.id === container.id,
    );
    if (!commitment) return; // assertContainer already spoke to this
    const allowed = new Set(commitment.days);
    const stray = days.filter((d) => !allowed.has(d));
    if (stray.length) {
      // No "slice", no "container", no raw weekday code — none of the three has
      // ever appeared in front of a person.
      throw new BadRequestException(
        `${commitment.label} only runs on ${fmtDays(commitment.days)}, so this can go on those days.`,
      );
    }
  }
}
