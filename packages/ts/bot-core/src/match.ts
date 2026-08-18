// Finding the thing somebody meant when they typed part of its name.
//
// Chat has no autocomplete guarantee: `/track log water` has to find "Water"
// among a dozen trackers, and `/todo done milk` has to find "buy oat milk". So
// matching is deliberately generous — and deliberately honest about ties.
//
// **A tie is never broken by ranking.** When two things match equally well the
// answer is to ask, not to guess and act. These commands mutate: logging a
// tracker or completing a to-do is a write, and a confident wrong guess costs
// somebody a correction plus the trust that the next one will land. A one-tap
// disambiguation costs a second.

/** What a lookup found. `many` carries the candidates so the caller can offer
 *  them; `one` is the only branch that acts. */
export type MatchResult<T> =
  | { kind: "none" }
  | { kind: "one"; item: T }
  | { kind: "many"; items: T[] };

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Resolve a typed fragment against a list, best tier wins.
 *
 * The tiers are exact → prefix → substring, and only the FIRST non-empty one is
 * considered. That ordering is what makes an exact name reliable: a tracker
 * literally called "Water" resolves even when "Water (sparkling)" also exists,
 * because the exact tier has one member and the search stops there. Without the
 * tiering, every exact name with a longer sibling would be permanently
 * ambiguous.
 */
export function matchByName<T>(
  items: readonly T[],
  query: string,
  nameOf: (item: T) => string,
): MatchResult<T> {
  const q = norm(query);
  if (!q) return { kind: "none" };

  const tiers: T[][] = [[], [], []];
  for (const item of items) {
    const n = norm(nameOf(item));
    if (n === q) tiers[0].push(item);
    else if (n.startsWith(q)) tiers[1].push(item);
    else if (n.includes(q)) tiers[2].push(item);
  }

  for (const tier of tiers) {
    if (tier.length === 1) return { kind: "one", item: tier[0] };
    if (tier.length > 1) return { kind: "many", items: tier };
  }
  return { kind: "none" };
}
