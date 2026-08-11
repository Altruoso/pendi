// Button labels that name what they act on.
//
// A row of buttons that all say the same verb and nothing else is a row of
// buttons nobody can use: four reading "+1 ep" say nothing about which of four
// shows they move, and five reading "+1" under a card naming five trackers are
// five coin flips. Every list in this package that draws a button per row
// composes its label here, so they cannot drift into three people's idea of
// what a labelled button looks like.
//
// The budgeting is the whole reason this is not a template string at each call
// site. `degrade` clamps an over-long label, but it clamps the TAIL — and the
// tail is precisely the wrong end to cut, because things in a list differ at
// the end: "Season 1" against "Season 2", "Buy oat milk" against "Buy oat
// biscuits". Cutting there is how two labelled buttons come to read
// identically, which is the defect the label was added to fix.

import { copy } from "../copy";

/**
 * The fewest characters of subject worth showing.
 *
 * Below this there is nothing left to name with, so the label falls back to the
 * bare verb. Nothing is lost that a person needs: the select beside it carries
 * full names, and every button keeps its typed `textFallback`.
 */
const MIN_SUBJECT_CHARS = 6;

/**
 * "+1 ep · Frieren" — a verb, and the thing it acts on, inside the platform's
 * label budget.
 *
 * The overhead is MEASURED off the composer in copy.ts rather than counted by
 * hand, so changing the separator there cannot silently start producing labels
 * one character over budget.
 */
export function subjectLabel(
  verb: string,
  subject: string,
  maxLabel: number,
): string {
  const room = maxLabel - copy.general.withSubject(verb, "").length;
  if (room < MIN_SUBJECT_CHARS) return verb;
  return copy.general.withSubject(verb, elideMiddle(subject, room));
}

/** Half of an astral character — an emoji, most non-Latin scripts beyond the
 *  BMP — renders as U+FFFD. */
function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Shorten from the middle, keeping both ends. One character of the budget goes
 * to the ellipsis.
 *
 * Both cuts are then nudged off any surrogate pair they landed inside. A title
 * of emoji cut at an odd offset yields a lone surrogate, which is not a
 * shortened label but a broken one — and this function introduced two new
 * places to land in the middle of a character, on labels that used to be
 * constants.
 */
export function elideMiddle(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 1) return "…";
  const keep = max - 1;
  let head = Math.ceil(keep / 2);
  let tail = keep - head;
  // A head ending on a high surrogate has cut a pair in half; so has a tail
  // starting on a low one. Dropping one more unit leaves the label a character
  // shorter, which is the harmless direction.
  if (head > 0 && isHighSurrogate(s.charCodeAt(head - 1))) head--;
  if (tail > 0 && isLowSurrogate(s.charCodeAt(s.length - tail))) tail--;
  return tail > 0
    ? `${s.slice(0, head)}…${s.slice(s.length - tail)}`
    : `${s.slice(0, head)}…`;
}
