// Cutting a long answer into messages Discord will accept.
//
// The rule is that a cut must never land mid-thought. A 2000-character limit is
// arbitrary from the reader's side, so the seam should fall where they were
// going to pause anyway: a paragraph break first, then a line, then the end of
// a sentence, then any whitespace. A hard cut at the limit is the last resort
// and only fires on text with no whitespace in it at all.
//
// Nothing but whitespace is ever dropped — that property is tested, because the
// failure it guards against (a chunker that silently eats the last word of
// every message) is exactly the kind that nobody notices for a month.

import { DISCORD_TEXT_LIMITS } from './discord-limits';

/** Discord's per-message content maximum. */
export const DISCORD_MESSAGE_LIMIT = DISCORD_TEXT_LIMITS.message;

/**
 * Room reserved for repairing a code fence that a cut fell inside.
 *
 * A fence closed on one side and reopened on the other costs eight characters
 * across the two chunks; reserving them up front is what keeps the repair from
 * pushing a chunk back over the limit.
 */
const FENCE_REPAIR_RESERVE = 8;
const FENCE = '```';

/**
 * Split `text` into chunks no longer than `limit`.
 *
 * Returns `[]` for text that is empty or all whitespace — there is no message
 * to send, and sending an empty one is an API error rather than a blank line.
 */
export function chunkText(
  text: string,
  limit: number = DISCORD_MESSAGE_LIMIT,
): string[] {
  if (limit <= 0) throw new RangeError('chunkText needs a positive limit');
  if (!text.trim()) return [];

  // Fenced code has to survive the cut, so leave room for the repair below.
  const hasFence = text.includes(FENCE);
  const budget = hasFence ? Math.max(1, limit - FENCE_REPAIR_RESERVE) : limit;

  const chunks: string[] = [];
  let rest = text;
  while (rest.length > budget) {
    const cut = boundaryWithin(rest, budget);
    const head = rest.slice(0, cut).trimEnd();
    if (head) chunks.push(head);
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) chunks.push(rest.trimEnd());

  return hasFence ? repairFences(chunks).repaired : chunks;
}

/**
 * Split `text` into a first piece of at most `headLimit`, then the rest as
 * pieces of at most `tailLimit`.
 *
 * The renderer's fold needs this and {@link chunkText} cannot serve it: an
 * embed's description holds 4096 characters and a message holds 2000, so the
 * first cut and every cut after it answer to different numbers.
 *
 * It has to be ONE function rather than `cutAtBoundary` followed by
 * `chunkText`, and the reason is the fence repair. `chunkText` repairs its own
 * chunks believing it started outside a fence; handed the remainder of a cut
 * that landed INSIDE one, it would reopen nothing, and a code block spanning
 * the description into the first follow-up would come out as a fence in the
 * embed and prose in the message after it. Repairing again over the join then
 * cascades, because the pieces it is correcting are already balanced. One
 * sequence, cut at two budgets, repaired once.
 */
export function chunkWithHead(
  text: string,
  headLimit: number,
  tailLimit: number = DISCORD_MESSAGE_LIMIT,
): { head: string; rest: string[] } {
  if (headLimit <= 0 || tailLimit <= 0) {
    throw new RangeError('chunkWithHead needs positive limits');
  }
  if (!text.trim()) return { head: '', rest: [] };

  const hasFence = text.includes(FENCE);
  const reserve = hasFence ? FENCE_REPAIR_RESERVE : 0;
  const headBudget = Math.max(1, headLimit - reserve);
  const tailBudget = Math.max(1, tailLimit - reserve);

  const pieces: string[] = [];
  let rest = text;
  let budget = headBudget;
  while (rest.length > budget) {
    const cut = cutAtBoundary(rest, budget);
    if (!cut) break;
    if (cut.head) pieces.push(cut.head);
    rest = rest.slice(cut.consumed).trimStart();
    // Every cut after the first is a message rather than a description.
    budget = tailBudget;
  }
  if (rest.trim()) pieces.push(rest.trimEnd());

  const repaired = hasFence ? repairFences(pieces).repaired : pieces;
  return { head: repaired[0] ?? '', rest: repaired.slice(1) };
}

/** One cut: what to send now, and how much of the input that used up. */
export interface Cut {
  /** The text to send, with the seam's whitespace trimmed off the end. */
  head: string;
  /** RAW characters consumed from the input, whitespace included. A caller
   *  tracking what it has already sent needs the untrimmed count, or its idea
   *  of "the part I have sent" drifts from the text by one space per cut. */
  consumed: number;
}

/**
 * Cut once at the best boundary, or `null` when the text already fits.
 *
 * The streaming relay needs this rather than {@link chunkText}: a growing
 * message is sealed one piece at a time as it outgrows the limit, and each seal
 * has to report exactly how much of the running text it took.
 */
export function cutAtBoundary(text: string, limit: number): Cut | null {
  if (limit <= 0) throw new RangeError('cutAtBoundary needs a positive limit');
  if (text.length <= limit) return null;
  const consumed = boundaryWithin(text, limit);
  return { head: text.slice(0, consumed).trimEnd(), consumed };
}

/**
 * The best place to cut the first `budget` characters of `text`.
 *
 * Always returns at least 1, so the caller's loop cannot spin: a `budget` of
 * one on text with no boundary still consumes a character per pass.
 */
function boundaryWithin(text: string, budget: number): number {
  // One past the budget, so a boundary sitting exactly at it still counts.
  const window = text.slice(0, budget + 1);

  const paragraph = window.lastIndexOf('\n\n');
  if (paragraph > 0) return paragraph + 2;

  const line = window.lastIndexOf('\n');
  if (line > 0) return line + 1;

  const sentence = lastSentenceEnd(window);
  if (sentence > 0) return sentence;

  const space = window.lastIndexOf(' ');
  if (space > 0) return space + 1;

  return budget;
}

/** The index just past the last sentence terminator followed by a space. */
function lastSentenceEnd(window: string): number {
  // A terminator, an optional closing quote or bracket, then whitespace. The
  // closer matters more than it looks: `he said "stop." Then` should cut after
  // the quote, not between the period and it.
  const pattern = /[.!?]["')\]]?\s/g;
  let end = 0;
  for (const match of window.matchAll(pattern)) {
    end = match.index + match[0].length;
  }
  return end;
}

/**
 * Close a fence a cut fell inside, and reopen it on the next chunk.
 *
 * Without this, splitting a code block leaves the first chunk rendering as an
 * unterminated fence and the second as plain prose — the same answer, shown two
 * different ways, for no reason the reader can see.
 *
 * `startOpen` and the returned `open` are what make this usable by the
 * streaming relay, where the chunks arrive over several frames rather than all
 * at once: the relay remembers whether the text it has already sealed ended
 * inside a fence, and hands that back in on the next frame. Without carrying
 * that state, every frame would start over believing it was outside a fence,
 * and a code block spanning a rollover would lose its opening line.
 *
 * The repair costs at most four characters at each end of a chunk, which is why
 * {@link chunkText} reserves {@link FENCE_REPAIR_RESERVE} before cutting.
 */
export function repairFences(
  chunks: readonly string[],
  startOpen = false,
): { repaired: string[]; open: boolean } {
  const repaired: string[] = [];
  let open = startOpen;
  for (const chunk of chunks) {
    const body = open ? `${FENCE}\n${chunk}` : chunk;
    const fences = body.split(FENCE).length - 1;
    open = fences % 2 === 1;
    repaired.push(open ? `${body}\n${FENCE}` : body);
  }
  return { repaired, open };
}
