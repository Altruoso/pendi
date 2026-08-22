// Where a nudge's button sends somebody.
//
// **This is the THIRD hand-written mirror of one contract**, beside
// `deepLinkForPush` (`@pendi/app-core`) and `deepLinkPath` (the web service
// worker's plain-JS twin), and the three can disagree with no typecheck to
// catch it. The bot can import neither — one is a Svelte package, the other a
// static file served to browsers.
//
// **It is kept honest by being SMALLER than they are rather than equal**: it
// claims a route only where the chat wire actually carries what that route
// needs, and lands on the listing surface everywhere else. So this can drift
// over a renamed path and never over pointing at the wrong person's data.
//
// `ChatNudgeData` keeps `kind`, `entityId`, `date` and `collapseTag`, dropping
// every id that is a Pendi user id or joins two nudges back to one. What
// survives, and what genuinely cannot be addressed:
//
//   planBlock  — `entityId` is the block's `uid`, taken as `?focus=`. Real.
//   comparison — a TRACKER comparison's id, taken by `/social/compare/:id`.
//   mediaComparison — the watching-together twin, on `/social/watch/:id`. A
//                SEPARATE kind because `comparison`'s id addresses the tracker
//                table. **NOTHING PUBLISHES IT YET** —
//                `media-comparisons.service.ts` still sends these as
//                `comparison` with the id withheld — so the guard below is
//                what makes such an invitation a working button rather than
//                `/social/watch/undefined`, and it outlives the switch because
//                those id-less payloads are in inboxes now.
//   reminder   — `entityId` IS carried, but no route consumes it, so the
//                honest destination is the list and the id is not smuggled
//                into a URL that would ignore it.
//   planTogether — `entityId` is a hangout id OR a meetup id, and the only
//                field that told them apart was `circleId`, which the
//                narrowing drops by design. Guessing is a link wrong half the
//                time.
//   rhythmNudge — no per-rhythm route exists anywhere, so Life › You IS the
//                target rather than a fallback from one.

/** Paths, relative to the web origin. Mirrors of the app's own routing — see
 *  the header for what keeps this narrower than the two it mirrors. */
const SOCIAL = '/social';
const TODOS = '/todos';
const PROJECTS = '/projects';
/** Life › You — the Playlist and Continue rails, and the rhythm list. */
const LIFE_YOU = '/life?tab=you';
/** The day surface, which is the app's root. */
const DAY = '/';

/** The day surface opened ON a block. Degrades a step at a time exactly as the
 *  app's own helper does — no uid means just that day, no date means today — so
 *  a nudge missing one field still lands somewhere true. */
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
