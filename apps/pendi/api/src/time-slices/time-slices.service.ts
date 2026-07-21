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
 * Time slices — the declared split of time the person ALREADY committed
 * (issue #180, L2 of the timeline). One mutation path for the manual form; the
 * engine reads the stored rows and does the placing.
 *
 * What this service owns is referential honesty, and nothing else:
 *
 * - **A container must exist and be theirs.** A slice of a commitment nobody
 *   has is time that will never appear, and it degrades silently rather than
 *   loudly — the same reason `ProjectsService.assertPairable` rejects an
 *   unknown commitment at the door.
 * - **A target must exist and be theirs**, for every arm of the union that
 *   names one. `open` names nothing by design (its label IS the target).
 * - **`days` narrows the container's days; it never widens them.** That is the
 *   type's own promise, and the only place it can be kept is the write.
 *
 * What it deliberately does NOT own: clamping `minutesPerDay` against
 * `Commitment.headspaceMin`. That is placement arithmetic, it lives in the
 * engine where the day is actually built, and refusing the write would turn a
 * ceiling into a prohibition — docs/WELLBEING_EVIDENCE.md §0.0 spends judgment
 * on defaults, never on capability.
 */
/** Wire weekday codes read as noise to a person: "does not run on MO, TU".
 *  Every message this service produces is user-facing, so it speaks in days. */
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
    // A patch may move the slice, narrow its days, or both — validate the
    // RESULTING pair, never the half that happened to be sent.
    const container = patch.container ?? existing.container;
    // `days` is NULLABLE, so `??` is wrong here: it folds an explicit `null`
    // ("clear the narrowing") into "not sent" and validates the STORED days
    // against the NEW container. Clearing the days while moving a slice was
    // therefore rejected — although the resulting row has no days at all, which
    // is trivially narrow. Three states, not two, and each means something
    // different. Same idiom as engine/src/exam-planner.ts.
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

  /** Cascade a container's disappearance. Called when a pursuit is deleted and
   *  when a commitment leaves the profile: a slice of time that no longer
   *  exists is unreachable, so it goes with it rather than lingering as a row
   *  the purge still has to carry. */
  async removeForContainer(userId: string, containerId: string): Promise<void> {
    await this.slices.removeByContainer(userId, containerId);
  }

  /** Cascade a target's disappearance (a deleted project, pursuit or todo). */
  async removeForTarget(userId: string, targetId: string): Promise<void> {
    await this.slices.removeByTarget(userId, targetId);
  }

  // ── Referential checks ─────────────────────────────────────────────────────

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
      // Purposeful time with no entity behind it — the label IS the target, so
      // there is nothing to look up.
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
        // TodoRepository has no by-id read (its own service never needed one),
        // and a todo list is small and already user-scoped, so the existence
        // check rides the list rather than growing the repository's surface.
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
   * `TimeSlice.days` narrows the container's own days and never widens them.
   * Only a commitment container has weekdays to narrow, so a pursuit container
   * accepts whatever the person picked.
   *
   * Rejected rather than silently intersected: an intersection can come back
   * empty, and a slice that quietly runs on no days at all is worse than a
   * sentence explaining the overlap. A commitment whose days change LATER is
   * not an error — the stored slice degrades to the intersection at read,
   * which is the same stance `busyInside` takes on containment.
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
      // No "slice", no "container", no raw weekday codes — none of the three
      // has ever appeared in front of a person.
      throw new BadRequestException(
        `${commitment.label} only runs on ${fmtDays(commitment.days)}, so this can go on those days.`,
      );
    }
  }
}
