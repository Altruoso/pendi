import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Tracker,
  TrackerData,
  trackerWithSignal,
  type CreateTrackerRequest,
  type CreateTrackerGroupRequest,
  type IngestTrackerRequest,
  type LogTrackerRequest,
  type LogTrackerResponse,
  type TrackerGroup,
  type TrackerSystem,
  type UpdateTrackerRequest,
  type UpdateTrackerGroupRequest,
} from '@pendi/types';
import { localDayOf } from '@pendi/engine';
import {
  TrackerRepository,
  TrackerGroupRepository,
  ActivityCounterRepository,
} from '@pendi/data';
import { TrackerDeriveService } from './tracker-derive.service';
import { ComparisonFanoutService } from '../tracker-comparisons/comparison-fanout.service';

/**
 * User-defined trackers (a named metric + its dated series in one `data` blob),
 * and the surface over AMBIENT signals: a `derived` tracker's per-day series is
 * computed on read by {@link TrackerDeriveService}, nothing stored. Meta edits
 * merge; the series and the signal spec are written WHOLESALE (deletion-safe).
 */
@Injectable()
export class TrackerService {
  constructor(
    private readonly trackers: TrackerRepository,
    private readonly groups: TrackerGroupRepository,
    private readonly counters: ActivityCounterRepository,
    private readonly derive: TrackerDeriveService,
    @Optional() private readonly comparisons?: ComparisonFanoutService,
  ) {}

  /**
   * Every comparison this tracker feeds hears that it moved — after a write that
   * changes what the series SAYS, and equally after one that changes what it
   * MEANS, since `unit` and `target` resolve this member's completion criterion
   * (`memberCriterion` in `@pendi/types`) and can swing the whole chart between
   * its two axes without a number changing.
   *
   * Never awaited: the write itself must land whether or not the courtesy does.
   */
  private announce(userId: string, trackerId: string): void {
    this.comparisons?.trackerChanged(userId, trackerId);
  }

  /** An explicit ambient mark (commitment attended / amenity used). Day defaults
   *  to today; delta to +1. */
  async mark(
    userId: string,
    system: string,
    ref: string,
    day: string | undefined,
    delta: number | undefined,
  ): Promise<void> {
    const d = day ?? new Date().toISOString().slice(0, 10);
    await this.counters.record(userId, system, ref, d, delta ?? 1);
    // A mark names a SYSTEM, not a tracker, so the fan-out has to ask which of
    // this user's derived trackers read that system. Off the write path — the
    // mark is saved by the time this runs.
    void this.announceMarkedSystem(userId, system).catch(() => undefined);
  }

  private async announceMarkedSystem(
    userId: string,
    system: string,
  ): Promise<void> {
    if (!this.comparisons) return;
    // The cheap question first: almost nobody is in a comparison, and this path
    // runs on every mark.
    if (!(await this.comparisons.participates(userId))) return;
    for (const tracker of await this.trackers.listByUser(userId)) {
      const spec = trackerWithSignal(tracker).signal;
      if (tracker.source === 'derived' && spec?.system === system) {
        this.announce(userId, tracker.id);
      }
    }
  }

  async list(userId: string): Promise<Tracker[]> {
    return (await this.trackers.listByUser(userId)).map(trackerWithSignal);
  }

  async get(userId: string, id: string): Promise<Tracker | null> {
    const t = await this.trackers.get(userId, id);
    return t ? trackerWithSignal(t) : null;
  }

  create(userId: string, req: CreateTrackerRequest): Promise<Tracker> {
    const now = new Date().toISOString();
    return this.trackers.createFor(userId, {
      name: req.name,
      unit: req.unit,
      emoji: req.emoji,
      color: req.color,
      source: req.source ?? 'manual',
      signal: req.signal,
      activityMetric: req.activityMetric,
      target: req.target,
      createdAt: now,
      updatedAt: now,
      data: { counts: {} },
    });
  }

  /**
   * Patch meta (MERGE), and/or REPLACE the signal spec and the series (SET).
   *
   * `unit`, `target` and `signal` can all be CLEARED and all read the same way:
   * absent leaves the stored value, an explicit `null` removes it, a value
   * replaces it — and `0` is a goal of zero, not an eraser. Hence the
   * `!== undefined` gates below rather than truthiness ones: dropping a `null`
   * here turns "stop deriving this, I'll log it myself" into a silent 200.
   *
   * **Clearing `signal` does not touch `source`, and vice versa.** A patch that
   * mentions one says nothing about the other; inferring the clear would destroy
   * a spec the caller never mentioned.
   */
  async update(
    userId: string,
    id: string,
    req: UpdateTrackerRequest,
  ): Promise<Tracker> {
    const { data, signal, ...meta } = req;
    const now = new Date().toISOString();
    let current = await this.trackers.get(userId, id);
    if (!current) throw new NotFoundException('Tracker not found');
    if (Object.keys(meta).length) {
      current =
        (await this.trackers.patch(userId, id, { ...meta, updatedAt: now })) ??
        current;
    }
    if (signal !== undefined) {
      current =
        (await this.trackers.setSignal(userId, id, signal, now)) ?? current;
    }
    if (data) {
      current = (await this.trackers.setData(userId, id, data, now)) ?? current;
    }
    // Four fields, not one. A new series is obvious; re-pointing a SIGNAL
    // rewrites every day of a derived tracker at once, and clearing it rewrites
    // them to nothing. `unit` and `target` touch no day at all yet decide what
    // every watching comparison measures this member against — a cleared
    // `target` can drop the whole chart to value mode for everybody, since
    // fraction mode is all-or-nothing (`ComparisonAxis`). A rename or a colour
    // says nothing about anybody's days and stays silent.
    if (
      data ||
      signal !== undefined ||
      meta.unit !== undefined ||
      meta.target !== undefined
    ) {
      this.announce(userId, id);
    }
    return trackerWithSignal(current);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.trackers.remove(userId, id);
    // Members stay bound and simply have nothing to show, so every chart has to
    // refetch to stop drawing a series that is gone.
    this.announce(userId, id);
  }

