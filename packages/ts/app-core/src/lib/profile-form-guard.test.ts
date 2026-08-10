import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The `/server` entry, not the root one: the root re-exports SuperDebug.svelte,
// which a plain node test run cannot load. `superValidate` is the same function
// the client's `validateForm` runs, and returns the same `errors` tree.
import { superValidate } from 'sveltekit-superforms/server';
import { zod4 } from 'sveltekit-superforms/adapters';
import type { z } from 'zod';
import {
	DayBreak as DayBreakSchema,
	Essentials,
	OnboardingProfile,
	Understanding,
	UnderstandingNote
} from '@pendi/types';
import type { Commitment, DayBreak, OnboardingProfile as Profile } from '@pendi/types';
import {
	AUTOSAVE_DEBOUNCE_MS,
	BREAK_CAP,
	BreakDraft,
	NOTE_CAP,
	type AutosaveStatus,
	autosaveStep,
	capNotice,
	createProfileAutosave,
	draftNoteError,
	errorPaths,
	listCap,
	unsavedNotice
} from './profile-form-guard.js';
import { tooLong } from './text-bounds.js';

/**
 * The Life tab edits ONE profile superform and saves the profile as ONE row, so
 * a single value that will not parse takes the whole tab's autosave down with
 * it. These tests cover the two halves of never losing an edit to that: keeping
 * a list off the ceiling that would make it unsavable, and — when something IS
 * invalid — turning the failure into a sentence that names where it is.
 *
 * The cap tests deliberately do not assert against a number typed here. They
 * ask the SCHEMA what it accepts and require the guard's answer to match it at
 * every length, so a guard that is off by one (or a schema that moves) fails
 * rather than agreeing with a hardcoded twin.
 */

const A_NOTE = { id: 'n1', text: 'Runs hot before noon.', at: '2026-08-01T09:00:00Z' };
const A_BREAK: DayBreak = { id: 'b1', label: 'Coffee', kind: 'drink', anchor: 'morning' };
const A_COMMITMENT: Commitment = {
	id: 'c1',
	type: 'work',
	label: 'Work',
	days: ['MO'],
	start: '09:00',
	end: '17:00',
	commuteMin: 0
};

/** A profile that parses, so each case below fails for exactly one reason. */
const VALID_PROFILE: Profile = {
	name: 'Ada',
	age: 34,
	sex: 'female',
	wake: '07:00',
	sleep: '23:00',
	location: { label: 'Lisbon' },
	amenities: [],
	commitments: [],
	goals: [],
	essentials: { breaks: [A_BREAK] }
};

/**
 * `superValidate` is typed against Zod's INPUT type, where every `z.preprocess`
 * field (`at`, the legacy meal anchors) reads as a required `unknown`. The
 * fixtures are written in the stored/output shape the app actually holds — a
 * legitimate input — so the cast is the round trip, not a silenced error.
 */
const validate = (p: Profile) =>
	superValidate(p as Partial<z.input<typeof OnboardingProfile>>, zod4(OnboardingProfile));

const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ ...A_NOTE, id: `n${i}` }));
const breaks = (n: number): DayBreak[] =>
	Array.from({ length: n }, (_, i) => ({ ...A_BREAK, id: `b${i}` }));

describe('listCap', () => {
	it('reads the ceiling off the live schemas', () => {
		// Pinned to the schema's own numbers: if Zod's shape moves under
		// `listCap`, this fails here rather than silently returning "no cap" and
		// letting an unsavable 41st note through in the app.
		expect(NOTE_CAP).toBe(40);
		expect(BREAK_CAP).toBe(12);
		expect(listCap(Understanding.shape.notes)).toBe(40);
		expect(listCap(Essentials.shape.breaks)).toBe(12);
	});

	it('has no ceiling to report for something that is not a capped list', () => {
		expect(listCap(OnboardingProfile.shape.name)).toBeUndefined();
		expect(listCap(OnboardingProfile.shape.commitments)).toBeUndefined();
		expect(listCap(undefined)).toBeUndefined();
		expect(listCap({ nonsense: true })).toBeUndefined();
	});
});

