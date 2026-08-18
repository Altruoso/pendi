// Turning a page, from whichever list drew it.
//
// A `page.turn` action carries a cursor the CORE never parses (see
// actions/types.ts): the command that drew the page is the only thing that
// knows what it says. This file is the one place that knowledge is looked up —
// a cursor's leading segment names the list, and the rest belongs to that list
// alone.
//
//     pl:watching:*      → `/playlist list status:watching`, some page of it
//     pl:completed:anime → `/playlist list status:completed kind:anime`, ditto
//     pl:*:*             → every bucket, every kind
//     pl:anime           → the one-segment form buttons were drawn with before
//                          the list grew a status filter; still every bucket
//     cp:tc:9f3k2q…      → `/compare open …`, one shared metric
//     cp:mc:2p8x4b…      → `/compare open …`, one title followed together
//     rl:7:14            → `/releases back:7 ahead:14`, some page of it
//     pj:8x2k9q…         → `/project open …`, one step a page
//     hg:4m7p1z…         → `/hangout list …`, one plan a page
//
// The last two carry a record id. Those ids are BARE keys — every repository
// read projects `meta::id(id) AS id`, so a client never sees `project:<key>` —
// which means neither cursor contains a second colon today. Both parsers still
// take their tail WHOLE rather than splitting it again, and the "first colon
// only" rule below is what makes that safe to rely on: it is the property that
// keeps them correct if an id ever does carry one, not a workaround for a shape
// they currently have.
//
// Two properties worth keeping as more lists arrive:
//
// **A cursor is validated, never trusted.** It arrives from a platform, having
// been round-tripped through a button id somebody could in principle type by
// hand. Each list resolves its own segment and answers `null` for anything it
// cannot read, which lands in the same warm line as a button from an older
// build — because that is what it is.
//
// **Turning a page RE-RENDERS; it never remembers.** There is no stored page
// state, so a page turned three days later shows the list as it is now, not as
// it was when the button was drawn. That is the same rule every button in this
// package follows.

import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import type { Reply } from "../replies";
import {
  COMPARE_CURSOR,
  parseCompareCursor,
  renderById,
} from "./compare.command";
import {
  HANGOUT_LIST_CURSOR,
  parseHangoutCursor,
  renderHangoutPage,
} from "./hangout.command";
import {
  PLAYLIST_LIST_CURSOR,
  parsePlaylistCursor,
  renderPlaylistPage,
} from "./playlist.command";
import {
  PROJECT_STEPS_CURSOR,
  parseProjectCursor,
  renderProjectPage,
} from "./project.command";
import {
  RELEASES_CURSOR,
  parseReleasesCursor,
  renderReleasesPage,
} from "./releases.command";

/**
 * One pageable list: given the rest of its own cursor and a page number, render
 * it. `null` means the cursor's tail is not something this list can read.
 */
type PageRenderer = (
  ctx: BotCtx,
  rest: string,
  page: number,
) => Promise<Reply> | null;

/**
 * Every list that can be paged, by the segment that names it.
 *
 * A Map rather than an object literal, and that is not a style preference: the
 * key comes off the wire, and `{}["constructor"]` is a function. Looked up in a
 * plain object, a cursor reading `constructor:anything` would find
 * `Object`, call it, and hand back a truthy non-Reply as though a list had
 * rendered it. A Map has no inherited keys to find.
 */
const PAGED_LISTS = new Map<string, PageRenderer>([
  [
    PLAYLIST_LIST_CURSOR,
    (ctx, rest, page) => {
      const filter = parsePlaylistCursor(rest);
      return filter ? renderPlaylistPage(ctx, filter, page) : null;
    },
  ],
  [
    RELEASES_CURSOR,
    (ctx, rest, page) => {
      const win = parseReleasesCursor(rest);
      return win ? renderReleasesPage(ctx, win, page) : null;
    },
  ],
  [
    // `pj:project:01hq…` — the tail is a record id with a colon in it, which is
    // exactly why `turnPage` below splits on the FIRST colon only and hands the
    // rest over whole.
    PROJECT_STEPS_CURSOR,
    (ctx, rest, page) => {
      const projectId = parseProjectCursor(rest);
      return projectId ? renderProjectPage(ctx, projectId, page) : null;
    },
  ],
  [
    // Two id spaces behind one command, so the cursor names WHICH — a bare id
    // could be looked up against the wrong table, and `meta::id` collisions
    // between two tables are free.
    COMPARE_CURSOR,
    (ctx, rest, _page) => {
      const found = parseCompareCursor(rest);
      // A comparison is one page: `page` is accepted and ignored, the way any
      // single-page list would. Nothing here is sliced, so there is no slice for
      // a number to select.
      return found ? renderById(ctx, found.kind, found.id) : null;
    },
  ],
  [
    HANGOUT_LIST_CURSOR,
    (ctx, rest, page) => {
      const circleId = parseHangoutCursor(rest);
      return circleId ? renderHangoutPage(ctx, circleId, page) : null;
    },
  ],
]);

/**
 * Render the page a `page.turn` asked for.
 *
 * `page` is already known to be a positive integer — `decodeAction` refuses
 * anything else — and each list clamps it against its own current length, so a
 * button pointing past the end of a list that has since shrunk lands on the
 * last page rather than on nothing.
 */
export async function turnPage(
  ctx: BotCtx,
  cursor: string,
  page: number,
): Promise<Reply> {
  // Split on the FIRST colon only: everything after it belongs to the list, and
  // a list whose own grammar uses colons should not have it taken apart here.
  const sep = cursor.indexOf(":");
  const id = sep === -1 ? cursor : cursor.slice(0, sep);
  const rest = sep === -1 ? "" : cursor.slice(sep + 1);

  const rendered = PAGED_LISTS.get(id)?.(ctx, rest, page);
  if (rendered) return rendered;
  // A cursor for a list this build doesn't have is a button from an older
  // Pendi, exactly as an undecodable id is.
  return { text: copy.general.staleButton() };
}
