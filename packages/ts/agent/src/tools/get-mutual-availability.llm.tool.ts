import { z } from "zod";
import type { LlmTool } from "./types";

const Input = z.object({
  friendId: z.string().min(1).optional(),
  friendName: z.string().min(1).max(80).optional(),
  // Capped at 7 because that is what both server doors actually search
  // (`SocialService.availability` defaults and clamps to a week). Accepting 30
  // here bought nothing and cost the truth: the windows came back covering
  // seven days while the summary announced a month.
  days: z.number().int().min(1).max(7).default(7),
});

/**
 * Did the other person decline to share, as opposed to something breaking?
 *
 * Only a refusal may be reported as a fact about them. A database outage or a
 * dropped connection is OUR failure, and answering it with "they aren't sharing
 * their free time" invents a statement about a third party the user may well
 * repeat to them. Everything that is not a 403 propagates to the loop's error
 * handler, which says something true about us instead.
 */
function isNotSharing(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const bag = e as {
    status?: unknown;
    statusCode?: unknown;
    response?: unknown;
  };
  const inner = bag.response as { statusCode?: unknown } | null | undefined;
  return (
    bag.status === 403 ||
    bag.statusCode === 403 ||
    (!!inner && typeof inner === "object" && inner.statusCode === 403)
  );
}

/**
 * When two people are both free.
 *
 * **Read-only, and deliberately carries no `confirm` property** — which is not a
 * style choice: `COMMITTABLE_TOOLS` is derived from the declarations by looking
 * for exactly that key, so a `confirm` here would enrol a pure read in the
 * commit endpoint's allow-list. Reads stay out of it.
 *
 * Free/busy only: this answers WHEN, never WHAT. The windows carry no block
 * titles, because "when are you free" must not quietly become "what are you
 * doing" — the same line the availability API itself holds.
 */
export const getMutualAvailabilityTool: LlmTool = {
  declaration: {
    name: "get_mutual_availability",
    description:
      "Find when the user and one of their friends are BOTH free, over the next few days — for 'when could Sam and I get coffee?'. Name the friend with `friendName` (matched against their friends) or `friendId`. Returns free windows only, never what either person is doing. Answers nothing for someone who isn't an accepted friend, or who isn't sharing their free time — say that plainly rather than guessing at times.",
    input_schema: {
      type: "object",
      properties: {
        friendId: { type: "string" },
        friendName: {
          type: "string",
          description: "The friend's name, as the user said it.",
        },
        days: {
          type: "integer",
          minimum: 1,
          maximum: 7,
          description: "How many days ahead to look, up to a week. Default 7.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const social = ctx.social;
    if (!social) {
      return {
        result: { ok: false, reason: "needs-server" },
        summary:
          "Other people's free time lives on their Pendi server, and this device is running standalone — so there's nothing to compare against here.",
      };
    }
    const friends = await social.listFriends(ctx.userId);
    let target = req.friendId
      ? friends.find((f) => f.id === req.friendId)
      : undefined;
    if (!target && req.friendName) {
      const q = req.friendName.trim().toLowerCase();
      const exact = friends.filter((f) => f.name.toLowerCase() === q);
      const matches = exact.length
        ? exact
        : friends.filter((f) => f.name.toLowerCase().includes(q));
      if (matches.length > 1) {
        return {
          result: {
            ok: false,
            reason: "ambiguous",
            candidates: matches.map((f) => ({ id: f.id, name: f.name })),
          },
          summary: `More than one friend matches "${req.friendName}": ${matches
            .map((f) => f.name)
            .join(", ")} — ask which one they meant.`,
        };
      }
      target = matches[0];
    }
    if (!target) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: req.friendName
          ? `No friend called "${req.friendName}"`
          : "No friend named — pass a friendName or a friendId",
      };
    }
    // A refusal is a real answer, not a failure: not sharing free/busy is a
    // choice the other person made, and the honest report is that there is
    // nothing to show — never an invented window. Anything else is ours to own,
    // so it goes up rather than being dressed as their decision.
    let windows: Awaited<ReturnType<typeof social.mutualAvailability>>;
    try {
      windows = await social.mutualAvailability(
        ctx.userId,
        target.id,
        req.days,
      );
    } catch (e) {
      if (!isNotSharing(e)) throw e;
      return {
        result: { ok: false, reason: "not-shared", friend: target.name },
        summary: `${target.name} isn't sharing their free time right now, so there's nothing to compare.`,
      };
    }
    // Phrased from the window actually searched, so the sentence cannot promise
    // a reach the query never had.
    const span = req.days === 1 ? "the next day" : `the next ${req.days} days`;
    return {
      result: { ok: true, friend: target.name, days: req.days, windows },
      summary: windows.length
        ? `${windows.length} window${windows.length === 1 ? "" : "s"} where ${target.name} and they are both free, over ${span}`
        : `No shared free time with ${target.name} over ${span}`,
    };
  },
};
