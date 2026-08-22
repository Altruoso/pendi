/**
 * The house voice for a bound in this package — one sentence per RULE, keyed by
 * the field the rule is on, so deleting the rule silences its sentence.
 *
 * It lives HERE because `@pendi/app-core` depends on `@pendi/widgets`, so a map
 * both can read has to sit under both, beside the schemas whose bounds it voices.
 *
 * **INSTALLED rather than imported.** {@link installFormVoice} is called by the
 * client shells at boot and nobody else: the API parses these same schemas and
 * wants zod's precision in its logs, not a sentence written for a form field.
 *
 * **It can only ever replace zod's OWN words** — a global error map is zod's
 * lowest-priority message source, so a field that already carries a sentence
 * keeps it. That is what makes installing app-wide safe, and why a surface
 * needing something more specific (the circle emoji box, whose ceiling counts
 * UTF-16 units against a box showing one glyph) just says it.
 *
 * Two entry points read this one map: {@link formVoiceErrorMap} for forms that
 * parse a wire schema and render `Form.FieldErrors`, and {@link formVoice} for
 * the surfaces that re-voice issues AFTER a `safeParse` (`form-copy.ts` in
 * app-core), which need the candidate to tell an empty field from a wrong one
 * and to remap a union's path onto the flat field that produced it.
 *
 * **Writing a sentence here: state the bound as a fact about the WORLD, and
 * never restate a number.** "A day only has 24 hours' worth of minutes in it",
 * not "expected number to be <=1440"; a sentence that wants the figure is handed
 * it off the issue, so a bound that moves takes its sentence with it. Where the
 * figure is unreadable to a person — 175,200 minutes — say the fact instead and
 * let a test pin the bound.
 */
import { z } from "zod";

/** A refusal, as much of it as a sentence needs. Structural rather than zod's
 *  own issue union, so this file does not pin a version's type exports and both
 *  entry points can hand it the same thing. */
export type FormRefusal = {
  /** Zod's code for the check — `too_big`, `too_small`, … */
  code: string;
  /** Where the value sits in the schema that refused it. */
  path?: readonly PropertyKey[] | undefined;
  minimum?: number | bigint | undefined;
  maximum?: number | bigint | undefined;
};

/**
 * How one rule is said, given the bound it declared.
 *
 * The argument is the schema's own figure — `maximum` on a `too_big`, `minimum`
 * on a `too_small` — so a sentence that wants to name it can, without a second
 * copy of the number existing anywhere. A sentence that reads better without it
 * ignores it.
 */
export type FormSentence = (limit: number) => string;

/**
 * The sentences, keyed `<field>:<zod code>`.
 *
 * The key is the FIELD the rule is on, not the path to it, so one entry serves
 * every schema that has that field: `note` is a note whether it is a step's or
 * a report's, and the ceiling comes off whichever schema raised the issue. A
 * dotted key (`subtasks.title`) is matched first where a field needs different
 * words inside a particular parent.
 */
export type FormVoiceMap = Readonly<Record<string, FormSentence>>;

/**
 * How a length ceiling on a free-text field is SAID — in one place, for every
 * form that has one. `thing` is the word the sentence uses for the field.
 *
 * **There is deliberately no `maxlength` on the inputs these bound.** A hard
 * stop is not feedback: while typing the character that never appears is an
 * absence, and on a paste it is silent truncation. Accepting the whole paste and
 * saying it is a little long leaves the words intact and lets the PERSON choose
 * which of them matter.
 */
export const tooLong = (thing: string, max: number) =>
  `That ${thing} is a little long — ${max} characters or fewer.`;

/** A free-text ceiling, in the shared sentence, for a field called `thing`. */
const longer = (thing: string): FormSentence => {
  return (max) => tooLong(thing, max);
};

/**
 * The smallest stretch of time worth putting anywhere. Shared by every
 * minutes field with a floor, because the floor means the same thing on all of
 * them: below this there is no session, only a note in a calendar.
 */
const shortestStretch: FormSentence = (min) =>
  `${min} minutes is the shortest stretch worth setting aside.`;

