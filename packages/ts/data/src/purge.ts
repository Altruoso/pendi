/**
 * The canonical "erase all of one user's app data" statement list, shared by
 * the product API's `PurgeService` (Better Auth account deletion) and the
 * admin API's user purge — one list, so the two paths can never drift.
 *
 * Every statement binds `$uid` (the Better Auth user id). Semantics preserved
 * from the product purge: messages the user sent into circles they do NOT own
 * are kept (group history stays readable — callers tombstone the account via
 * `deleted_user` when survivors remain), while their DMs and the whole threads
 * of circles they own are deleted.
 *
 * NOT covered here (caller-owned): S3 objects (avatars/stories/circle photos),
 * Better Auth rows (user/session/account), billing money-safety
 * (`BillingDeletionService.onBeforeDelete` must run BEFORE these statements),
 * and the deletion-surviving billing tables (`trial_ledger`,
 * `billing_cancel_tombstone`, `billing_timeline`) which must NEVER be purged
 * (money-safety: the timeline is the durable record of what was charged/refunded).
 */

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

export const STATEMENTS: readonly string[] = [
  `DELETE type::record('profile', $uid);`,
  `DELETE type::record('avatar', $uid);`,
  `DELETE schedule WHERE ${USER_WHERE};`,
  `DELETE override WHERE ${USER_WHERE};`,
  `DELETE tracked_media WHERE ${USER_WHERE};`,
  `DELETE release_notice WHERE ${USER_WHERE};`,
  `DELETE plan_block_notice WHERE ${USER_WHERE};`,
  `DELETE plan_notice_run WHERE ${USER_WHERE};`,
  `DELETE todo WHERE ${USER_WHERE};`,
  `DELETE reminder WHERE ${USER_WHERE};`,
  `DELETE focus_session WHERE ${USER_WHERE};`,
  `DELETE exam_plan WHERE ${USER_WHERE};`,
  `DELETE pursuit WHERE ${USER_WHERE};`,
  `DELETE project_member WHERE user = $uid
     OR project IN (SELECT VALUE meta::id(id) FROM project WHERE ${USER_WHERE});`,
  `UPDATE project_step SET assignee = NONE WHERE assignee = $uid;`,
  `DELETE project_step WHERE ${USER_WHERE};`,
  `DELETE project_cadence WHERE ${USER_WHERE};`,
  `DELETE project WHERE ${USER_WHERE};`,
  `DELETE time_slice WHERE ${USER_WHERE};`,
  `DELETE progress_event WHERE ${USER_WHERE};`,
  `DELETE rhythm WHERE ${USER_WHERE};`,
  `DELETE journal WHERE ${USER_WHERE};`,
  `DELETE cycle_log WHERE ${USER_WHERE};`,
  `DELETE tracker WHERE ${USER_WHERE};`,
  `DELETE tracker_group WHERE ${USER_WHERE};`,
  `DELETE activity_counter WHERE ${USER_WHERE};`,
  `DELETE user_block WHERE blocker = $uid OR blocked = $uid;`,
  `DELETE content_report WHERE reporter = $uid;`,
  `DELETE story_view WHERE viewer = $uid
     OR story IN (SELECT VALUE meta::id(id) FROM story WHERE user = $uid);`,
  `DELETE story WHERE user = $uid;`,
  `DELETE device_token WHERE user = $uid;`,
  `DELETE notification WHERE user = $uid;`,
  `DELETE type::record('notification_prefs', $uid);`,
  `DELETE type::record('notification_quiet_hours', $uid);`,
  `DELETE type::record('appearance_prefs', $uid);`,
  // Purged BY the owner column, not through whatever the picture was of: a row
  // reachable only through a parent leaks every orphan, permanently — and a
  // card image outliving its account is a picture of a deleted person still
  // answering on a public URL.
  `DELETE card_image WHERE ${USER_WHERE};`,
  `DELETE chat_message WHERE ${USER_WHERE};`,
  `DELETE type::record('health_snapshot', $uid);`,
  `DELETE type::record('dashboard', $uid);`,
  `DELETE day_copy WHERE string::starts_with(meta::id(id), $uid + '_');`,
  `DELETE library_item WHERE ${USER_WHERE};`,
  `DELETE message_reaction WHERE ${USER_WHERE};`,
  `DELETE message WHERE sender = $uid AND scope = 'dm';`,
  `DELETE conversation_read WHERE user = $uid;`,
  `DELETE message WHERE conversation IN
     (SELECT VALUE string::concat('circle:', meta::id(id)) FROM circle WHERE owner = $uid);`,
  `DELETE feed_sub WHERE ${USER_WHERE};`,
  `DELETE reader_folder WHERE ${USER_WHERE};`,
  `DELETE item_read WHERE ${USER_WHERE};`,
  `DELETE availability_window WHERE ${USER_WHERE};`,
  `DELETE availability_grant WHERE ${USER_WHERE};`,
  `DELETE availability_mark WHERE ${USER_WHERE};`,
  `LET $delHangoutUids = (SELECT VALUE string::concat('hangout-', string::slice(meta::id(id), 0, 12))
     FROM hangout WHERE organizer = $uid
       OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid));`,
  `DELETE override WHERE uid IN $delHangoutUids;`,
  `UPDATE hangout SET rsvps = rsvps[WHERE user != $uid] WHERE $uid IN rsvps.user;`,
  `DELETE hangout WHERE organizer = $uid
     OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);`,
  `DELETE invite WHERE inviter = $uid OR invitedUserId = $uid
     OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);`,
  // Tracker comparisons — the shared metric and one row per participant.
  //
  // Three statements rather than two, and they sit HERE rather than beside the
  // tracker deletes above, because the collection reads `circle`: a comparison
  // scoped to a circle this user owns has to be gathered while that circle row
  // still exists, and the circle is deleted two statements below. Move this
  // block after those and the subquery silently returns nothing.
  //
  // What goes: every comparison the user OWNS (nobody else can rename or
  // delete it, so it would be unreachable), every comparison scoped to a
  // circle they own (the circle is going, exactly as its hangouts and invites
  // do), and their own membership row in anyone else's comparison. What stays:
  // other people's comparisons, minus this user's row and series.
  //
  // `scope = 'circle'` is what makes `audienceId` mean a circle id. It is not
  // redundant: the column is keyed by the scope enum, so the day a second
  // audience stores ITS id there, this predicate still selects only circles
  // instead of quietly matching on a collision.
  `LET $delComparisonIds = (SELECT VALUE meta::id(id) FROM tracker_comparison
     WHERE owner = $uid
       OR (scope = 'circle'
           AND audienceId IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid)));`,
  `DELETE tracker_comparison_member WHERE user = $uid
     OR comparison IN $delComparisonIds;`,
  `DELETE tracker_comparison WHERE meta::id(id) IN $delComparisonIds;`,
  // Watching a title together — the same three statements over the media
  // comparison, and HERE for the same reason: the collection reads `circle`,
  // and the circle rows are deleted two statements below. Move this block after
  // them and the subquery silently returns nothing, stranding every
  // circle-scoped comparison of a departing owner.
  //
  // A separate `LET` from the tracker block's rather than one shared list,
  // because the two id spaces are different tables: a `meta::id` collision
  // between a `tracker_comparison` and a `media_comparison` is unlikely rather
  // than impossible, and reusing one variable would make it a cross-table
  // delete. Same shape, separate scope.
  //
  // What goes and what stays is the tracker block's answer exactly: every
  // comparison the user OWNS, every comparison scoped to a circle they own, and
  // their own membership row in anyone else's — leaving other people's
  // comparisons standing, minus this user's row and progress. The
  // `scope = 'circle'` guard is what makes `audienceId` mean a circle id, and is
  // not redundant: the column is keyed by the scope enum, so the day a second
  // audience stores ITS id there this predicate still selects only circles.
  //
  // `tracked_media` is purged separately above, which is deliberate and not a
  // gap: a member row points AT a media row, so dropping the membership is what
  // ends the sharing, and the library going with it is the same delete either
  // way.
  `LET $delMediaComparisonIds = (SELECT VALUE meta::id(id) FROM media_comparison
     WHERE owner = $uid
       OR (scope = 'circle'
           AND audienceId IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid)));`,
  `DELETE media_comparison_member WHERE user = $uid
     OR comparison IN $delMediaComparisonIds;`,
  `DELETE media_comparison WHERE meta::id(id) IN $delMediaComparisonIds;`,
  `DELETE circle_member WHERE user = $uid
     OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);`,
  `DELETE circle WHERE owner = $uid;`,
  `DELETE friendship WHERE requester = $uid OR addressee = $uid;`,
  `DELETE meetup WHERE proposer = $uid OR invitee = $uid;`,
  `DELETE type::record('subscription', $uid);`,
  `DELETE ai_usage WHERE ${USER_WHERE};`,
  // Calendar interop: drop the imported events first, then the sources they
  // point at, then the outbound feed token (deleting the token is what revokes
  // any calendar still subscribed to the departing user's plan).
  `DELETE external_event WHERE ${USER_WHERE};`,
  `DELETE calendar_source WHERE ${USER_WHERE};`,
  // Takes the public busy token and its uid salt with it — the whole row goes,
  // so no new column here needs its own statement.
  `DELETE type::record('calendar_feed', $uid);`,
  // Standing answers to plan clashes. Purged BY USER and not through any parent
  // row: these outlive the day they were made on, so reaching them through a
  // plan or an override would strand every one of them permanently.
  `DELETE plan_conflict_decision WHERE ${USER_WHERE};`,
  // Chat-platform links, and the live focus timer.
  //
  // Both are purged BY COLUMN even though `focus_state`'s record id is the user
  // id: the column is what makes the delete independent of the id convention,
  // so a row written by any future door still goes. Deleting the link rows is
  // also what makes the departing account unreachable from the platform — a
  // bot asking "who is this?" afterwards resolves nobody.
  //
  // DELIBERATE EXCEPTION — `integration_link_request` is NOT here, and has no
  // `user` column to purge by, because no Pendi user exists yet when the row is
  // written: a pending approval names a PLATFORM account, and only the approval
  // that consumes it decides whose it was.
  //
  // What that leaves behind, stated exactly rather than waved away: an approval
  // this person STARTED and never completed keeps its `platform`,
  // `platformUserId`, an optional display `label`, and a code hash. That is a
  // third-party handle and a name they chose to show a bot — no Pendi identity,
  // nothing that links it back to the deleted account, and nothing that can be
  // approved onto it (approval requires a signed-in user, and there is no
  // longer one). It is not zero data; it is data that no longer names anybody.
  //
  // And the sweep bound is a CALL, not a clock: expired rows go when the next
  // `createRequest` runs, so a deployment where nobody starts another link
  // keeps them indefinitely. Correct for the retention promise (they name no
  // user), worth knowing before anyone cites this as a TTL.
  `DELETE integration_link WHERE ${USER_WHERE};`,
  `DELETE focus_state WHERE ${USER_WHERE};`,
];