describe('capNotice', () => {
	it('permits exactly the lengths the schema still accepts — notes', () => {
		for (let n = 0; n <= NOTE_CAP! + 2; n++) {
			const oneMoreParses = Understanding.safeParse({ notes: notes(n + 1) }).success;
			expect({ n, allowed: capNotice(n, NOTE_CAP, 'notes') === null }).toEqual({
				n,
				allowed: oneMoreParses
			});
		}
	});

	it('permits exactly the lengths the schema still accepts — breaks', () => {
		for (let n = 0; n <= BREAK_CAP! + 2; n++) {
			const oneMoreParses = Essentials.safeParse({ breaks: breaks(n + 1) }).success;
			expect({ n, allowed: capNotice(n, BREAK_CAP, 'breaks') === null }).toEqual({
				n,
				allowed: oneMoreParses
			});
		}
	});

	it('states the ceiling and the way out, so the disabled control is not a dead one', () => {
		expect(capNotice(40, 40, 'notes')).toBe('Up to 40 notes here — remove one to add another.');
		expect(capNotice(12, 12, 'breaks')).toBe('Up to 12 breaks here — remove one to add another.');
	});

	it('never blocks when the ceiling could not be read', () => {
		expect(capNotice(0, undefined, 'notes')).toBeNull();
		expect(capNotice(9999, undefined, 'notes')).toBeNull();
	});
});

describe('autosaveStep', () => {
	const S = 'changed';
	const LAST = 'saved';

	it('saves a changed, valid form', () => {
		expect(autosaveStep({ snapshot: S, lastSaved: LAST, valid: true })).toBe('save');
	});

	it('never treats an invalid form as nothing-to-save — the data loss itself', () => {
		expect(autosaveStep({ snapshot: S, lastSaved: LAST, valid: false })).toBe('block');
		// Including before anything has ever been persisted.
		expect(autosaveStep({ snapshot: S, lastSaved: null, valid: false })).toBe('block');
	});

	it('skips an unchanged form, valid or not', () => {
		// Equal to what is already stored: there is nothing to persist and nothing
		// to warn about, whatever the schema thinks of the stored row.
		expect(autosaveStep({ snapshot: S, lastSaved: S, valid: true })).toBe('skip');
		expect(autosaveStep({ snapshot: S, lastSaved: S, valid: false })).toBe('skip');
	});

	it('leaves no changed-and-invalid input that resolves to save or skip', () => {
		for (const lastSaved of [null, LAST, '']) {
			for (const valid of [true, false]) {
				expect(autosaveStep({ snapshot: S, lastSaved, valid })).toBe(valid ? 'save' : 'block');
			}
		}
	});
});

describe('draftNoteError', () => {
	it('refuses a note with no words — the tap that used to commit an unsavable row', () => {
		for (const empty of ['', ' ', '\t', '\n  \n']) {
			expect(draftNoteError(empty)).toBe('A note needs a few words before it can be saved.');
			// And the schema agrees about what it would have produced.
			expect(Understanding.safeParse({ notes: [{ ...A_NOTE, text: empty.trim() }] }).success).toBe(
				false
			);
		}
	});

	it('accepts a note that has them', () => {
		expect(draftNoteError('Runs hot before noon.')).toBeNull();
		expect(draftNoteError('  x  ')).toBeNull();
	});

	// The `maxlength={200}` that used to make this unreachable was removed with
	// the other hard stops on this tab — rightly, since it truncates a paste in
	// silence. But nothing replaced it: a 300-character note passed this guard,
	// joined `$formData`, and stopped the ENTIRE Life tab saving from a section
	// the person had already scrolled past. The ceiling has to be enforced
	// wherever the hard stop was removed, or removing it is just moving the loss.
	it('refuses a note past the ceiling, where the words can still be edited', () => {
		const max = UnderstandingNote.shape.text.maxLength;
		expect(max).not.toBeNull();
		const over = 'x'.repeat(max! + 1);
		expect(draftNoteError(over)).toBe(tooLong('note', max!));
		// And the profile would indeed have refused it — this is the row that
		// would have taken the tab down.
		expect(Understanding.safeParse({ notes: [{ ...A_NOTE, text: over }] }).success).toBe(false);
	});

	it('accepts a note exactly at the ceiling, and judges the trimmed text', () => {
		const max = UnderstandingNote.shape.text.maxLength!;
		const exact = 'x'.repeat(max);
		expect(draftNoteError(exact)).toBeNull();
		expect(Understanding.safeParse({ notes: [{ ...A_NOTE, text: exact }] }).success).toBe(true);
		// `commitNote` pushes the TRIMMED text, so the guard must judge that and
		// not the raw string — otherwise it refuses a note the profile takes.
		expect(draftNoteError(`  ${exact}  `)).toBeNull();
		expect(Understanding.safeParse({ notes: [{ ...A_NOTE, text: exact }] }).success).toBe(true);
	});

	it('speaks the same sentence as the other Life-tab forms', () => {
		// Not a restatement of the copy — the point is that this guard and the
		// exam/committed-time name fields resolve to ONE sentence, so softening it
		// later is one edit rather than three.
		const max = UnderstandingNote.shape.text.maxLength!;
		expect(draftNoteError('x'.repeat(max + 1))).toBe(tooLong('note', max));
		expect(draftNoteError('x'.repeat(max + 1))).not.toMatch(/Too big|expected string/);
	});
});

