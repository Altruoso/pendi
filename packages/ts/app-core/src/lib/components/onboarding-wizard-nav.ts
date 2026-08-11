/**
 * Which onboarding screen owns which profile field — and, from that, where a
 * refused Finish has to put the person.
 *
 * The wizard's last act is a preview: it renders no fields at all. So a
 * validation failure discovered there paints its errors on inputs that are not
 * mounted, and the only thing on screen is a button that did nothing. Both
 * shells that route Finish through a save of their own already answer that by
 * returning to the acts and saying one sentence (web's `finalize`, native's
 * `finalizeNative`, whose comment names the failure exactly: "never a silently
 * dead Finish on act 4 with the error off-screen"). The wizard's OWN submit —
 * the path taken when no `onFinish` is supplied, which today is native local
 * mode — had no such answer, and `onUpdate`'s `if (!f.valid) return;` made it
 * silent.
 *
 * This module is that answer, and it lives out here for two reasons. This
 * package's vitest mounts nothing, so a routing decision written inside a
 * `.svelte` file is a decision no test can hold to account. And the act-1
 * micro-steps sit here WITH it so the router and the renderer cannot come to
 * disagree about which screen a field is on: there is one list, and both read
 * it.
 *
 * The same list carries what act 1 asks for beyond what the schema refuses
 * ({@link ACT1_REQUIRED}), for the same reason: Continue and Finish are two
 * gates in front of one save, and a question only one of them asks is a
 * question the wizard does not really ask.
 */
import type { OnboardingProfile } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it here compiles and then fails at
// test time.
import { errorPaths } from '../profile-form-guard.js';

/** A field act 1 gates Continue on — the required, non-defaulted answers. */
export type Act1Field = 'name' | 'wake' | 'sleep' | 'dob' | 'sex' | 'location.label';

/** An act-1 field that is a plain top-level value, so it has one error slot a
 *  caller can paint. Every act-1 field but the nested location path. */
export type Act1LeafField = Exclude<Act1Field, 'location.label'>;

/** One screen of act 1. */
export type Act1Step = {
	/** The screen's one-line question, which IS its headline. */
	title: string;
	/** A single line of context, only where it helps the person ACT. */
	context?: string;
	/**
	 * What Continue validates before this screen may be left. A subset of
	 * {@link owns} on purpose: the last screen holds only optional enrichers, so
	 * it gates nothing and Continue is always a fine answer there.
	 */
	gates: readonly Act1Field[];
	/**
	 * Every profile field this screen can edit, by its TOP-LEVEL name — which is
	 * what routing needs, because an error arrives as a path into the field
	 * (`location.label`, `cycle.avgCycleLength`) and the screen owns the whole of
	 * it.
	 */
	owns: readonly (keyof OnboardingProfile)[];
};

/**
 * Act 1 broken into micro-steps — ONE topic per screen, so the user scans and
 * adjusts instead of parsing a form. Show, don't tell (DESIGN.md): a context
 * line exists only where it helps the user ACT — an instruction or an
 * expectation — never to narrate what Pendi does with the answer. Clock format
 * is no question at all: it defaults from the locale (prefs) and rides the
 * rhythm screen as a small toggle, right where times are visible.
 */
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
		// `age` is a derived mirror of `dob`, recomputed by the birth field itself
		// while it is mounted — so this screen is the only place an out-of-range
		// age can be repaired, even though nothing here asks for it directly.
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

/**
 * Every field act 1 gates Continue on, in SCREEN order — so the whole-act
 * safety validate reports the earliest unanswered question first, rather than
 * whichever one a hand-written list happened to name first.
 */
export const ACT1_FIELDS: readonly Act1Field[] = ACT1_STEPS.flatMap((s) => [...s.gates]);

/**
 * A question act 1 insists on that the SCHEMA will not refuse on its own.
 *
 * The list exists because "valid" and "answered" are not the same thing here,
 * and a gate that only asks the schema is looser than the wizard it guards.
 */
export type Act1Requirement = {
	/** Which answer is missing — the caller paints this field and routes to the
	 *  screen that owns it, so a requirement can never point off-screen. */
	field: Act1LeafField;
	/** What that field says while it is empty. */
	message: string;
	/** Answered? Asked of the form as it stands. */
	answered: (data: Partial<OnboardingProfile>) => boolean;
};

/**
 * Everything act 1 asks for beyond what `OnboardingProfile` itself enforces.
 *
 * `dob` is optional on the profile because pre-DOB rows carry only `age`, so
 * nothing in the schema refuses an empty picker — but onboarding does ask, and
 * every gate standing between the person and the save has to ask the same
 * question, or Continue and Finish end up disagreeing about what a finished
 * profile is. Continue refused it and Finish did not, which made "you cannot get
 * here without one" a property of how one caller happens to mount the wizard
 * rather than a rule the wizard keeps.
 */