  async ingest(
    userId: string,
    id: string,
    req: IngestTrackerRequest,
  ): Promise<Tracker> {
    const current = await this.trackers.get(userId, id);
    if (!current) throw new NotFoundException('Tracker not found');
    const base = req.mode === 'replace' ? {} : { ...current.data.counts };
    for (const { date, value } of req.entries) {
      if (value === 0) delete base[date];
      else base[date] = value;
    }
    const data = TrackerData.parse({ counts: base, notes: current.data.notes });
    const updated = await this.trackers.setData(
      userId,
      id,
      data,
      new Date().toISOString(),
    );
    if (!updated) throw new NotFoundException('Tracker not found');
    this.announce(userId, id);
    return trackerWithSignal(updated);
  }

  /**
   * Move ONE day by a signed amount — the tap, as opposed to {@link update}'s
   * wholesale write. The arithmetic happens in one transaction at the data,
   * because a phone widget, a browser tab and a chat bot can all log the same
   * second: two taps that both read `3` and both write `4` lose one.
   *
   * The day is the caller's LOCAL day — `date` when they named one, otherwise
   * today bucketed by their `tz`, the `getTimezoneOffset()` convention (positive
   * WEST of UTC). A tap at 11pm belongs to the day the person is living in.
   */
  async log(
    userId: string,
    id: string,
    req: LogTrackerRequest,
  ): Promise<LogTrackerResponse> {
    const date = req.date ?? localDayOf(new Date().toISOString(), req.tz ?? 0);
    const out = await this.trackers.logDelta(userId, id, date, req.delta);
    if (out === 'not-found') throw new NotFoundException('Tracker not found');
    if (out === 'not-manual') {
      throw new BadRequestException(
        "This tracker is derived from your activity — it doesn't take manual logs",
      );
    }
    this.announce(userId, id);
    return out;
  }

  /** `{}` for a non-derived tracker — manual and external callers read their
   *  stored `data.counts` directly. */
  async series(
    userId: string,
    id: string,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<Record<string, number>> {
    const t = await this.get(userId, id);
    if (!t) throw new NotFoundException('Tracker not found');
    if (t.source !== 'derived' || !t.signal) return {};
    return this.derive.deriveSpec(userId, t.signal, from, to, tzOffsetMin);
  }

  /** One signal derived AD HOC, with no saved tracker behind it. */
  signalSeries(
    userId: string,
    system: TrackerSystem,
    metric: string,
    ref: string | undefined,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<Record<string, number>> {
    return this.derive.deriveSpec(
      userId,
      {
        system,
        metric,
        sources: ref ? [{ system, metric, ref }] : undefined,
        aggregate: 'sum',
      },
      from,
      to,
      tzOffsetMin,
    );
  }

  signals() {
    return this.derive.signalCatalog();
  }

  refs(
    userId: string,
    system: TrackerSystem,
  ): Promise<Array<{ id: string; label: string }>> {
    return this.derive.resolveRefs(userId, system);
  }

  listGroups(userId: string): Promise<TrackerGroup[]> {
    return this.groups.listByUser(userId);
  }

  async getGroup(userId: string, id: string): Promise<TrackerGroup | null> {
    return this.groups.get(userId, id);
  }

  createGroup(
    userId: string,
    req: CreateTrackerGroupRequest,
  ): Promise<TrackerGroup> {
    const now = new Date().toISOString();
    return this.groups.createFor(userId, {
      name: req.name,
      emoji: req.emoji,
      color: req.color,
      refKind: req.refKind,
      members: req.members ?? [],
      createdAt: now,
      updatedAt: now,
    });
  }

  async updateGroup(
    userId: string,
    id: string,
    req: UpdateTrackerGroupRequest,
  ): Promise<TrackerGroup> {
    const updated = await this.groups.patch(userId, id, {
      ...req,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) throw new NotFoundException('Group not found');
    return updated;
  }

  removeGroup(userId: string, id: string): Promise<void> {
    return this.groups.remove(userId, id);
  }
}
