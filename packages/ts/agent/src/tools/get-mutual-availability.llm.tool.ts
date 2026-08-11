import { z } from "zod";
import type { LlmTool } from "./types";

const Input = z.object({
  friendId: z.string().min(1).optional(),
  friendName: z.string().min(1).max(80).optional(),
  days: z.number().int().min(1).max(30).default(7),
});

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
          maximum: 30,
          description: "How many days ahead to look. Default 7.",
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
    // A refusal here is a real answer, not a failure: not sharing free/busy is
    // a choice the other person made, and the honest report is that there is
    // nothing to show — never an invented window.
    let windows: Awaited<ReturnType<typeof social.mutualAvailability>>;
    try {
      windows = await social.mutualAvailability(
        ctx.userId,
        target.id,
        req.days,
      );
    } catch {
      return {
        result: { ok: false, reason: "not-shared", friend: target.name },
        summary: `${target.name} isn't sharing their free time right now, so there's nothing to compare.`,
      };
    }
    return {
      result: { ok: true, friend: target.name, windows },
      summary: windows.length
        ? `${windows.length} window${windows.length === 1 ? "" : "s"} where ${target.name} and they are both free`
        : `No shared free time with ${target.name} in the next ${req.days} days`,
    };
  },
};
