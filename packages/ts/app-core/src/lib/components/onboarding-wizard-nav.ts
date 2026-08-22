/**
 * Which onboarding screen owns which profile field — and, from that, where a
 * refused Finish has to put the person.
 *
 * The wizard's last act is a preview that renders no fields at all, so a
 * validation failure discovered there paints its errors onto inputs that are not
 * mounted and leaves nothing on screen but a button that did nothing.
 *
 * Out here rather than inside the `.svelte` file for two reasons: this package's
 * vitest mounts nothing, so a routing decision written in a component is one no
 * test can hold to account, and the act-1 micro-steps sit here WITH it so the
 * router and the renderer read one list and cannot disagree about which screen a
 * field is on. {@link ACT1_REQUIRED} rides the same list for the same reason —
 * Continue and Finish are two gates in front of one save.
 */
import type { OnboardingProfile } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it here compiles and then fails at
// test time.
import { errorPaths } from '../profile-form-guard.js';

export type Act1Field = 'name' | 'wake' | 'sleep' | 'dob' | 'sex' | 'location.label';

/** An act-1 field with ONE error slot a caller can paint — every one of them
 *  but the nested location path. */
export type Act1LeafField = Exclude<Act1Field, 'location.label'>;

/** One screen of act 1. */
export type Act1Step = {
	/** The screen's one-line question, which IS its headline. */
	title: string;
	/** One line, and only where it helps the person ACT. */
	context?: string;
	/** What Continue validates before this screen may be left. A subset of
	 *  {@link owns} on purpose: the last screen holds only optional enrichers, so
	 *  it gates nothing. */
	gates: readonly Act1Field[];
	/** Every profile field this screen can edit, by its TOP-LEVEL name — what
	 *  routing needs, because an error arrives as a path INTO the field
	 *  (`location.label`) and the screen owns the whole of it. */
	owns: readonly (keyof OnboardingProfile)[];
};

/** ONE topic per screen (DESIGN.md). Clock format is deliberately no question at
 *  all: it defaults from the locale and rides the rhythm screen as a toggle. */
export const ACT1_STEPS: readonly Act1Step[] = [
	{ title: 'What should we call you?', gates: ['name'], owns: ['name'] },
	{
		title: 'When does your day usually run?',
		context: 'Drag the handles. Roughly right is exactly right.',
		gates: ['wake', 'sleep'],
		owns: ['wake', 'sleep']
	},
	{
		title: 'A little about you',
		gates: ['dob', 'sex'],
		// `age` is a derived mirror of `dob`, so this is the only screen where an
		// out-of-range age can be repaired, though nothing here asks for it.
		owns: ['dob', 'sex', 'age']
	},
	{ title: 'Where are you?', gates: ['location.label'], owns: ['location'] },
	{
		title: 'A bit more, if you like',
		context: 'All optional. Skip ahead any time.',
		gates: [],
		owns: ['cycle', 'bio', 'personality', 'focusStyle']
	}
];

/** Every field act 1 gates Continue on, in SCREEN order, so the whole-act
 *  validate reports the earliest unanswered question first. */
export const ACT1_FIELDS: readonly Act1Field[] = ACT1_STEPS.flatMap((s) => [...s.gates]);

/** A question act 1 insists on that the SCHEMA will not refuse on its own —
 *  "valid" and "answered" are not the same thing here. */
export type Act1Requirement = {
	/** Which answer is missing. A LEAF field, so the caller can always paint it
	 *  and route to the screen that owns it; a requirement never points
	 *  off-screen. */
	field: Act1LeafField;
	/** What that field says while it is empty. */
	message: string;
	answered: (data: Partial<OnboardingProfile>) => boolean;
};

/** `dob` is optional on the profile because pre-DOB rows carry only `age`, so
 *  nothing in the schema refuses an empty picker — but onboarding does ask, and
 *  every gate in front of the save has to ask the same question or Continue and
 *  Finish disagree about what a finished profile is. */
export const ACT1_REQUIRED: readonly Act1Requirement[] = [
	{
		field: 'dob',
		message: 'Please enter your date of birth.',
		answered: (d) => !!d.dob
	}
];

