import { turnPage } from "../commands/paging";
import type { ActionSpec } from "../spec";

/**
 * A page control — "previous" and "next" both arrive here.
 *
 * Carries the drawing command's own cursor and the page being ASKED FOR, and
 * nothing else. No snapshot of the list rides along, so a page turned days
 * later shows what is there now; and no per-list routing lives in the registry,
 * because the cursor already says which list it came from (see
 * commands/paging.ts).
 */
export const pageTurnAction: ActionSpec<"page.turn"> = {
  kind: "page.turn",
  run: (ctx, action) => turnPage(ctx, action.cursor, action.page),
};
