import type { Surreal } from "surrealdb";

/**
 * App-domain tables + indexes. Idempotent; safe on every boot. Everything in
 * here runs on both the server and the embedded wasm engine.
 */
export async function defineCoreSchema(db: Surreal): Promise<void> {
  await db.query(`
    DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS schedule SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS override SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS avatar SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS tracked_media SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS media_release SCHEMALESS;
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
    DEFINE TABLE IF NOT EXISTS cycle_log SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS user_block SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS content_report SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS story SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS story_view SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS device_token SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS notification SCHEMALESS;
    DEFINE TABLE IF NOT EXISTS notification_prefs SCHEMALESS;
    DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
    DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
    DEFINE INDEX IF NOT EXISTS tracked_media_user ON tracked_media FIELDS user;
    DEFINE INDEX IF NOT EXISTS tracked_media_unique ON tracked_media FIELDS user, provider, externalId UNIQUE;
    DEFINE INDEX IF NOT EXISTS media_release_at ON media_release FIELDS releaseAt;
    DEFINE INDEX IF NOT EXISTS todo_user ON todo FIELDS user;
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
    DEFINE INDEX IF NOT EXISTS cycle_log_user_date ON cycle_log FIELDS user, date;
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
  `);
}
