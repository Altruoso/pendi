import type { Surreal } from "surrealdb";

/**
 * App-domain tables + indexes. Idempotent; safe on every boot. Everything in
 * here runs on both the server and the embedded wasm engine.
 */
export async function defineCoreSchema(db: Surreal): Promise<void> {
  await db.query(`
    DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS day_copy SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS health_snapshot SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS schedule SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS override SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS avatar SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracked_media SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS media_release SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS release_notice SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS todo SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS reminder SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS focus_session SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS exam_plan SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS friendship SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS meetup SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS circle SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS circle_member SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS invite SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS availability_window SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS availability_grant SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS hangout SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS chat_message SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS message SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS conversation_read SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS feed SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS feed_item SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS feed_sub SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS reader_folder SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS item_read SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS pursuit SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS project SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS project_step SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS project_member SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS rhythm SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS cycle_log SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS journal SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS user_block SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS content_report SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS story SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS story_view SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS device_token SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS notification SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS notification_prefs SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS notification_quiet_hours SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS config SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS deleted_user SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS llm_config SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS llm_metric SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS library_item SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS message_reaction SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS dashboard SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS subscription SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS billing_event SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS trial_ledger SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS billing_cancel_tombstone SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS billing_alert SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS billing_webhook_health SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS ai_usage SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS access_code SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS billing_timeline SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracker SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracker_group SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS activity_counter SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS calendar_feed SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS calendar_source SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS external_event SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS plan_block_notice SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS plan_notice_run SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS availability_mark SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS time_slice SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS project_cadence SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS progress_event SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS plan_conflict_decision SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracker_comparison SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracker_comparison_member SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS integration_link SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS integration_link_request SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS focus_state SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS media_comparison SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS media_comparison_member SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS appearance_prefs SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS card_image SCHEMALESS;
    DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
    DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS tracked_media_user ON tracked_media FIELDS user;
    DEFINE INDEX IF NOT EXISTS tracked_media_unique ON tracked_media FIELDS user, provider, externalId UNIQUE;
    DEFINE INDEX IF NOT EXISTS media_release_at ON media_release FIELDS releaseAt;
    DEFINE INDEX IF NOT EXISTS release_notice_status ON release_notice FIELDS status, createdAt;
    DEFINE INDEX IF NOT EXISTS release_notice_user_status ON release_notice FIELDS user, status;
    DEFINE INDEX IF NOT EXISTS release_notice_user_sent ON release_notice FIELDS user, sentAt;
    DEFINE INDEX IF NOT EXISTS plan_block_notice_due ON plan_block_notice FIELDS status, notifyAt;
    DEFINE INDEX IF NOT EXISTS plan_block_notice_user_date ON plan_block_notice FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS availability_mark_user_date ON availability_mark FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS todo_user ON todo FIELDS user;
    DEFINE INDEX IF NOT EXISTS rhythm_user ON rhythm FIELDS user;
    DEFINE INDEX IF NOT EXISTS reminder_user ON reminder FIELDS user;
    DEFINE INDEX IF NOT EXISTS reminder_due ON reminder FIELDS status, dueAt;
    DEFINE INDEX IF NOT EXISTS focus_user ON focus_session FIELDS user;
    DEFINE INDEX IF NOT EXISTS exam_plan_user ON exam_plan FIELDS user;
    DEFINE INDEX IF NOT EXISTS friendship_requester ON friendship FIELDS requester;
    DEFINE INDEX IF NOT EXISTS friendship_addressee ON friendship FIELDS addressee;
    DEFINE INDEX IF NOT EXISTS meetup_proposer ON meetup FIELDS proposer;
    DEFINE INDEX IF NOT EXISTS meetup_invitee ON meetup FIELDS invitee;
    DEFINE INDEX IF NOT EXISTS circle_owner ON circle FIELDS owner;
    DEFINE INDEX IF NOT EXISTS circle_member_user ON circle_member FIELDS user;
    DEFINE INDEX IF NOT EXISTS circle_member_circle ON circle_member FIELDS circle;
    DEFINE INDEX IF NOT EXISTS invite_email ON invite FIELDS email;
    DEFINE INDEX IF NOT EXISTS invite_invited ON invite FIELDS invitedUserId;
    DEFINE INDEX IF NOT EXISTS invite_token ON invite FIELDS token;
    DEFINE INDEX IF NOT EXISTS invite_circle ON invite FIELDS circle;
    DEFINE INDEX IF NOT EXISTS hangout_circle ON hangout FIELDS circle;
    DEFINE INDEX IF NOT EXISTS chat_user ON chat_message FIELDS user;
    DEFINE INDEX IF NOT EXISTS message_conv_created ON message FIELDS conversation, createdAt;
    DEFINE INDEX IF NOT EXISTS message_sender ON message FIELDS sender;
    DEFINE INDEX IF NOT EXISTS feed_url ON feed FIELDS url UNIQUE;
    DEFINE INDEX IF NOT EXISTS feed_item_feed ON feed_item FIELDS feedId;
    DEFINE INDEX IF NOT EXISTS feed_sub_user ON feed_sub FIELDS user;
    DEFINE INDEX IF NOT EXISTS reader_folder_user ON reader_folder FIELDS user;
    DEFINE INDEX IF NOT EXISTS item_read_user ON item_read FIELDS user;
    DEFINE INDEX IF NOT EXISTS pursuit_user ON pursuit FIELDS user;
    DEFINE INDEX IF NOT EXISTS pursuit_user_media ON pursuit FIELDS user, mediaId;
    DEFINE INDEX IF NOT EXISTS project_user ON project FIELDS user;
    DEFINE INDEX IF NOT EXISTS project_step_project ON project_step FIELDS projectId;
    DEFINE INDEX IF NOT EXISTS time_slice_user ON time_slice FIELDS user;
    -- Three indexes were renamed mid-development. Where two candidates are
    -- OTHERWISE EQUIVALENT for a predicate, SurrealDB breaks the tie by NAME
    -- ORDER and takes the later name -- so a composite sorting before the
    -- single-column <table>_user was silently never chosen and every read fell
    -- back to scanning the user's whole table. Name order is only the
    -- TIE-BREAK, not the whole rule: see the block beside
    -- tracker_comparison_member below for the case where it does not decide.
    -- DEFINE ... IF NOT EXISTS never drops the old name, so any database that
    -- saw the earlier revision still carries them: dead weight maintained on
    -- every write, indexing a nested path nothing queries. Idempotent, and safe
    -- to delete once no live database predates the rename.
    REMOVE INDEX IF EXISTS time_slice_container ON time_slice;
    REMOVE INDEX IF EXISTS progress_event_subject ON progress_event;
    DEFINE INDEX IF NOT EXISTS time_slice_user_container ON time_slice FIELDS user, containerId;
    DEFINE INDEX IF NOT EXISTS project_cadence_user ON project_cadence FIELDS user;
    DEFINE INDEX IF NOT EXISTS project_cadence_project ON project_cadence FIELDS projectId;
    -- The user+col composite the other three cohesion tables already have.
    -- Named _user_project so it sorts AFTER project_cadence_user: between two
    -- equivalent candidates the planner takes the later name. (Not that
    -- project_cadence_project was ever a rival for a user-scoped read -- it
    -- carries no user column, so it cannot serve one at any name.)
    DEFINE INDEX IF NOT EXISTS project_cadence_user_project ON project_cadence FIELDS user, projectId;
    DEFINE INDEX IF NOT EXISTS progress_event_user ON progress_event FIELDS user;
    DEFINE INDEX IF NOT EXISTS progress_event_user_subject ON progress_event FIELDS user, subjectId, at;
    DEFINE INDEX IF NOT EXISTS project_step_user ON project_step FIELDS user;
    DEFINE INDEX IF NOT EXISTS project_member_project ON project_member FIELDS project;
    DEFINE INDEX IF NOT EXISTS project_member_user ON project_member FIELDS user;
    DEFINE INDEX IF NOT EXISTS cycle_log_user_date ON cycle_log FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS journal_user_date ON journal FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS user_block_blocker ON user_block FIELDS blocker;
    DEFINE INDEX IF NOT EXISTS user_block_blocked ON user_block FIELDS blocked;
    DEFINE INDEX IF NOT EXISTS content_report_status ON content_report FIELDS status, createdAt;
    DEFINE INDEX IF NOT EXISTS content_report_reporter ON content_report FIELDS reporter;
    DEFINE INDEX IF NOT EXISTS story_user ON story FIELDS user;
    DEFINE INDEX IF NOT EXISTS story_active ON story FIELDS status, expiresAt;
    DEFINE INDEX IF NOT EXISTS story_view_story ON story_view FIELDS story;
    DEFINE INDEX IF NOT EXISTS story_view_viewer ON story_view FIELDS viewer;
    DEFINE INDEX IF NOT EXISTS device_token_user ON device_token FIELDS user;
    DEFINE INDEX IF NOT EXISTS device_token_token ON device_token FIELDS token UNIQUE;
    DEFINE INDEX IF NOT EXISTS notification_user_created ON notification FIELDS user, createdAt;
    DEFINE INDEX IF NOT EXISTS deleted_user_user ON deleted_user FIELDS user UNIQUE;
    DEFINE INDEX IF NOT EXISTS llm_metric_day ON llm_metric FIELDS day;
    DEFINE INDEX IF NOT EXISTS library_item_user ON library_item FIELDS user;
    DEFINE INDEX IF NOT EXISTS library_item_scope_kind ON library_item FIELDS scope, kind;
    DEFINE INDEX IF NOT EXISTS library_item_user_shortcode ON library_item FIELDS user, shortcode;
    DEFINE INDEX IF NOT EXISTS reaction_message ON message_reaction FIELDS message;
    DEFINE INDEX IF NOT EXISTS reaction_user ON message_reaction FIELDS user;
    DEFINE INDEX IF NOT EXISTS subscription_tier ON subscription FIELDS tier;
    DEFINE INDEX IF NOT EXISTS ai_usage_user_day ON ai_usage FIELDS user, day;
    DEFINE INDEX IF NOT EXISTS access_code_code ON access_code FIELDS code UNIQUE;
    DEFINE INDEX IF NOT EXISTS billing_timeline_user_at ON billing_timeline FIELDS user, at;
    DEFINE INDEX IF NOT EXISTS tracker_user ON tracker FIELDS user;
    DEFINE INDEX IF NOT EXISTS tracker_group_user ON tracker_group FIELDS user;
    DEFINE INDEX IF NOT EXISTS activity_counter_key ON activity_counter FIELDS user, kind, ref, day;
    DEFINE INDEX IF NOT EXISTS activity_counter_user_kind_day ON activity_counter FIELDS user, kind, day;
    DEFINE INDEX IF NOT EXISTS calendar_feed_token ON calendar_feed FIELDS token UNIQUE;
    DEFINE INDEX IF NOT EXISTS calendar_source_user ON calendar_source FIELDS user;
    DEFINE INDEX IF NOT EXISTS external_event_source_uid ON external_event FIELDS sourceId, uid UNIQUE;
    DEFINE INDEX IF NOT EXISTS external_event_user_date ON external_event FIELDS user, date;
    -- ONE index, not the usual _user + composite pair. (user, key) LEADS with
    -- user, so it already serves the uniqueness constraint, every user-scoped
    -- read, and the purge; a separate plan_conflict_decision_user would index a
    -- prefix of this one and be maintained on every write for nothing.
    DEFINE INDEX IF NOT EXISTS plan_conflict_decision_key ON plan_conflict_decision FIELDS user, key UNIQUE;
    -- PLAIN, not UNIQUE. Verified against the pinned 3.1.3: UNIQUE on this
    -- sparse column does build cleanly over rows that lack it, so that is not
    -- the reason -- the reason is simply that uniqueness here would be
    -- decorative. The value is 32 CSPRNG bytes read with LIMIT 1, so a collision
    -- is a 2^-256 event, and the index exists to make the lookup indexed rather
    -- than to constrain anything.
    --
    -- On the name: it sorts after calendar_feed_token, which is tidy but NOT
    -- load-bearing. Contrary to the note at the top of this file, 3.1.3 chooses
    -- only among indexes that actually COVER the predicate column -- an index on
    -- publicToken is never a candidate for WHERE token = $tok, whatever it is
    -- called. Name order breaks ties between genuine candidates, nothing more.
    DEFINE INDEX IF NOT EXISTS calendar_feed_token_public ON calendar_feed FIELDS publicToken;
    -- Tracker comparisons. The parent row is read by owner ("comparisons I
    -- started") and by audience — audienceId holds a circle id today and keys
    -- off the scope enum, so a new audience is a new scope VALUE and this index
    -- keeps working. Membership is read three ways, all three on the hot path.
    DEFINE INDEX IF NOT EXISTS tracker_comparison_owner ON tracker_comparison FIELDS owner;
    DEFINE INDEX IF NOT EXISTS tracker_comparison_audience ON tracker_comparison FIELDS audienceId;
    DEFINE INDEX IF NOT EXISTS tracker_comparison_member_comparison ON tracker_comparison_member FIELDS comparison;
    -- ONE composite over (user, tracker), replacing the narrow pair this table
    -- used to carry (#207). Every tracker write asks "is this tracker bound to a
    -- comparison, and who therefore needs the live update" -- a question that
    -- binds BOTH columns, on every single log.
    --
    -- Both old names are REMOVEd rather than left standing, the way
    -- time_slice_container was. _tracker served nothing: no read in this
    -- package filters on tracker alone, and for the two-column lookup the
    -- planner took _user and filtered the rest. _user is superseded because
    -- this composite LEADS with user, so it serves listByUser too.
    --
    -- Measured on the pinned 3.1.3 changing only the index shape: for a member
    -- of 3000 comparisons the two-column read goes from 5230us
    -- (IndexScan(_user) + Filter) to 234us (one seek, access ['user','tracker']),
    -- medians of nine, returning identical rows.
    --
    -- Two things here are easy to get wrong. A watcher's row carries NO tracker
    -- column at all, and the composite still covers it: verified on 3.1.3, a
    -- prefix seek access ['user'] returns the rows whose second column is absent
    -- alongside the bound ones, so dropping _user costs listByUser none of its
    -- watchers. And the NAME matters only while a single-column competitor
    -- exists -- also verified: a lone composite is chosen whatever it is called,
    -- but where _user is ALSO defined the two-column read goes to whichever of
    -- the two sorts later. _user_tracker sorts after _user, so it is chosen even
    -- on a database that has not yet run the REMOVE above; _tracker_user would
    -- not have been.
    --
    -- NAME ORDER IS THE TIE-BREAK, NOT THE RULE, and it is worth being exact
    -- because an earlier revision of this block stated it backwards and was
    -- believed. It decides only between candidates the planner already considers
    -- equivalent for the predicate. Two measured counterexamples on this same
    -- 3.1.3: given both _user and _user_tracker, a read binding ONLY user takes
    -- the single-column _user -- the alphabetically EARLIER one -- because the
    -- composite would serve it as a mere prefix; and release_notice takes
    -- release_notice_status over release_notice_user_status for
    -- WHERE user IN (...) AND status = ..., which is why chunking that read is a
    -- pessimisation (see MAX_IN_LIST in internal/query.ts). EXPLAIN, then name.
    REMOVE INDEX IF EXISTS tracker_comparison_member_tracker ON tracker_comparison_member;
    REMOVE INDEX IF EXISTS tracker_comparison_member_user ON tracker_comparison_member;
    DEFINE INDEX IF NOT EXISTS tracker_comparison_member_user_tracker ON tracker_comparison_member FIELDS user, tracker;
    -- Chat-platform links. Read two ways, both hot: by owner (the Settings
    -- list, and the purge) and by platform identity (every single bot command,
    -- which starts by asking "whose account is this?").
    --
    -- The identity index is UNIQUE, and that is the RULE rather than an
    -- optimisation: one platform account speaks for exactly one Pendi account,
    -- so approving the same account twice MOVES the link instead of leaving two
    -- rows a lookup would have to choose between. Both columns are top-level
    -- scalars beside nothing nested, because SurrealDB will not use a composite
    -- index whose second column is a nested path.
    DEFINE INDEX IF NOT EXISTS integration_link_user ON integration_link FIELDS user;
    DEFINE INDEX IF NOT EXISTS integration_link_identity ON integration_link FIELDS platform, platformUserId UNIQUE;
    -- Pending approvals, keyed by the HASH of the one-time code (the code
    -- itself is never stored). UNIQUE so a hash collision or a double-issue
    -- fails loudly at write rather than leaving two codes that both work.
    DEFINE INDEX IF NOT EXISTS integration_link_request_code ON integration_link_request FIELDS codeHash UNIQUE;
    -- The live focus timer. Its record id IS the user id (one running timer per
    -- person, structurally), so this index serves the purge and any sweep
    -- rather than the ordinary read, which addresses the row directly.
    DEFINE INDEX IF NOT EXISTS focus_state_user ON focus_state FIELDS user;
    -- Watching a title together. The parent row is read by owner ("comparisons
    -- I started"), by audience (the circle cascade, exactly as the tracker
    -- comparison's is), and by TITLE — the read that has no tracker analogue,
    -- because two members' rows here are two rows for the same catalog entry
    -- and the service has to ask "do these two already have one for this".
    --
    -- The title index is composite over provider + externalId because neither
    -- half identifies anything alone: ids collide freely across catalogs. Both
    -- are TOP-LEVEL scalars on the row, copied flat out of the tracked row
    -- rather than nested under an object, because SurrealDB will not use a
    -- composite index whose second column is a nested path — the same
    -- denormalisation project_step.projectId and integration_link make.
    DEFINE INDEX IF NOT EXISTS media_comparison_owner ON media_comparison FIELDS owner;
    DEFINE INDEX IF NOT EXISTS media_comparison_audience ON media_comparison FIELDS audienceId;
    DEFINE INDEX IF NOT EXISTS media_comparison_title ON media_comparison FIELDS provider, externalId;
    DEFINE INDEX IF NOT EXISTS media_comparison_member_comparison ON media_comparison_member FIELDS comparison;
    -- Superseded by the composite below, and removed the way time_slice_container
    -- was. They only ever existed on a database that booted an earlier revision
    -- of this branch -- but DEFINE ... IF NOT EXISTS never drops an old name, so
    -- any such database still carries them: dead weight maintained on every
    -- write. Idempotent, and safe to delete once no database predates this.
    REMOVE INDEX IF EXISTS media_comparison_member_media ON media_comparison_member;
    REMOVE INDEX IF EXISTS media_comparison_member_user ON media_comparison_member;
    -- ONE composite rather than the usual single-column pair, and a name picked
    -- rather than fallen into. Both choices are explained below; only the first
    -- is load-bearing today.
    --
    -- Why one: the hot lookup is "this row of mine just moved -- who is watching
    -- it with me and needs the update", which binds BOTH columns. (user, media)
    -- LEADS with user, so the same index also serves listByUser and the purge's
    -- WHERE user = $uid, and a separate media_comparison_member_user would index
    -- a prefix of this one and be maintained on every write for nothing -- the
    -- call plan_conflict_decision_key already makes above.
    --
    -- Why this name: a composite competing with a single-column <table>_user
    -- must sort AFTER it to be chosen for the two-column read, which is what the
    -- rename block near the top of this file records (pursuit_user /
    -- pursuit_user_media). Once the REMOVE above has run there is no _user left
    -- to lose to -- verified on 3.1.3, a lone composite is chosen whatever it is
    -- called -- so _user_media is the safe name rather than the only working
    -- one: it is the one that also wins on a database that still carries the
    -- removed index.
    DEFINE INDEX IF NOT EXISTS media_comparison_member_user_media ON media_comparison_member FIELDS user, media;
    -- A card image is FETCHED by record id (the id is the capability token, so
    -- that lookup needs no index of its own). These two serve the other jobs:
    -- deleting a person's pictures with their account, and sweeping expired
    -- rows. Both columns are top-level scalars — a composite index whose second
    -- column is a nested path is one SurrealDB will not use.
    DEFINE INDEX IF NOT EXISTS card_image_user ON card_image FIELDS user;
    DEFINE INDEX IF NOT EXISTS card_image_expires ON card_image FIELDS expiresAt;
  `);
}