export const ACT1_REQUIRED: readonly Act1Requirement[] = [
	{
		field: 'dob',
		message: 'Please enter your date of birth.',
		answered: (d) => !!d.dob
	}
];

/** The first thing act 1 insists on that this profile has not answered, or
 *  `null` when they are all answered. */
export function missingAnswer(data: Partial<OnboardingProfile>): Act1Requirement | null {
	return ACT1_REQUIRED.find((r) => !r.answered(data)) ?? null;
}

/**
 * The same question, scoped to one micro-step — what Continue asks before that
 * screen may be left, so the person meets it on the screen that holds the field
 * rather than at the end of the act.
 */
export function missingAnswerOn(
	sub: number,
	data: Partial<OnboardingProfile>
): Act1Requirement | null {
	const step = ACT1_STEPS[sub - 1];
	if (!step) return null;
	return ACT1_REQUIRED.find((r) => step.gates.includes(r.field) && !r.answered(data)) ?? null;
}

/** Which act edits a top-level field, for the acts after act 1. */
const ACT_BY_FIELD: Partial<Record<keyof OnboardingProfile, number>> = {
	commitments: 2,
	goals: 2,
	amenities: 3
};

/** A place in the wizard: an act, and (in act 1) the micro-step within it. */
export type WizardStop = { act: number; sub: number };

/**
 * The first screen of all. Where a failure goes when nothing on it can be
 * pointed at — the same place both shells send a refused save, because the
 * required answers live here and there is nowhere better to stand.
 */
export const WIZARD_START: WizardStop = { act: 1, sub: 1 };

/** The profile field a path belongs to: `commitments.0.label` is a problem with
 *  `commitments`, and `commitments` is what a screen owns. */
const topLevel = (path: string): string => path.split('.')[0];

/** The 1-based micro-step that owns a field (never a magic index). Unknown
 *  fields fall to the first screen rather than to index 0, which would be a
 *  micro-step that does not exist. */
export function subFor(field: string): number {
	const owns = (s: Act1Step) => (s.owns as readonly string[]).includes(topLevel(field));
	const i = ACT1_STEPS.findIndex(owns);
	return i < 0 ? WIZARD_START.sub : i + 1;
}

/** Whichever of two stops the person meets first walking forward. */
const earlier = (a: WizardStop, b: WizardStop): WizardStop =>
	b.act < a.act || (b.act === a.act && b.sub < a.sub) ? b : a;

function stopFor(field: string, lastEditableAct: number): WizardStop {
	const act = ACT_BY_FIELD[field as keyof OnboardingProfile];
	if (act !== undefined) return { act: Math.min(act, lastEditableAct), sub: 1 };
	const i = ACT1_STEPS.findIndex((s) => (s.owns as readonly string[]).includes(field));
	return i < 0 ? WIZARD_START : { act: 1, sub: i + 1 };
}

/**
 * Where to send someone whose form will not validate: the EARLIEST screen
 * holding something invalid, so they walk forward through what is left instead
 * of being bounced back and forth between two of them.
 *
 * `errors` is a superforms `ValidationErrors` tree. A field no screen owns
 * (essentials, quotas, the understanding Pendi writes — none of them are asked
 * for during onboarding) resolves to {@link WIZARD_START}: there is no screen
 * that would paint it, so the sentence the caller shows is what stops the
 * refusal being silent, and the start is where the answers that CAN be fixed
 * are. An invalid form with nothing to point at resolves there too, for the
 * same reason.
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
 * Whether Finish may submit, and where the person goes when it may not. `null`
 * is the only "go ahead": the form validates AND every question act 1 insists
 * on is answered.
 *
 * Both halves are here rather than at the two call sites because they are one
 * decision — the person is sent to the earliest screen with anything wrong on
 * it, and an unanswered question is as wrong as an invalid value. Splitting them
 * is how a save ends up refusing for one reason while pointing at the other.
 */
export function finishRefusal(opts: {
	/** Did the whole-form validation hold? */
	valid: boolean;
	/** What it said — a superforms `ValidationErrors` tree. */
	errors: unknown;
	/** The form as it stands, for the questions the schema does not refuse. */
	data: Partial<OnboardingProfile>;
	/** How many acts this wizard runs; the last one is the fieldless preview. */
	actCount: number;
}): FinishRefusal | null {
	// Never the last act: it is the sample-day preview, so a person sent there to
	// fix a field would meet the very dead end this exists to remove.
	const lastEditableAct = Math.max(1, opts.actCount - 1);
	let stop = opts.valid ? null : errorStop(opts.errors, lastEditableAct);
	const missing = missingAnswer(opts.data);
	if (missing) {
		const at: WizardStop = { act: 1, sub: subFor(missing.field) };
		stop = stop ? earlier(stop, at) : at;
	}
	return stop ? { stop, missing } : null;
}
