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
 * now also the surface over AMBIENT signals: a `derived` tracker holds a
 * {@link TrackerSignalSpec} whose per-day series is computed on read by
 * {@link TrackerDeriveService} (nothing stored). Meta edits merge; the series
 * and the signal spec are written WHOLESALE (deletion-safe) — see
 * {@link TrackerRepository}. Legacy `activity` rows are migrated on read.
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
   * Every comparison this tracker feeds hears that it moved.
   *
   * Called after each write that changes what a member's series SAYS — a logged
   * day, a re-pointed signal, a deleted tracker — **or what it MEANS.** That
   * second half is not a nicety: this tracker's `unit` and `target` resolve its
   * owner's completion criterion in every comparison it is bound to
   * (`memberCriterion` in @pendi/types), so moving a goal here moves the
   * denominator everybody else's chart draws this person against, and can take
   * the whole chart between its two axes without a single number changing. See
   * {@link Tracker.target}, which states the same widening from the form's side.
   *
   * Never awaited: the fan-out is a courtesy to other people's charts, and the
   * log itself must land whether or not it succeeds. {@link
   * ComparisonFanoutService.trackerChanged} swallows its own failures for the
   * same reason.
   */
  private announce(userId: string, trackerId: string): void {
    this.comparisons?.trackerChanged(userId, trackerId);
  }

  /** Record an explicit ambient mark (commitment attended / amenity used) into the
   *  capture table. Day defaults to today; delta defaults to +1. */
  async mark(
    userId: string,
    system: string,
    ref: string,
    day: string | undefined,
    delta: number | undefined,
  ): Promise<void> {
    const d = day ?? new Date().toISOString().slice(0, 10);
    await this.counters.record(userId, system, ref, d, delta ?? 1);
    // A mark names a SYSTEM, not a tracker: it lands in the capture table, and
    // whichever of this user's derived trackers read that system change with
    // it. So the fan-out asks which of their trackers those are. Off the write
    // path entirely — the mark is already saved by the time this runs.
    void this.announceMarkedSystem(userId, system).catch(() => undefined);
  }

  private async announceMarkedSystem(
    userId: string,
    system: string,
  ): Promise<void> {
    if (!this.comparisons) return;
    // Ask the cheap question first: almost nobody is in a comparison, and
    // listing somebody's whole tracker shelf to discover that is a bad trade on
    // a path that runs every time a mark lands.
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
   * Patch meta (MERGE), and/or REPLACE the signal spec + the series (SET) — each
   * with the right SurrealDB verb so a switched group/source or a dropped day
   * really disappears.
   *
   * THREE fields can be CLEARED, and all three read the same: absent leaves the
   * stored value, an explicit `null` removes it, a value replaces it. `0` is not
   * the eraser for `target`; it is a goal of zero and is stored as one.
   *
   * They do not clear by the same MECHANISM, because they do not travel by the
   * same verb. `target` and `unit` ride the meta MERGE, where the null travels
   * straight through, is stored, and is stripped again on read ({@link
   * TrackerRepository.patch}). `signal` never touches that patch — it is a
   * nested object, so it goes out as a whole-object SET, and on a SET a clear
   * can be spelled properly: `signal = NONE` erases the key outright, in the
   * same single write that stamps `updatedAt` ({@link
   * TrackerRepository.setSignal}). Hence the `!== undefined` gate below rather
   * than a truthiness one — `null` is an instruction, and dropping it here would
   * turn "stop deriving this, I'll log it myself" into a silent no-op that still
   * returns 200.
   *
   * **Clearing `signal` does not touch `source`, and changing `source` does not
   * touch `signal`.** A patch that mentions one says nothing about the other; a
   * service that inferred the clear would destroy a spec its caller never
   * mentioned, breaking the very rule ("an absent key leaves the stored value")
   * that makes every other field on this request safe to omit. The tracker
   * editor sends both together because it is the one surface holding both
   * controls — see {@link UpdateTrackerRequest.signal}.
   *
   * All three clears are LOUD, and the announce below treats them as such — a
   * unit is what {@link sameUnit} matches a comparison member against, so
   * removing it changes who is measured how, not just what a label reads.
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
    // A new series is the obvious case; a new SIGNAL is the quiet one — a
    // derived tracker's days are computed from its spec, so re-pointing the
    // spec rewrites every day of it at once, and REMOVING the spec rewrites
    // them to nothing: a cleared derived tracker derives an empty series, so
    // every comparison reading it has just lost the whole member's history at a
    // stroke. `unit` and `target` are the
    // quietest of all: they touch no day, and they change what every watching
    // comparison measures this member against, up to and including which axis
    // the whole chart is drawn on. A rename or a colour still says nothing
    // about anybody's days and still stays silent.
    //
    // `!== undefined` and not a truthiness check, deliberately: `target: null`
    // is a CLEAR, and it is the loudest of the three — this member stops being
    // measured against their own number, and what replaces it is not nothing:
    // the comparison's shared default takes over wherever the units allow it
    // (`memberCriterion` rule 3). Where it cannot, the member has no criterion
    // at all, and fraction mode is ALL-OR-NOTHING, so the whole chart falls
    // back to value mode for everybody watching rather than that one row
    // (`ComparisonAxis`). `target: 0` is a real goal — an abstinence goal, and
    // the one value that refuses the shared default — and announces for the
    // same reason.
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
    // The series a comparison was reading has just gone. Members stay bound
    // (their row still says they picked something) and simply have nothing to
    // show, so the chart has to be refetched to stop drawing what is gone.
    this.announce(userId, id);
  }

  /** External ingestion (the `external` source). */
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
   * Move ONE day by a signed amount — the tap.
   *
   * The distinction from {@link update} is the whole reason this exists.
   * `update` writes the series WHOLESALE, which is right for an edit made in a
   * form and a lost update for a tap: two taps both read `3`, both write `4`,
   * and one is simply gone. With a phone widget, a browser tab and a chat bot
   * all able to log the same second, that race is ordinary rather than
   * theoretical — so the arithmetic happens where the data is, in one
   * transaction, and the value that comes back is what the row now holds.
   *
   * The day is the caller's LOCAL day: `date` when they named one (a caller
   * that names a date has already decided which day it means), otherwise today
   * bucketed by their `tz` offset — the `getTimezoneOffset()` convention the
   * series endpoints already use, positive WEST of UTC. A tap at 11pm belongs to
   * the day the person is living in, not the one the server is.
   *
   * The comparison fan-out fires exactly as it does for a form edit: a logged
   * day changes what this person's series SAYS, and everyone charting alongside
   * them is owed the same redraw whichever door the number came through.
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

  /** The derived per-day series for a `derived` tracker; `{}` otherwise (manual/
   *  external read their stored `data.counts` directly). */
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

  /** Derive an AD-HOC single signal (system + metric + optional ref) into a
   *  per-day series — no saved tracker. Backs the reverse mini-views. */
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

  // ── Reusable groups ──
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