describe('BreakDraft', () => {
	/** The least a break can be and still parse. */
	const A_BREAK = { id: 'b1', label: 'Coffee' };
	const labelIssues = (input: Record<string, unknown>) => {
		const r = BreakDraft.safeParse(input);
		return r.success
			? []
			: r.error.issues.filter((i) => i.path[0] === 'label').map((i) => i.message);
	};

	it('answers an empty name in Pendi’s words, and says it exactly once', () => {
		// The pipe is what makes this ONE message. Layered onto `DayBreak.label`
		// instead, zod 4 runs both checks — our sentence would render underneath
		// "Too small: expected string to have >=1 characters", which is worse than
		// either alone.
		const msgs = labelIssues({ ...A_BREAK, label: '' });
		expect(msgs).toHaveLength(1);
		expect(msgs[0]).not.toMatch(/Too small|expected string/);
	});

	it('answers a name past the ceiling with the shared sentence, once', () => {
		const max = DayBreakSchema.shape.label.maxLength;
		expect(max).not.toBeNull();
		const msgs = labelIssues({ ...A_BREAK, label: 'x'.repeat(max! + 1) });
		expect(msgs).toEqual([tooLong('name', max!)]);
	});

	it('takes a name exactly at the ceiling, and trims before judging', () => {
		const max = DayBreakSchema.shape.label.maxLength!;
		const exact = 'x'.repeat(max);
		expect(BreakDraft.safeParse({ ...A_BREAK, label: exact }).success).toBe(true);
		// Trimmed first, so whitespace neither pushes a good name over the edge…
		const padded = BreakDraft.safeParse({ ...A_BREAK, label: `  ${exact}  ` });
		expect(padded.success).toBe(true);
		if (padded.success) expect(padded.data.label).toBe(exact);
		// …nor passes off as a name.
		expect(labelIssues({ ...A_BREAK, label: '   ' })).toHaveLength(1);
	});

	it('changes the label field and nothing else about a break', () => {
		// The extend replaces one field; every other bound is still the entity's,
		// so the modal cannot come to accept a break the profile would refuse.
		for (const bad of [
			{ ...A_BREAK, durationMin: 4 },
			{ ...A_BREAK, durationMin: 181 },
			{ ...A_BREAK, caffeineMg: 601 },
			{ ...A_BREAK, id: '' },
			{ ...A_BREAK, kind: 'feast' }
		]) {
			expect(BreakDraft.safeParse(bad).success).toBe(false);
			expect(DayBreakSchema.safeParse(bad).success).toBe(false);
		}
		// And a good one parses to the same thing under both.
		const good = { ...A_BREAK, kind: 'drink' as const, caffeineMg: 130, durationMin: 15 };
		expect(BreakDraft.safeParse(good)).toEqual(DayBreakSchema.safeParse(good));
	});

	it('accepts everything the entity accepts, so the draft can never be the narrower gate', () => {
		// Anything `DayBreak` takes with a already-trimmed label, `BreakDraft` must
		// take too — the draft exists to say the refusals better, not to add any.
		for (const b of [
			A_BREAK,
			{ ...A_BREAK, at: '09:30', anchor: 'morning' as const },
			{ ...A_BREAK, skip: true },
			{ ...A_BREAK, durationMin: 5 },
			{ ...A_BREAK, durationMin: 180 },
			{ ...A_BREAK, kind: 'drink' as const, caffeineMg: 0 },
			{ ...A_BREAK, kind: 'drink' as const, caffeineMg: 600 },
			{ ...A_BREAK, label: 'x' },
			{ ...A_BREAK, id: 'y'.repeat(64) }
		]) {
			expect(DayBreakSchema.safeParse(b).success).toBe(true);
			expect(BreakDraft.safeParse(b).success).toBe(true);
		}
	});
});

