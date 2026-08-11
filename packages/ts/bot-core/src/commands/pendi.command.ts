// `/pendi` — a conversational turn, the same agent the app talks to.
//
// The thinnest command in the package, and that is the point: everything
// interesting is in `ai/bridge.ts`, and everything this command could do
// instead is already a command of its own. `/pendi` is the accelerator on top,
// never the only way in (AI.md, "AI is a feature, never a gate") — which is why
// it is one of nine rather than the entry point to all nine.

import { z } from "zod";
import { runAiTurn } from "../ai/bridge";
import { arg } from "../args";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";

const args = z.object({
  query: arg.string({
    desc: "What you want to say to Pendi",
    min: 1,
    max: 2000,
  }),
});

export const pendiCommand: CommandSpec = defineCommand({
  name: "pendi",
  description: "Talk to Pendi",
  args,
  async handler(ctx, a): Promise<Reply> {
    // `runAiTurn` drives `ctx.reply` itself (update… update… finish) because a
    // turn is a message that changes, not a message that arrives. It returns
    // the final frame so the pipeline has something to hand back — but the
    // pipeline knows not to send it twice; see `handleCommand`.
    return runAiTurn(ctx, a.query);
  },
});