export const FORM_VOICE: FormVoiceMap = {
  // One sentence, one shape, the ceiling read off whichever schema refused.
  "bio:too_big": longer("bit about your life"),
  "description:too_big": longer("description"),
  "note:too_big": longer("note"),
  "title:too_big": longer("title"),
  // A to-do's checklist row is a step, not a title, and it is the one place the
  // parent has to be part of the key — `title` alone is the to-do's own.
  "subtasks.title:too_big": longer("step"),
  "firstStep:too_big": longer("first step"),
  "ifThen:too_big": longer("if-then plan"),
  "name:too_big": longer("name"),
  "name:too_small": () => "Give it a name.",

  // `minutesPerPeriod` is minutes spent across a period of up to a year, so its
  // ceiling is 365 eight-hour days — a figure nobody reads as one. The sentence
  // says the fact; `form-voice.test.ts` pins the arithmetic.
  "minutesPerPeriod:too_small": shortestStretch,
  "minutesPerPeriod:too_big": () =>
    "A year of eight-hour days is as much time as one cadence carries.",
  "periodDays:too_small": () => "A day is the shortest a period gets.",
  "periodDays:too_big": () => "A year is as long as a period gets.",
  "minutesPerOccurrence:too_small": shortestStretch,
  "minutesPerOccurrence:too_big": () =>
    "A day only has 24 hours' worth of minutes in it.",
  "everyNDays:too_small": () => "Every day is as often as this comes round.",
  "everyNDays:too_big": () => "Once a year is as rare as this gets.",

  "estimatedMin:too_small": shortestStretch,
  "estimatedMin:too_big": () =>
    "Eight hours is as long as one sitting goes — longer than that wants to be more than one to-do.",
  "subtasks:too_big": (max) =>
    `${max} steps is as many as one to-do holds — the rest want a to-do of their own.`,
};

/**
 * The figure the check declared, or undefined where the code carries none.
 *
 * Undefined is what keeps a sentence from ever printing `NaN`: only a refusal
 * that came from a BOUND can reach the map, so an entry can be written for
 * `too_big`/`too_small` and nothing else. Anything wider needs the candidate
 * (an empty field and a wrong one are one code in zod), which is the other
 * entry point's job.
 */
function boundOf(issue: FormRefusal): number | undefined {
  const raw =
    issue.code === "too_big"
      ? issue.maximum
      : issue.code === "too_small"
        ? issue.minimum
        : undefined;
  if (raw === undefined || raw === null) return undefined;
  const limit = Number(raw);
  return Number.isFinite(limit) ? limit : undefined;
}

/**
 * The keys a path can match, most specific first.
 *
 * Array indices drop out — `subtasks.0.title` and `subtasks.7.title` are one
 * rule, and a key per index would be a key per row. The last named segment is
 * the general key, so a field keeps its sentence wherever it is nested: a
 * cadence's `recurrence.minutesPerPeriod` is the same rule as a flat one.
 */
export function formVoiceKeys(path: readonly PropertyKey[]): string[] {
  const named = path.filter((p) => typeof p !== "number").map((p) => String(p));
  const last = named[named.length - 1];
  if (last === undefined) return [];
  const dotted = named.join(".");
  return dotted === last ? [last] : [dotted, last];
}

/** What Pendi says about this refusal, or undefined where it has no words for
 *  it and zod's own should stand. */
export function formVoice(issue: FormRefusal): string | undefined {
  const limit = boundOf(issue);
  if (limit === undefined) return undefined;
  for (const key of formVoiceKeys(issue.path ?? [])) {
    const sentence = FORM_VOICE[`${key}:${issue.code}`];
    if (sentence) return sentence(limit);
  }
  return undefined;
}

/** {@link formVoice} as the map zod consults itself. Returning undefined is
 *  how a rule with no sentence keeps zod's. */
export const formVoiceErrorMap: z.core.$ZodErrorMap = (issue) =>
  formVoice(issue);

/**
 * Give every schema in this package the house voice, for this process.
 *
 * Called by the client shells at boot. Not called by the API, which wants the
 * operator and the bound in its logs, and not done at module scope, which would
 * take that choice away from it.
 */
export function installFormVoice(): void {
  z.config({ customError: formVoiceErrorMap });
}
