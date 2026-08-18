// Where a nudge's button sends somebody.
//
// **This is the THIRD hand-written mirror of one contract, and that is a cost
// worth naming rather than hiding.** `deepLinkForPush` (`@pendi/app-core`) and
// `deepLinkPath` (the web service worker's plain-JS twin) already say where each
// notification kind opens, and they can disagree with no typecheck to catch it —
// their own comments say so. This file is a third voice in that conversation. It
// exists because the bot cannot import either (one is a Svelte package, the
// other is a static file served to browsers) and because a nudge whose button
// leads nowhere is worse than a nudge with no button.
//
// It is kept honest by being SMALLER than they are instead of equal to them. It
// only claims a route where the chat wire actually carries what that route
// needs; everywhere else it lands on the surface that lists the thing, which is
// the same fallback the other two take when a router "cannot place it". So the
// ways this can drift are limited to a path being renamed — never to it pointing
// at the wrong person's data.
//
// ── What can be addressed, and what genuinely cannot ───────────────────────
// `ChatNudgeData` keeps `kind`, `entityId`, `date` and `collapseTag`, and drops
// every id that is a Pendi user id or joins two nudges back to one. Five kinds
// survive that carrying something a route could take, and THREE of them have a
// route on the web that actually consumes it:
//
//   planBlock  — `entityId` is the block's `uid` and the day surface takes it as
//                `?focus=`. A real deep link.
//   comparison — a TRACKER comparison sends `entityId` and `/social/compare/:id`
//                takes it: a real deep link.
//   mediaComparison — the watching-together twin, on `/social/watch/:id`. It is
//                a SEPARATE kind because `comparison`'s id addresses the tracker
//                table, so one kind for both would open the wrong record. NOTHING
//                PUBLISHES IT YET: `media-comparisons.service.ts` still sends
//                these invitations as `comparison` with the id deliberately
//                withheld, so they still land on `/social`. The kind and route
//                exist so that publisher can be switched over. The guard below
//                outlives the switch either way — those id-less payloads are in
//                inboxes and on devices now — and it is not defensive tidiness:
//                it is the reason a watching-together invitation reaches Discord
//                as a working button rather than `/social/watch/undefined`.
//   reminder   — `entityId` IS carried, but no route consumes it: both existing
//                routers send `reminder` to `/todos` and never look at the id.
//                So the honest destination is the list, and the id is not smuggled
//                into a URL that would ignore it.
//   planTogether — `entityId` is a hangout id OR a meetup id, and the ONLY field
//                that told them apart was `circleId`, which the narrowing drops
//                by design. A hangout opens its circle, a meetup has no page at
//                all, and we cannot tell which we hold — so this lands on
//                `/social`. Guessing would be a link that is wrong half the time.
//
// `rhythmNudge` is a sixth kind whose publishers may send an `entityId`, and it
// is listed apart because nothing is lost by ignoring it: no per-rhythm route
// exists on web or native, so Life › You — where rhythms are listed and edited —
// IS the target rather than a fallback from one.

/** Paths, relative to the web origin. Mirrors of the app's own routing — see
 *  the header for what keeps this narrower than the two it mirrors. */
const SOCIAL = '/social';
const TODOS = '/todos';
const PROJECTS = '/projects';
/** Life › You — the Playlist and Continue rails, and the rhythm list. */
const LIFE_YOU = '/life?tab=you';
/** The day surface, which is the app's root. */
const DAY = '/';

/**
 * The day surface opened ON a block: `/?d=<date>&w=your-day&focus=<uid>`.
 *
 * Degrades a step at a time exactly as the app's own helper does — no uid means
 * just that day, no date means today — so a nudge missing one field still lands
 * somewhere true instead of nowhere.
 */
function planBlockPath(entityId?: string, date?: string): string {
  const parts: string[] = [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) parts.push(`d=${date}`);
  parts.push('w=your-day');
  if (entityId) parts.push(`focus=${encodeURIComponent(entityId)}`);
  return `/?${parts.join('&')}`;
}

/**
 * Where this nudge's door leads, as a path.
 *
 * `kind` is an OPEN set — the API's own type says a receiver must treat it that
 * way, because a kind added after this bot shipped would otherwise be a crash
 * instead of a message. So the default branch is not a formality: an unknown
 * kind still gets a working door to the app, and the notice's own words (which
 * the API already wrote) carry the meaning.
 */
export function nudgePath(
  kind: string,
  entityId?: string,
  date?: string,
): string {
  switch (kind) {
    case 'planBlock':
      return planBlockPath(entityId, date);
    case 'comparison':
      // Without an id there is no page to open, so fall back to the surface
      // that lists them — the same degradation the app's own router makes.
      return entityId
        ? `${SOCIAL}/compare/${encodeURIComponent(entityId)}`
        : SOCIAL;
    case 'mediaComparison':
      // A different table, so a different route: `/social/compare` would resolve
      // this id against tracker comparisons. Same guard as above, and it stays
      // whatever any one publisher currently sends — the set of publishers grows
      // without this file being told.
      return entityId
        ? `${SOCIAL}/watch/${encodeURIComponent(entityId)}`
        : SOCIAL;
    case 'reminder':
      return TODOS;
    case 'project':
      // The projects page selects by `?p=` — but `projectId` is one of the
      // dropped join keys, so the list is all this channel can honestly offer.
      return PROJECTS;
    case 'mediaRelease':
      return LIFE_YOU;
    case 'rhythmNudge':
      // Life › You lists and edits rhythms. No id is read: there is no page for
      // a single rhythm to open, on any client.
      return LIFE_YOU;
    case 'dayBrief':
      return DAY;
    case 'message':
    case 'friendRequest':
    case 'friendAccepted':
    case 'circleInvite':
    case 'story':
    case 'planTogether':
      return SOCIAL;
    default:
      return DAY;
  }
}

/** The full URL for this nudge's door. `origin` is the deployment's web origin
 *  (`PUBLIC_URL`), already stripped of any trailing slash. */
export function nudgeUrl(
  origin: string,
  kind: string,
  entityId?: string,
  date?: string,
): string {
  return `${origin}${nudgePath(kind, entityId, date)}`;
}