describe('errorPaths', () => {
	it('finds nothing in a clean tree', () => {
		expect(errorPaths(undefined)).toEqual([]);
		expect(errorPaths({})).toEqual([]);
		// An empty message list is not an error.
		expect(errorPaths({ name: [] })).toEqual([]);
		expect(errorPaths({ understanding: { notes: [] } })).toEqual([]);
	});

	it('reports leaves, nested leaves, array indexes and object-level errors', () => {
		expect(errorPaths({ name: ['Required'] })).toEqual(['name']);
		expect(errorPaths({ essentials: { breaks: { _errors: ['Too big'] } } })).toEqual([
			'essentials.breaks._errors'
		]);
		// Superforms indexes array members; holes (valid members) are skipped.
		const sparse: unknown[] = [];
		sparse[2] = { text: ['Too small'] };
		expect(errorPaths({ understanding: { notes: sparse } })).toEqual([
			'understanding.notes.2.text'
		]);
	});
});

describe('unsavedNotice', () => {
	it('says nothing when nothing is wrong', () => {
		expect(unsavedNotice(undefined)).toBeNull();
		expect(unsavedNotice({})).toBeNull();
		expect(unsavedNotice({ understanding: { notes: [] } })).toBeNull();
	});

	it('names the section the error is in', () => {
		expect(unsavedNotice({ understanding: { notes: [{ text: ['Too small'] }] } })).toBe(
			"Not saved yet — Pendi's read on you has an unfinished edit."
		);
		expect(unsavedNotice({ essentials: { breaks: { _errors: ['Too big'] } } })).toBe(
			'Not saved yet — Breaks has an unfinished edit.'
		);
		expect(unsavedNotice({ commitments: [{ label: ['Too small'] }] })).toBe(
			'Not saved yet — Commitments has an unfinished edit.'
		);
	});

	it('points at Settings for a field this tab cannot edit', () => {
		expect(unsavedNotice({ dob: ['Enter a date of birth'] })).toBe(
			'Not saved yet — your profile details need a look in Settings.'
		);
	});

	it('prefers a section the user can reach from here over one they cannot', () => {
		// `dob` sorts first in the schema, but pointing at Settings while an empty
		// note sits two sections down would be true and useless.
		expect(
			unsavedNotice({
				dob: ['Enter a date of birth'],
				understanding: { notes: [{ text: ['Too small'] }] }
			})
		).toBe("Not saved yet — Pendi's read on you has an unfinished edit.");
	});
});

describe('the failures this exists to catch, through real superforms validation', () => {
	// Not hand-written error trees: these run the same validation the Life tab
	// runs and feed its actual output to the notice, so the two can't drift.

	it('an empty note — the tap that used to kill the tab silently', async () => {
		const v = await validate({
			...VALID_PROFILE,
			understanding: { notes: [{ ...A_NOTE, text: '' }] }
		});
		expect(v.valid).toBe(false);
		expect(unsavedNotice(v.errors)).toBe(
			"Not saved yet — Pendi's read on you has an unfinished edit."
		);
	});

	it('a 13th break — the cap nothing used to enforce', async () => {
		const v = await validate({
			...VALID_PROFILE,
			essentials: { breaks: breaks(BREAK_CAP! + 1) }
		});
		expect(v.valid).toBe(false);
		expect(unsavedNotice(v.errors)).toBe('Not saved yet — Breaks has an unfinished edit.');
	});

	it('a 41st note — the other cap nothing used to enforce', async () => {
		const v = await validate({ ...VALID_PROFILE, understanding: { notes: notes(NOTE_CAP! + 1) } });
		expect(v.valid).toBe(false);
		expect(unsavedNotice(v.errors)).toBe(
			"Not saved yet — Pendi's read on you has an unfinished edit."
		);
	});

	it('a fractional commute — the stepper accepts it, the schema does not', async () => {
		const v = await validate({
			...VALID_PROFILE,
			commitments: [{ ...A_COMMITMENT, commuteMin: 12.5 }]
		});
		expect(v.valid).toBe(false);
		expect(unsavedNotice(v.errors)).toBe('Not saved yet — Commitments has an unfinished edit.');
	});

	it('says nothing about a profile that saves cleanly', async () => {
		const v = await validate(VALID_PROFILE);
		expect(v.valid).toBe(true);
		expect(unsavedNotice(v.errors)).toBeNull();
	});
});