export function missingAnswer(data: Partial<OnboardingProfile>): Act1Requirement | null {
	return ACT1_REQUIRED.find((r) => !r.answered(data)) ?? null;
}

/** Scoped to one micro-step, so the person meets it on the screen that holds
 *  the field rather than at the end of the act. */
export function missingAnswerOn(
	sub: number,
	data: Partial<OnboardingProfile>
): Act1Requirement | null {
	const step = ACT1_STEPS[sub - 1];
	if (!step) return null;
	return ACT1_REQUIRED.find((r) => step.gates.includes(r.field) && !r.answered(data)) ?? null;
}

/** For the acts AFTER act 1, which have no micro-steps. */
const ACT_BY_FIELD: Partial<Record<keyof OnboardingProfile, number>> = {
	commitments: 2,
	goals: 2,
	amenities: 3
};

/** An act, and (in act 1) the micro-step within it. */
export type WizardStop = { act: number; sub: number };

/** Also where a failure goes when nothing on it can be pointed at. */
export const WIZARD_START: WizardStop = { act: 1, sub: 1 };

/** `commitments.0.label` is a problem with `commitments`, and `commitments` is
 *  what a screen owns. */
const topLevel = (path: string): string => path.split('.')[0];

/** 1-BASED. An unknown field falls to the first screen rather than to 0, which
 *  is not a micro-step. */
export function subFor(field: string): number {
	const owns = (s: Act1Step) => (s.owns as readonly string[]).includes(topLevel(field));
	const i = ACT1_STEPS.findIndex(owns);
	return i < 0 ? WIZARD_START.sub : i + 1;
}

const earlier = (a: WizardStop, b: WizardStop): WizardStop =>
	b.act < a.act || (b.act === a.act && b.sub < a.sub) ? b : a;

function stopFor(field: string, lastEditableAct: number): WizardStop {
	const act = ACT_BY_FIELD[field as keyof OnboardingProfile];
	if (act !== undefined) return { act: Math.min(act, lastEditableAct), sub: 1 };
	const i = ACT1_STEPS.findIndex((s) => (s.owns as readonly string[]).includes(field));
	return i < 0 ? WIZARD_START : { act: 1, sub: i + 1 };
}

/**
 * The EARLIEST screen holding something invalid, so the person walks forward
 * through what is left rather than being bounced between two of them.
 *
 * A field no screen owns — essentials, quotas, the understanding Pendi writes —
 * resolves to {@link WIZARD_START}, as does an invalid form with nothing to
 * point at. No screen would paint it, so the caller's sentence is the only thing
 * stopping the refusal being silent.
 */
function errorStop(errors: unknown, lastEditableAct: number): WizardStop {
	let stop: WizardStop | null = null;
	for (const path of errorPaths(errors)) {
		const next = stopFor(topLevel(path), lastEditableAct);
		stop = stop ? earlier(stop, next) : next;
	}
	return stop ?? WIZARD_START;
}

/** Why Finish refused: where the person goes, and the unanswered question to
 *  paint when the refusal is one (the schema has no error to paint for it). */
export type FinishRefusal = { stop: WizardStop; missing: Act1Requirement | null };

/**
 * `null` is the only "go ahead": the form validates AND every question act 1
 * insists on is answered. Both halves live here rather than at the two call
 * sites because an unanswered question is as wrong as an invalid value, and
 * splitting them is how a save refuses for one reason while pointing at another.
 */
export function finishRefusal(opts: {
	valid: boolean;
	/** A superforms `ValidationErrors` tree. */
	errors: unknown;
	/** The form as it stands, for the questions the schema does not refuse. */
	data: Partial<OnboardingProfile>;
	/** How many acts this wizard runs; the last one is the fieldless preview. */
	actCount: number;
}): FinishRefusal | null {
	// Never the last act: it is the fieldless preview, so a person sent there to
	// fix a field meets the very dead end this exists to remove.
	const lastEditableAct = Math.max(1, opts.actCount - 1);
	let stop = opts.valid ? null : errorStop(opts.errors, lastEditableAct);
	const missing = missingAnswer(opts.data);
	if (missing) {
		const at: WizardStop = { act: 1, sub: subFor(missing.field) };
		stop = stop ? earlier(stop, at) : at;
	}
	return stop ? { stop, missing } : null;
}
