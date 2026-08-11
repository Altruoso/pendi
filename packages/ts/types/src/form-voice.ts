/**
 * The house voice for a bound in this package — one sentence per RULE, said
 * once, wherever the rule is enforced.
 *
 * Zod describes its own checks. "Too small: expected number to be >=1", "Too
 * big: expected string to have <=500 characters" — a type, an operator and a
 * bound. That is exactly right in an API log and exactly wrong in front of a
 * person, and it is what somebody who typed `-3` into "Every (days)" or pasted
 * a long bio actually read.
 *
 * Several surfaces hit this independently and each one declined to hand-write a
 * message onto every bound, correctly: a sentence written at the `.max()` is a
 * sentence per call site, and call sites drift. So the sentences live HERE,
 * beside the rules they belong to, keyed by the field the rule is on — delete
 * the rule and its sentence goes silent, because nothing will ever raise the
 * issue that reaches it.
 *
 * ── Why this package ────────────────────────────────────────────────────────
 *
 * `@pendi/app-core` depends on `@pendi/widgets`, so widgets can never import
 * from app-core, and both have forms answering in zod's words. A map both can
 * read has to sit under both, next to the schemas whose bounds it is voicing.
 *
 * ── Why it is INSTALLED rather than imported ────────────────────────────────
 *
 * {@link installFormVoice} is called by the client shells at boot and by nobody
 * else. The API parses these same schemas, and what it wants in its logs is
 * zod's precision — the operator and the bound — not a sentence written for a
 * form field. Putting the install in this module's scope would take that away
 * from the server for the sake of the client, so the client asks for it.
 *
 * ── What it can and cannot overwrite ────────────────────────────────────────
 *
 * A global error map is the LOWEST-priority source of a message in zod: an
 * explicit message on the check wins, then a schema-level `error`, then a
 * per-parse map, then this. So installing it can only ever replace zod's own
 * words. A field that already had a sentence keeps it — which is what makes the
 * install safe to do app-wide rather than form by form, and why a surface that
 * needs to say something more specific (the circle emoji box, whose ceiling
 * counts UTF-16 units against a box showing one glyph) simply says it and is
 * never second-guessed from here.
 *
 * ── Two ways in ────────────────────────────────────────────────────────────
 *
 * Both read this one map:
 *
 *  • {@link formVoiceErrorMap}, installed globally, for every form that parses
 *    a wire schema through `zod4Client` and renders `Form.FieldErrors`.
 *  • {@link formVoice}, called directly, for the surfaces that re-voice issues
 *    AFTER a `safeParse` (`form-copy.ts` in app-core). Those need the candidate
 *    to tell an empty field from a wrong one, and to remap a union's path onto
 *    the flat field that produced it — neither of which an error map can do.
 *
 * ── The one rule for writing a sentence here ────────────────────────────────
 *
 * State the bound as a fact about the WORLD, not about the input. "A day only
 * has 24 hours' worth of minutes in it", not "expected number to be <=1440".
 * And never restate a number: a sentence that needs the figure is handed it,
 * read off the issue and therefore off the schema, so a bound that moves takes
 * its sentence with it. Where the figure is unreadable to a person — 175,200
 * minutes — the sentence says the fact instead and a test pins the bound, so a
 * ceiling that moves fails loudly rather than leaving prose that quietly lies.
 */
import { z } from "zod";

/**
 * A refusal, as much of it as a sentence needs. Structural rather than zod's
 * own issue union so this file does not pin a version's type exports, and so
 * both entry points can hand it the same thing.
 */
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
 * form that has one.
 *
 * There is deliberately no `maxlength` on the inputs these bound. A hard stop is
 * not feedback: while typing, the character that never appears is an absence —
 * nothing on screen, nothing announced — and on a paste it is silent
 * truncation, the machine keeping the characters that fit and discarding the
 * rest without a word. Accepting the whole paste and saying it is a little long
 * leaves the words intact and lets the PERSON choose which of them matter.
 *
 * `thing` is the word the sentence uses for the field, so it names what is too
 * long rather than making the reader work out which box it came from.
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
  // ── Free text ─────────────────────────────────────────────────────────────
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

  // ── A cadence's three arms ────────────────────────────────────────────────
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

  // ── A to-do ───────────────────────────────────────────────────────────────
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