/**
 * A stand-in for the Life tab: one string for the whole form, a validator the
 * test can flip, and a save the test holds open on the wire for as long as it
 * likes. `edit()` is the page's `$effect` — the only thing that hands a new
 * shape over — so nothing here can schedule a pass the real page wouldn't.
 */
function lifeTab() {
	let shape = 'seed';
	let valid = true;
	const saved: string[] = [];
	const status: AutosaveStatus[] = [];
	const blocked: (string | null)[] = [];
	const errors: unknown[] = [];
	const painted: boolean[] = [];
	const landedBack: string[] = [];
	let land: ((ok: boolean) => void) | null = null;

	const auto = createProfileAutosave<string>({
		read: () => ({ data: shape, snapshot: shape }),
		validate: async (paint) => {
			painted.push(paint);
			return {
				valid,
				// The shape of a real superforms failure, so the notice under test is
				// the one the page would actually show.
				errors: valid ? {} : { understanding: { notes: [{ text: ['Too small'] }] } }
			};
		},
		save: (data) =>
			new Promise<void>((resolve, reject) => {
				saved.push(data);
				land = (ok) => (ok ? resolve() : reject(new Error('offline')));
			}),
		onSaved: (d) => landedBack.push(d),
		onStatus: (s) => status.push(s),
		onBlocked: (n) => blocked.push(n),
		onError: (e) => errors.push(e)
	});
	auto.seed(shape);

	/** Drain the promise chain a pass runs through (validate → save → finally). */
	const flush = async () => {
		for (let i = 0; i < 8; i++) await Promise.resolve();
	};
	return {
		auto,
		saved,
		status,
		blocked,
		errors,
		painted,
		landedBack,
		/** Everything the runner has said to the page, however it said it. */
		get spoken() {
			return status.length + blocked.length + errors.length + landedBack.length;
		},
		/** Type something. */
		edit(next: string) {
			shape = next;
			auto.notify(shape);
		},
		/** What the schema will say about the form from now on. */
		setValid(v: boolean) {
			valid = v;
		},
		/** Let the debounce fire, and the pass it starts run as far as it can. */
		async debounce(windows = 1) {
			await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * windows);
			await flush();
		},
		/** The save on the wire lands (or fails). */
		async settle(ok = true) {
			land?.(ok);
			land = null;
			await flush();
		},
		/** True only while a save is out. */
		get saving() {
			return auto.saving;
		}
	};
}

