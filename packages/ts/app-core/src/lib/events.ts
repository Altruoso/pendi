// Maps day-timeline CRUD intents onto the @pendi/client schedule/override API.
// "This day" edits use per-day overrides; "all upcoming" edits append a new
// schedule version (docs/SCHEDULING.md). One-time events are `add` overrides.
import type {
	PlanBlock,
	RecurringBlock,
	TimeKind,
	ActivityType,
	GoalCategory,
	NatureTag,
	TaskAppeal
} from '@pendi/types';
import { WAKE_OVERRIDE_UID } from '@pendi/engine';
import { api } from './api.js';

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

export interface EventFields {
	title: string;
	kind: TimeKind;
	activityType: ActivityType;
	start: string; // HH:MM
	durationMin: number;
	goal?: string;
	category?: GoalCategory;
	/** Nature tags — the balance lenses read these (a funeral is
	 *  social+obligation; a watch party adds leisure). */
	natures?: NatureTag[];
	appeal?: TaskAppeal;
	/** Ask for a quiet nudge shortly before this one starts. Per-block opt-in on
	 *  top of the (off-by-default) Plan blocks notification category. */
	notifyAtStart?: boolean;
	/** Minutes of head start for that nudge. */
	notifyLeadMin?: number;
}

const today = () => new Date().toISOString().slice(0, 10);
const newUid = () => `evt-${crypto.randomUUID().slice(0, 8)}`;
const startMinute = (iso: string): number => {
	const m = /T(\d{2}):(\d{2})/.exec(iso);
	return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};
export const hhmm = (min: number): string =>
	`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function rruleFor(days: Weekday[]): string {
	return days.length === 0 || days.length >= 7
		? 'FREQ=DAILY'
		: `FREQ=WEEKLY;BYDAY=${days.join(',')}`;
}

/** The editable fields of a rendered block (for prefilling the editor / drags). */
export function fieldsOf(block: PlanBlock): EventFields {
	const s = startMinute(block.start);
	return {
		title: block.title,
		kind: block.kind,
		activityType: block.activityType,
		start: hhmm(s),
		durationMin: startMinute(block.end) - s,
		goal: block.interest,
		category: block.category,
		natures: block.natures,
		appeal: block.appeal,
		notifyAtStart: block.notifyAtStart,
		notifyLeadMin: block.notifyLeadMin
	};
}

const patchOf = (f: EventFields) => ({
	title: f.title,
	kind: f.kind,
	activityType: f.activityType,
	startLocal: f.start,
	durationMin: f.durationMin,
	goal: f.goal,
	category: f.category,
	natures: f.natures,
	appeal: f.appeal ?? null,
	// Always sent, never left undefined: a `modify` patch merges, so omitting
	// this on an un-tick would leave the old `true` standing and keep nudging.
	notifyAtStart: f.notifyAtStart ?? false,
	notifyLeadMin: f.notifyLeadMin
});

// ── Add ──────────────────────────────────────────────────────────────────────

/** Add a one-time event and return its uid (so callers can focus/scroll to it). */
export async function addOneTime(date: string, f: EventFields): Promise<string> {
	const uid = newUid();
	await api.saveOverride({ date, uid, op: 'add', patch: patchOf(f) });
	return uid;
}

export async function addRecurring(date: string, f: EventFields, days: Weekday[]): Promise<void> {
	const sched = await api.getSchedule(date);
	const block: RecurringBlock = {
		uid: newUid(),
		title: f.title,
		kind: f.kind,
		activityType: f.activityType,
		natures: f.natures,
		appeal: f.appeal,
		notifyAtStart: f.notifyAtStart ?? false,
		notifyLeadMin: f.notifyLeadMin,
		rrule: rruleFor(days),
		startLocal: f.start,
		durationMin: f.durationMin,
		goal: f.goal,
		category: f.category,
		energyRequirement: 0.3,
		value: 0.5,
		recommendation: ''
	};
	await api.updateSchedule({
		blocks: [...sched.blocks, block],
		validFrom: today(),
		source: 'user'
	});
}

// ── Edit ─────────────────────────────────────────────────────────────────────

/** Edit just this date. Recurring → `modify` override; one-time → re-save the add. */
export function editThisDay(date: string, block: PlanBlock, f: EventFields): Promise<void> {
	return api.saveOverride({
		date,
		uid: block.uid,
		op: block.recurring ? 'modify' : 'add',
		patch: patchOf(f)
	});
}

/** Edit all upcoming occurrences — append a schedule version with the block updated. */
export async function editAll(
	date: string,
	block: PlanBlock,
	f: EventFields,
	days: Weekday[]
): Promise<void> {
	const sched = await api.getSchedule(date);
	const blocks = sched.blocks.map((b) =>
		b.uid === block.uid
			? {
					...b,
					title: f.title,
					kind: f.kind,
					activityType: f.activityType,
					natures: f.natures,
					appeal: f.appeal,
					notifyAtStart: f.notifyAtStart ?? false,
					notifyLeadMin: f.notifyLeadMin,
					startLocal: f.start,
					durationMin: f.durationMin,
					goal: f.goal,
					category: f.category,
					rrule: rruleFor(days)
				}
			: b
	);
	await api.updateSchedule({ blocks, validFrom: today(), source: 'user' });
}

// ── Drag (move / resize) — always a this-day change ──────────────────────────

export function moveBlock(date: string, block: PlanBlock, startMin: number): Promise<void> {
	return editThisDay(date, block, { ...fieldsOf(block), start: hhmm(startMin) });
}

export function resizeBlock(
	date: string,
	block: PlanBlock,
	startMin: number,
	durationMin: number
): Promise<void> {
	return editThisDay(date, block, { ...fieldsOf(block), start: hhmm(startMin), durationMin });
}

// ── Delete ───────────────────────────────────────────────────────────────────

/** Engine-suggested blocks (nap, release slots, pursuit/practice sessions)
 *  exist only inside the expansion — there's no `add` override to delete, so
 *  dismissing them means saving an `exclude` the engine respects on the next
 *  expand. A uid missing from this set silently falls to `deleteOverride`,
 *  which deletes nothing and lets the block respawn on the next expand. */
export const ENGINE_SUGGESTED = /^(nap$|release-|pursuit-|practice-)/;

export function removeThisDay(date: string, block: PlanBlock): Promise<void> {
	return block.recurring || ENGINE_SUGGESTED.test(block.uid)
		? api.saveOverride({ date, uid: block.uid, op: 'exclude' })
		: api.deleteOverride(date, block.uid);
}

export async function removeAll(date: string, block: PlanBlock): Promise<void> {
	const sched = await api.getSchedule(date);
	await api.updateSchedule({
		blocks: sched.blocks.filter((b) => b.uid !== block.uid),
		validFrom: today(),
		source: 'user'
	});
}

// ── Per-date wake override (the manual counterpart to the chat set_wake_time
// tool — never AI-gated). Rides the override system as the special uid `wake`;
// the engine re-anchors that day's energy curve and back-plans the bedtime. ──

/** Set a one-off wake time ("HH:MM") for a single date (overrides the standing
 *  wake just for that day). */
export function setWakeForDay(date: string, hhmm: string): Promise<void> {
	return api.saveOverride({
		date,
		uid: WAKE_OVERRIDE_UID,
		op: 'modify',
		patch: { startLocal: hhmm }
	});
}

/** Clear a one-off wake override, returning the day to the standing wake. */
export function clearWakeForDay(date: string): Promise<void> {
	return api.deleteOverride(date, WAKE_OVERRIDE_UID);
}
