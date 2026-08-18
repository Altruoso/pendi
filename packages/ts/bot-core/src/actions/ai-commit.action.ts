import { commitStored } from "../ai/bridge";
import type { ActionSpec } from "../spec";

/** Confirm one previewed change. Pendi's chat gates every mutation behind a
 *  per-card confirm, and this button is that gate on a chat platform — nothing
 *  the AI proposed is written until somebody presses it. */
export const aiCommitAction: ActionSpec<"ai.commit"> = {
  kind: "ai.commit",
  run: (ctx, action) => commitStored(ctx, action.nonce),
};