/** All `$uid`-parameterized statements, ready to join into one query() call. */
export function userPurgeStatements(): string[] {
  return [...STATEMENTS];
}

/**
 * Every table the statement list touches — consumers (the admin purge) use it
 * to know which registered tables still need a belt-and-braces delete of their
 * own (a table added to a registry but forgotten here).
 */
export const USER_PURGE_TABLES: ReadonlySet<string> = new Set([
  "profile",
  "avatar",
  "schedule",
  "override",
  "tracked_media",
  "release_notice",
  "plan_block_notice",
  "plan_notice_run",
  "todo",
  "reminder",
  "focus_session",
  "exam_plan",
  "pursuit",
  "project_member",
  "project_step",
  "project_cadence",
  "project",
  "time_slice",
  "progress_event",
  "rhythm",
  "journal",
  "cycle_log",
  "tracker",
  "tracker_group",
  "activity_counter",
  "user_block",
  "content_report",
  "story_view",
  "story",
  "device_token",
  "notification",
  "notification_prefs",
  "notification_quiet_hours",
  "appearance_prefs",
  "card_image",
  "chat_message",
  "health_snapshot",
  "dashboard",
  "day_copy",
  "library_item",
  "message_reaction",
  "message",
  "conversation_read",
  "feed_sub",
  "reader_folder",
  "item_read",
  "availability_window",
  "availability_grant",
  "availability_mark",
  "tracker_comparison",
  "tracker_comparison_member",
  "media_comparison",
  "media_comparison_member",
  "hangout",
  "invite",
  "circle_member",
  "circle",
  "friendship",
  "meetup",
  "subscription",
  "ai_usage",
  "external_event",
  "calendar_source",
  "calendar_feed",
  "plan_conflict_decision",
  "integration_link",
  "focus_state",
]);