describe('createProfileAutosave', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('never saves the shape it was seeded with', async () => {
		const t = lifeTab();
		await t.debounce(20);
		expect(t.saved).toEqual([]);
		expect(t.status).toEqual([]);
	});

	it('coalesces a burst of typing into one save', async () => {
		const t = lifeTab();
		t.edit('a');
		await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS - 1);
		t.edit('ab');
		await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS - 1);
		t.edit('abc');
		expect(t.saved).toEqual([]);
		await t.debounce();
		expect(t.saved).toEqual(['abc']);
	});

	it('a save cannot swallow an edit made while it was on the wire', async () => {
		// THE failure this whole thing exists to stop, in its last hiding place:
		// the save window. A pass that arrives while one is out stands down at the
		// door — correctly, one save at a time — and the debounce that scheduled it
		// has already fired, so unless the finished save re-arms, that edit is on
		// the floor: unsaved, unpainted, unmentioned, and gone at the next reload.
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		expect(t.saved).toEqual(['a']);
		expect(t.saving).toBe(true);

		t.edit('b'); // typed during the save …
		await t.debounce(); // … and its debounce fires INSIDE the window
		expect(t.saved).toEqual(['a']); // stood down, as designed

		await t.settle(); // save A lands
		await t.debounce(); // the re-arm's own debounce
		expect(t.saved).toEqual(['a', 'b']);

		await t.settle(); // and B lands too
		expect(t.saving).toBe(false);
		expect(t.status).toEqual(['saving', 'saved', 'saving', 'saved']);
	});

	it('and if that edit will not validate, it says so instead of saving it', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.setValid(false);
		t.edit('emptied a note');
		await t.debounce();
		await t.settle();
		await t.debounce();
		expect(t.saved).toEqual(['a']);
		expect(t.blocked.at(-1)).toBe("Not saved yet — Pendi's read on you has an unfinished edit.");
	});

	it('re-arms for the edit and then stops — a failing save is not retried forever', async () => {
		// The re-arm compares against the shape THIS pass attempted, not the last
		// one persisted. Off `lastSaved`, a rejected save would re-arm on its own
		// failure and re-send forever with nobody touching the keyboard.
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		await t.settle(false); // A fails, and nothing was typed meanwhile
		await t.debounce(20);
		expect(t.saved).toEqual(['a']); // exactly one attempt
		expect(t.errors).toHaveLength(1);
		expect(t.status).toEqual(['saving', 'idle']);
	});

	it('a failed save still carries the edit that landed during it — once', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.edit('b');
		await t.debounce();
		await t.settle(false); // A fails, but B was typed while it was out
		await t.debounce();
		expect(t.saved).toEqual(['a', 'b']); // B still gets its pass
		await t.settle(false); // and when B fails too …
		await t.debounce(20);
		expect(t.saved).toEqual(['a', 'b']); // … the chain ends there
	});

	it('does not re-run when nothing changed while the save was out', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		await t.settle();
		await t.debounce(20);
		expect(t.saved).toEqual(['a']);
		expect(t.status).toEqual(['saving', 'saved']);
	});

	it('an invalid form blocks, and reverting the edit clears the notice', async () => {
		const t = lifeTab();
		t.setValid(false);
		t.edit('a');
		await t.debounce();
		expect(t.saved).toEqual([]);
		expect(t.blocked.at(-1)).toBe("Not saved yet — Pendi's read on you has an unfinished edit.");
		// Undoing it back to the seeded shape: nothing to save, nothing to warn about.
		t.edit('seed');
		expect(t.blocked.at(-1)).toBeNull();
		await t.debounce(20);
		expect(t.saved).toEqual([]);
	});

	it('a reseed becomes the new baseline, and drops the pass meant for the old one', async () => {
		const t = lifeTab();
		t.edit('a');
		t.auto.seed('a'); // the server's shape, taken while the debounce was pending
		await t.debounce(20);
		expect(t.saved).toEqual([]);
		expect(t.auto.lastSaved).toBe('a');
	});

	it('teardown drops a pass that had not started', async () => {
		const t = lifeTab();
		t.edit('a');
		t.auto.dispose();
		await t.debounce(20);
		expect(t.saved).toEqual([]);
	});

	it('teardown does not drop the edit a save on the wire still owes a pass', async () => {
		// Leaving the page a second after typing is not consent to lose what you
		// typed. The save under way finishes and its follow-up still runs, so the
		// words land — deliberately, and documented on `dispose` as such.
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.edit('b'); // typed during the save …
		await t.debounce(); // … stood down at the door
		t.auto.dispose(); // … and now they navigate away
		await t.settle(); // A lands
		await t.debounce(); // the follow-up settles B
		expect(t.saved).toEqual(['a', 'b']);
	});

	it('but it stops talking to the page it no longer has', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.edit('b');
		await t.debounce();
		t.auto.dispose();
		const spoken = t.spoken;
		await t.settle();
		await t.debounce();
		expect(t.saved).toEqual(['a', 'b']); // the write still happened …
		expect(t.spoken).toBe(spoken); // … and nothing was painted for it
	});

	it('and a save that fails after they leave does not toast on the page they are on now', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.auto.dispose();
		await t.settle(false);
		await t.debounce(20);
		expect(t.errors).toEqual([]);
		expect(t.saved).toEqual(['a']); // and no retry chases them either
	});

	it('never paints errors into a form nobody is looking at', async () => {
		const t = lifeTab();
		t.edit('a');
		await t.debounce();
		t.setValid(false);
		t.edit('emptied a note'); // invalid, typed during the save
		await t.debounce();
		t.auto.dispose();
		await t.settle();
		await t.debounce();
		expect(t.saved).toEqual(['a']); // nothing invalid was written
		// The deciding pass still runs; the painting one has nowhere to paint.
		expect(t.painted).not.toContain(true);
		expect(t.blocked.at(-1)).toBeNull();
	});
});
