import { assertIdent } from '../common/query';

/** How a cell should be formatted/linked by the web client. */
export type ColumnType =
  | 'text'
  | 'number'
  | 'datetime'
  | 'boolean'
  | 'badge'
  | 'json'
  | 'id'
  | 'user'
  | 'ref';

export interface ColumnDef {
  key: string;
  label: string;
  type?: ColumnType;
  /** For `type:'ref'` — the table the id in this column points at. The web
   *  turns the cell into a link (dedicated route or /data/<ref>?open=). */
  ref?: string;
  /** false ⇒ the web must not offer sort on this column (the API would
   *  silently ignore it). Defaults to sortable. */
  sortable?: boolean;
}

/**
 * How rows are scoped to a single user (for the ?userId filter and the
 * Users-360 page). Mirrors the data layer's own ownership predicates so the
 * admin never invents a different notion of "this user's rows".
 */
export type Owner =
  | { kind: 'user'; fields: string[] } // (f = $uid OR f = type::record('user', $uid)) OR …
  | { kind: 'plain'; fields: string[] } // f = $uid OR …  (bare-uuid columns)
  | { kind: 'idKey' } // record keyed BY the user id: meta::id(id) = $uid
  | { kind: 'idPrefix' } // record id starts with `<userId>_` (e.g. day_copy)
  | { kind: 'none' }; // global table — no per-user scoping

export interface ResourceCaps {
  create: boolean;
  update: boolean;
  delete: boolean;
}

export interface AdminResource {
  table: string;
  label: string;
  group: string;
  owner: Owner;
  /** String columns matched by ?q= (case-insensitive substring). */
  searchFields: string[];
  /** Display columns for the list table (web picks formatting from these). */
  columns: ColumnDef[];
  /** Large fields excluded from list payloads; returned only on detail GET. */
  heavy: string[];
  /** Sensitive fields NEVER returned (credentials/tokens). */
  secret: string[];
  defaultSort: { field: string; dir: 'asc' | 'desc' };
  caps: ResourceCaps;
  /** User-scoped rows that must SURVIVE an account purge (deletion-surviving
   *  by design: trial ledger, cancel tombstones, deleted-user markers). They
   *  still count in the user-360 view; the purge just skips them. */
  excludeFromPurge?: boolean;
}

// ── The registry ─────────────────────────────────────────────────────────────
// One descriptor per table. Field names mirror @pendi/data's repositories
// exactly. Heavy/secret columns keep list payloads small and never leak creds.

const U = (field = 'user'): Owner => ({ kind: 'user', fields: [field] });
const dt = (key: string, label: string): ColumnDef => ({
  key,
  label,
  type: 'datetime',
});
const user = (key = 'user', label = 'User'): ColumnDef => ({
  key,
  label,
  type: 'user',
});

export const ADMIN_RESOURCES: AdminResource[] = [
  // ── Identity (Better Auth) ────────────────────────────────────────────────
  {
    table: 'user',
    label: 'Users',
    group: 'Identity',
    owner: { kind: 'idKey' },
    searchFields: ['email', 'name'],
    columns: [
      { key: 'email', label: 'Email' },
      { key: 'name', label: 'Name' },
      { key: 'emailVerified', label: 'Verified', type: 'boolean' },
      dt('createdAt', 'Joined'),
    ],
    heavy: ['image'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    table: 'session',
    label: 'Sessions',
    group: 'Identity',
    owner: { kind: 'plain', fields: ['userId'] },
    searchFields: ['ipAddress'],
    columns: [
      user('userId'),
      dt('expiresAt', 'Expires'),
      { key: 'ipAddress', label: 'IP' },
      { key: 'userAgent', label: 'Device' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['userAgent'],
    secret: ['token'],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'account',
    label: 'Accounts',
    group: 'Identity',
    owner: { kind: 'plain', fields: ['userId'] },
    searchFields: ['providerId'],
    columns: [
      user('userId'),
      { key: 'providerId', label: 'Provider' },
      { key: 'accountId', label: 'Account id' },
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [
      'password',
      'accessToken',
      'refreshToken',
      'idToken',
      'accessTokenExpiresAt',
      'refreshTokenExpiresAt',
    ],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    table: 'verification',
    label: 'Verifications',
    group: 'Identity',
    owner: { kind: 'none' },
    searchFields: ['identifier'],
    columns: [
      { key: 'identifier', label: 'Identifier' },
      dt('expiresAt', 'Expires'),
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: ['value'],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    // Tombstones for hard-deleted accounts whose circle messages survive.
    // Swept automatically once those messages are gone — never purge by hand.
    table: 'deleted_user',
    label: 'Deleted users',
    group: 'Identity',
    owner: { kind: 'plain', fields: ['user'] },
    excludeFromPurge: true,
    searchFields: [],
    columns: [user(), dt('deletedAt', 'Deleted')],
    heavy: [],
    secret: [],
    defaultSort: { field: 'deletedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },

  // ── Profile & Planning ────────────────────────────────────────────────────
  {
    table: 'profile',
    label: 'Profiles',
    group: 'Profile & Planning',
    owner: { kind: 'idKey' },
    searchFields: ['name'],
    columns: [
      { key: 'name', label: 'Name' },
      { key: 'age', label: 'Age', type: 'number' },
      { key: 'sex', label: 'Sex', type: 'badge' },
      { key: 'wake', label: 'Wake' },
      { key: 'sleep', label: 'Sleep' },
    ],
    heavy: [
      'quotas',
      'commitments',
      'goals',
      'amenities',
      'essentials',
      'location',
      'cycle',
      'personality',
      'bio',
    ],
    secret: [],
    defaultSort: { field: 'name', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'avatar',
    label: 'Avatars',
    group: 'Profile & Planning',
    owner: { kind: 'idKey' },
    searchFields: [],
    columns: [{ key: 'mime', label: 'Type' }, dt('updatedAt', 'Updated')],
    heavy: ['data'],
    secret: [],
    defaultSort: { field: 'updatedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'schedule',
    label: 'Schedule versions',
    group: 'Profile & Planning',
    owner: U(),
    searchFields: ['source'],
    columns: [
      user(),
      { key: 'priority', label: 'Priority', type: 'number' },
      { key: 'validFrom', label: 'From' },
      { key: 'validUntil', label: 'Until' },
      { key: 'source', label: 'Source', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['blocks'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'override',
    label: 'Day overrides',
    group: 'Profile & Planning',
    owner: U(),
    searchFields: ['uid'],
    columns: [
      user(),
      { key: 'date', label: 'Date' },
      { key: 'uid', label: 'Block' },
      { key: 'op', label: 'Op', type: 'badge' },
      { key: 'source', label: 'Source', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['patch'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'cycle_log',
    label: 'Cycle logs',
    group: 'Profile & Planning',
    owner: U(),
    searchFields: ['date'],
    columns: [
      user(),
      { key: 'date', label: 'Date' },
      { key: 'socialMin', label: 'Social (min)', type: 'number' },
      { key: 'youTimeMin', label: 'You-time (min)', type: 'number' },
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'date', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // Rows carry NO user field — the record id is `<userId>_<date>`.
    table: 'day_copy',
    label: 'Cached day plans',
    group: 'Profile & Planning',
    owner: { kind: 'idPrefix' },
    searchFields: ['date'],
    columns: [{ key: 'date', label: 'Date' }, dt('createdAt', 'Created')],
    heavy: ['plan', 'intro', 'recs'],
    secret: [],
    defaultSort: { field: 'date', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'journal',
    label: 'Journal entries',
    group: 'Profile & Planning',
    owner: U(),
    // Deliberately unsearchable + content NEVER returned: a private diary.
    // Admin sees only that entries exist (metadata), and may delete on request.
    searchFields: [],
    columns: [
      user(),
      { key: 'date', label: 'Date' },
      dt('updatedAt', 'Updated'),
    ],
    heavy: [],
    secret: ['content', 'preview'],
    defaultSort: { field: 'date', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'dashboard',
    label: 'Home dashboards',
    group: 'Profile & Planning',
    owner: { kind: 'idKey' },
    searchFields: [],
    columns: [
      { key: 'version', label: 'Version', type: 'number' },
      { key: 'activeId', label: 'Active board' },
    ],
    heavy: ['dashboards'],
    secret: [],
    defaultSort: { field: 'version', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Goals & Media ─────────────────────────────────────────────────────────
  {
    table: 'pursuit',
    label: 'Pursuits',
    group: 'Goals & Media',
    owner: U(),
    searchFields: ['title'],
    columns: [
      user(),
      { key: 'title', label: 'Title' },
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'status', label: 'Status', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['progress', 'log', 'affordances', 'nature', 'exam'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: true, update: true, delete: true },
  },
  {
    table: 'tracked_media',
    label: 'Tracked media',
    group: 'Goals & Media',
    owner: U(),
    searchFields: ['title'],
    columns: [
      user(),
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'title', label: 'Title' },
      { key: 'provider', label: 'Provider' },
      dt('completedAt', 'Completed'),
      dt('addedAt', 'Added'),
    ],
    heavy: ['meta', 'watchedEpisodes'],
    secret: [],
    defaultSort: { field: 'addedAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'media_release',
    label: 'Media releases',
    group: 'Goals & Media',
    owner: { kind: 'none' },
    searchFields: ['title', 'label'],
    columns: [
      { key: 'provider', label: 'Provider' },
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'title', label: 'Title' },
      { key: 'label', label: 'Label' },
      dt('releaseAt', 'Release'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'releaseAt', dir: 'desc' },
    caps: { create: true, update: true, delete: true },
  },

  // ── Projects ──────────────────────────────────────────────────────────────
  {
    table: 'project',
    label: 'Projects',
    group: 'Projects',
    owner: U(),
    searchFields: ['title'],
    columns: [
      user(),
      { key: 'title', label: 'Title' },
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'targetDate', label: 'Target' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['description', 'log', 'nature', 'workingDays'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'project_step',
    label: 'Project steps',
    group: 'Projects',
    owner: U(),
    searchFields: ['title'],
    columns: [
      user(),
      { key: 'projectId', label: 'Project', type: 'ref', ref: 'project' },
      { key: 'title', label: 'Title' },
      { key: 'status', label: 'Status', type: 'badge' },
      user('assignee', 'Assignee'),
      { key: 'order', label: 'Order', type: 'number' },
    ],
    heavy: ['note', 'dependsOn'],
    secret: [],
    defaultSort: { field: 'order', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // Membership edge — composite natural id [projectId, userId].
    table: 'project_member',
    label: 'Project members',
    group: 'Projects',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: [],
    columns: [
      { key: 'project', label: 'Project', type: 'ref', ref: 'project' },
      user(),
      { key: 'role', label: 'Role', type: 'badge' },
      { key: 'status', label: 'Status', type: 'badge' },
      dt('joinedAt', 'Joined'),
    ],
    heavy: ['skills', 'timeOff', 'workingDays'],
    secret: [],
    defaultSort: { field: 'joinedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Todos & Focus ─────────────────────────────────────────────────────────
  {
    table: 'todo',
    label: 'Todos',
    group: 'Todos & Focus',
    owner: U(),
    searchFields: ['title'],
    columns: [
      user(),
      { key: 'title', label: 'Title' },
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'deadline', label: 'Deadline' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['notes'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: true, update: true, delete: true },
  },
  {
    table: 'reminder',
    label: 'Reminders',
    group: 'Todos & Focus',
    owner: U(),
    searchFields: ['message'],
    columns: [
      user(),
      { key: 'message', label: 'Message' },
      dt('dueAt', 'Due'),
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'email', label: 'Email', type: 'boolean' },
    ],
    heavy: ['entityRef'],
    secret: [],
    defaultSort: { field: 'dueAt', dir: 'desc' },
    caps: { create: true, update: true, delete: true },
  },
  {
    table: 'focus_session',
    label: 'Focus sessions',
    group: 'Todos & Focus',
    owner: U(),
    searchFields: [],
    columns: [
      user(),
      dt('startedAt', 'Started'),
      dt('endedAt', 'Ended'),
      { key: 'workMin', label: 'Work (min)', type: 'number' },
      { key: 'completedIntervals', label: 'Intervals', type: 'number' },
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'startedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'exam_plan',
    label: 'Exam plans',
    group: 'Todos & Focus',
    owner: U(),
    searchFields: ['label'],
    columns: [
      user(),
      { key: 'label', label: 'Label' },
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'examDate', label: 'Exam date' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['config', 'slot'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'rhythm',
    label: 'Rhythms',
    group: 'Todos & Focus',
    owner: U(),
    searchFields: ['label'],
    columns: [
      user(),
      { key: 'label', label: 'Label' },
      { key: 'category', label: 'Category', type: 'badge' },
      { key: 'lastDoneAt', label: 'Last done' },
      { key: 'cadenceDays', label: 'Cadence (d)', type: 'number' },
      { key: 'archived', label: 'Archived', type: 'boolean' },
    ],
    heavy: ['tags', 'notes'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },

  // ── Social & Circles ──────────────────────────────────────────────────────
  {
    table: 'friendship',
    label: 'Friendships',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['requester', 'addressee'] },
    searchFields: [],
    columns: [
      user('requester', 'Requester'),
      user('addressee', 'Addressee'),
      { key: 'status', label: 'Status', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'meetup',
    label: 'Meetups',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['proposer', 'invitee'] },
    searchFields: ['title'],
    columns: [
      user('proposer', 'Proposer'),
      user('invitee', 'Invitee'),
      { key: 'title', label: 'Title' },
      { key: 'date', label: 'Date' },
      { key: 'status', label: 'Status', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'circle',
    label: 'Circles',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['owner'] },
    searchFields: ['name'],
    columns: [
      user('owner', 'Owner'),
      { key: 'name', label: 'Name' },
      { key: 'emoji', label: 'Emoji' },
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: true, update: true, delete: true },
  },
  {
    table: 'circle_member',
    label: 'Circle members',
    group: 'Social & Circles',
    owner: U(),
    searchFields: [],
    columns: [
      { key: 'circle', label: 'Circle', type: 'ref', ref: 'circle' },
      user(),
      { key: 'role', label: 'Role', type: 'badge' },
      { key: 'shareAvailability', label: 'Shares', type: 'boolean' },
      dt('joinedAt', 'Joined'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'joinedAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'invite',
    label: 'Invites',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['inviter', 'invitedUserId'] },
    searchFields: ['email'],
    columns: [
      user('inviter', 'Inviter'),
      { key: 'email', label: 'Email' },
      { key: 'circle', label: 'Circle', type: 'ref', ref: 'circle' },
      { key: 'status', label: 'Status', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['token'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'availability_window',
    label: 'Availability windows',
    group: 'Social & Circles',
    owner: U(),
    searchFields: [],
    columns: [user()],
    heavy: ['windows'],
    secret: [],
    defaultSort: { field: 'user', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'availability_grant',
    label: 'Availability grants',
    group: 'Social & Circles',
    owner: U(),
    searchFields: [],
    columns: [user()],
    heavy: ['grants'],
    secret: [],
    defaultSort: { field: 'user', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'hangout',
    label: 'Hangouts',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['organizer'] },
    searchFields: ['title'],
    columns: [
      { key: 'circle', label: 'Circle', type: 'ref', ref: 'circle' },
      user('organizer', 'Organizer'),
      { key: 'title', label: 'Title' },
      { key: 'startLocal', label: 'Start' },
      { key: 'durationMin', label: 'Duration', type: 'number' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['rsvps', 'recurrence'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // 24h-ephemeral photo/video posts — the moderation surface for stories.
    table: 'story',
    label: 'Stories',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: ['caption'],
    columns: [
      user(),
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'caption', label: 'Caption' },
      dt('publishedAt', 'Published'),
      dt('expiresAt', 'Expires'),
    ],
    heavy: ['audience', 'mediaKey'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    // View receipts — composite natural id [storyId, viewerId].
    table: 'story_view',
    label: 'Story views',
    group: 'Social & Circles',
    owner: { kind: 'plain', fields: ['viewer'] },
    searchFields: [],
    columns: [
      { key: 'story', label: 'Story', type: 'ref', ref: 'story' },
      user('viewer', 'Viewer'),
      dt('seenAt', 'Seen'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'seenAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Chat ──────────────────────────────────────────────────────────────────
  {
    table: 'chat_message',
    label: 'Chat messages',
    group: 'Chat',
    owner: U(),
    searchFields: ['text'],
    columns: [
      user(),
      { key: 'role', label: 'Role', type: 'badge' },
      { key: 'text', label: 'Text' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['raw', 'tools'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    // Human↔human DM & circle messages — moderators read & remove reported text.
    table: 'message',
    label: 'Messages (DM/circle)',
    group: 'Chat',
    owner: { kind: 'plain', fields: ['sender'] },
    searchFields: ['text'],
    columns: [
      user('sender', 'Sender'),
      { key: 'scope', label: 'Scope', type: 'badge' },
      { key: 'conversation', label: 'Conversation' },
      { key: 'text', label: 'Text' },
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    // Custom emoji / stickers / gifs / media / trees. `scope:'global'` rows are
    // the instance-wide catalog (they simply don't match a ?userId filter).
    table: 'library_item',
    label: 'Library items',
    group: 'Chat',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: ['shortcode'],
    columns: [
      user(),
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'scope', label: 'Scope', type: 'badge' },
      { key: 'shortcode', label: 'Shortcode' },
      { key: 'source', label: 'Source', type: 'badge' },
      dt('createdAt', 'Created'),
    ],
    heavy: [
      'keywords',
      'key',
      'previewKey',
      'treeSpec',
      'state',
      'blobData',
      'previewData',
      'url',
      'previewUrl',
      'mp4Url',
      'blurPreview',
      'sourceId',
    ],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // One reaction per [message, user, value] (composite natural id).
    table: 'message_reaction',
    label: 'Reactions',
    group: 'Chat',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: [],
    columns: [
      { key: 'message', label: 'Message', type: 'ref', ref: 'message' },
      user(),
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'value', label: 'Value' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['imageKey'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    // Read cursors — composite natural id [userId, conversationId].
    table: 'conversation_read',
    label: 'Read cursors',
    group: 'Chat',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: [],
    columns: [
      user(),
      { key: 'conversation', label: 'Conversation' },
      dt('lastReadAt', 'Last read'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'lastReadAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Moderation ────────────────────────────────────────────────────────────
  {
    // The report queue. Filter by status; set status/resolutionNote to action.
    table: 'content_report',
    label: 'Reports',
    group: 'Moderation',
    owner: { kind: 'plain', fields: ['reporter'] },
    searchFields: ['targetId', 'note'],
    columns: [
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'reason', label: 'Reason', type: 'badge' },
      user('reporter', 'Reporter'),
      { key: 'targetId', label: 'Target' },
      { key: 'conversation', label: 'Conversation' },
      dt('createdAt', 'Created'),
    ],
    heavy: ['note', 'resolutionNote'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    // update → set status (open/reviewing/resolved/dismissed) + resolutionNote.
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'user_block',
    label: 'Blocks',
    group: 'Moderation',
    owner: { kind: 'plain', fields: ['blocker', 'blocked'] },
    searchFields: [],
    columns: [
      user('blocker', 'Blocker'),
      user('blocked', 'Blocked'),
      dt('createdAt', 'Created'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Feeds & Reader ────────────────────────────────────────────────────────
  {
    table: 'feed',
    label: 'Feeds',
    group: 'Feeds & Reader',
    owner: { kind: 'none' },
    searchFields: ['title', 'url'],
    columns: [
      { key: 'title', label: 'Title' },
      { key: 'url', label: 'URL' },
      dt('lastPolledAt', 'Last polled'),
      { key: 'lastError', label: 'Last error' },
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'title', dir: 'asc' },
    caps: { create: true, update: true, delete: true },
  },
  {
    table: 'feed_item',
    label: 'Feed items',
    group: 'Feeds & Reader',
    owner: { kind: 'none' },
    searchFields: ['title'],
    columns: [
      { key: 'feedId', label: 'Feed', type: 'ref', ref: 'feed' },
      { key: 'title', label: 'Title' },
      dt('publishedAt', 'Published'),
      { key: 'read', label: 'Read', type: 'boolean' },
    ],
    heavy: ['content', 'summary'],
    secret: [],
    defaultSort: { field: 'publishedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'feed_sub',
    label: 'Feed subscriptions',
    group: 'Feeds & Reader',
    owner: U(),
    searchFields: [],
    columns: [
      user(),
      { key: 'feedId', label: 'Feed', type: 'ref', ref: 'feed' },
      { key: 'folderId', label: 'Folder', type: 'ref', ref: 'reader_folder' },
      { key: 'order', label: 'Order', type: 'number' },
      dt('addedAt', 'Added'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'addedAt', dir: 'desc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'reader_folder',
    label: 'Reader folders',
    group: 'Feeds & Reader',
    owner: U(),
    searchFields: ['name'],
    columns: [
      user(),
      { key: 'name', label: 'Name' },
      { key: 'order', label: 'Order', type: 'number' },
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'order', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    table: 'item_read',
    label: 'Read marks',
    group: 'Feeds & Reader',
    owner: U(),
    searchFields: [],
    columns: [
      user(),
      { key: 'guid', label: 'Item guid' },
      dt('readAt', 'Read at'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'readAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Notifications & Push ──────────────────────────────────────────────────
  {
    table: 'notification',
    label: 'Notifications',
    group: 'Notifications',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: ['title', 'type'],
    columns: [
      user(),
      { key: 'type', label: 'Type', type: 'badge' },
      { key: 'title', label: 'Title' },
      dt('readAt', 'Read'),
      dt('createdAt', 'Created'),
    ],
    heavy: ['body', 'data'],
    secret: [],
    defaultSort: { field: 'createdAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
  {
    table: 'notification_prefs',
    label: 'Notification prefs',
    group: 'Notifications',
    owner: { kind: 'idKey' },
    searchFields: [],
    columns: [{ key: 'prefs', label: 'Prefs', type: 'json' }],
    heavy: [],
    secret: [],
    defaultSort: { field: 'id', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // When someone sleeps. Registered so the belt-and-braces purge sweep can
    // SEE it: an unregistered table is one the sweep cannot catch.
    table: 'notification_quiet_hours',
    label: 'Quiet hours',
    group: 'Notifications',
    owner: { kind: 'idKey' },
    searchFields: [],
    columns: [{ key: 'quietHours', label: 'Window', type: 'json' }],
    heavy: [],
    secret: [],
    defaultSort: { field: 'id', dir: 'asc' },
    caps: { create: false, update: true, delete: true },
  },
  {
    // Registered push targets — the "why isn't push arriving" debugging view.
    table: 'device_token',
    label: 'Push devices',
    group: 'Notifications',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: ['platform', 'deviceId'],
    columns: [
      user(),
      { key: 'transport', label: 'Transport', type: 'badge' },
      { key: 'platform', label: 'Platform', type: 'badge' },
      { key: 'deviceId', label: 'Device' },
      dt('lastSeenAt', 'Last seen'),
      dt('createdAt', 'Registered'),
    ],
    heavy: [],
    // Push credentials — never expose (a token lets you push to the device).
    secret: ['token', 'p256dh', 'auth'],
    defaultSort: { field: 'lastSeenAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },

  // ── Billing (read-only browsing; mutations go through EntitlementService) ──
  {
    table: 'subscription',
    label: 'Subscriptions',
    group: 'Billing',
    owner: { kind: 'idKey' },
    searchFields: [],
    columns: [
      { key: 'tier', label: 'Tier', type: 'badge' },
      { key: 'aiEntitled', label: 'AI', type: 'boolean' },
      { key: 'managementPlatform', label: 'Platform', type: 'badge' },
      dt('updatedAt', 'Updated'),
    ],
    heavy: ['dodo', 'rc', 'comp', 'remindersSent'],
    secret: [],
    defaultSort: { field: 'updatedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // Per-user token metering — composite id [userId, day].
    table: 'ai_usage',
    label: 'AI usage',
    group: 'Billing',
    owner: { kind: 'plain', fields: ['user'] },
    searchFields: [],
    columns: [
      user(),
      { key: 'day', label: 'Day' },
      { key: 'tokens', label: 'Tokens', type: 'number' },
      dt('updatedAt', 'Updated'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'day', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // Webhook two-phase idempotency log. The _key IS the provider eventId.
    // No delete: removing a committed event would re-open webhook replay.
    table: 'billing_event',
    label: 'Webhook events',
    group: 'Billing',
    owner: { kind: 'none' },
    searchFields: [],
    columns: [
      { key: '_key', label: 'Event', type: 'id' },
      { key: 'status', label: 'Status', type: 'badge' },
      dt('claimedAt', 'Claimed'),
      dt('committedAt', 'Committed'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'claimedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // "One trial per identity, ever" — keyed by lowercased email. Deletion-
    // surviving BY DESIGN: the purge must never erase it.
    table: 'trial_ledger',
    label: 'Trial ledger',
    group: 'Billing',
    owner: { kind: 'plain', fields: ['userId'] },
    excludeFromPurge: true,
    searchFields: ['key'],
    columns: [
      { key: 'key', label: 'Identity' },
      user('userId'),
      dt('consumedAt', 'Trial consumed'),
      { key: 'abuseFlag', label: 'Abuse', type: 'boolean' },
      dt('flaggedAt', 'Flagged'),
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'consumedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // Deletion deny-list + cancel-retry work queue. Deletion-surviving BY
    // DESIGN — purging it would let a deleted user's sub resurrect.
    table: 'billing_cancel_tombstone',
    label: 'Cancel tombstones',
    group: 'Billing',
    owner: { kind: 'idKey' },
    excludeFromPurge: true,
    searchFields: [],
    columns: [
      user('userId'),
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'provider', label: 'Provider', type: 'badge' },
      { key: 'attempts', label: 'Attempts', type: 'number' },
      { key: 'lastError', label: 'Last error' },
      dt('updatedAt', 'Updated'),
    ],
    heavy: ['customerId', 'subId'],
    secret: [],
    defaultSort: { field: 'updatedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // Operator-attention alerts (orphaned revocations). Keyed by the provider
    // eventId; acked via the billing alerts endpoint, never edited here.
    table: 'billing_alert',
    label: 'Billing alerts',
    group: 'Billing',
    owner: { kind: 'none' },
    searchFields: ['kind', 'detail'],
    columns: [
      { key: 'kind', label: 'Kind', type: 'badge' },
      { key: 'provider', label: 'Provider', type: 'badge' },
      { key: 'detail', label: 'Detail' },
      dt('at', 'First seen'),
      dt('acknowledgedAt', 'Acked'),
      { key: 'acknowledgedBy', label: 'Acked by' },
    ],
    heavy: [],
    secret: [],
    defaultSort: { field: 'at', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },
  {
    // Append-only per-user event history (#131) — the normalized story behind
    // the per-user Timeline feed. Provider-agnostic: keyed by the `provider`
    // value + `store` axis, never a brand column. Deletion-surviving BY DESIGN
    // (money history must outlive the account); read-only here.
    table: 'billing_timeline',
    label: 'Billing timeline',
    group: 'Billing',
    owner: { kind: 'plain', fields: ['user'] },
    excludeFromPurge: true,
    searchFields: [],
    columns: [
      user(),
      dt('at', 'At'),
      { key: 'type', label: 'Type', type: 'badge' },
      { key: 'status', label: 'Status', type: 'badge' },
      { key: 'provider', label: 'Provider', type: 'badge' },
      { key: 'store', label: 'Store', type: 'badge' },
      { key: 'environment', label: 'Env', type: 'badge' },
      { key: 'amount', label: 'Amount', type: 'number' },
      { key: 'currency', label: 'Currency' },
      { key: 'origin', label: 'Origin', type: 'badge' },
    ],
    heavy: ['note'],
    secret: [],
    defaultSort: { field: 'at', dir: 'desc' },
    caps: { create: false, update: false, delete: false },
  },

  // ── Health ────────────────────────────────────────────────────────────────
  {
    table: 'health_snapshot',
    label: 'Health snapshots',
    group: 'Health',
    owner: U(),
    searchFields: [],
    columns: [
      user(),
      dt('capturedAt', 'Captured'),
      { key: 'tzOffsetMin', label: 'TZ offset', type: 'number' },
    ],
    heavy: [
      'lastNight',
      'nights',
      'sleepDebt',
      'workouts',
      'naps',
      'pattern',
      'readiness',
      'workoutHistory',
    ],
    secret: [],
    defaultSort: { field: 'capturedAt', dir: 'desc' },
    caps: { create: false, update: false, delete: true },
  },
];

// ── Lookups & query builders ─────────────────────────────────────────────────

const BY_TABLE = new Map(ADMIN_RESOURCES.map((r) => [r.table, r]));

export function getResource(table: string): AdminResource | undefined {
  return BY_TABLE.get(table);
}

/** Returns the resource or throws — callers should 404 on undefined first. */
export function requireResource(table: string): AdminResource {
  const r = BY_TABLE.get(table);
  if (!r) throw new Error(`Unknown resource: ${table}`);
  return r;
}

/**
 * The per-user WHERE fragment (binds `$uid`), or null if the table is global.
 * Mirrors the data layer's ownership predicates exactly.
 */
export function ownerWhere(owner: Owner): string | null {
  switch (owner.kind) {
    case 'user':
      return `(${owner.fields
        .map(
          (f) =>
            `(${assertIdent(f)} = $uid OR ${assertIdent(f)} = type::record('user', $uid))`,
        )
        .join(' OR ')})`;
    case 'plain':
      return `(${owner.fields.map((f) => `${assertIdent(f)} = $uid`).join(' OR ')})`;
    case 'idKey':
      return 'meta::id(id) = $uid';
    case 'idPrefix':
      return `string::starts_with(meta::id(id), $uid + '_')`;
    case 'none':
      return null;
  }
}

/** Build the SELECT projection: all fields minus secret (and heavy for lists),
 *  plus the JSON-safe `_key` (meta::id(id)) used for get/update/delete. */
export function buildSelect(resource: AdminResource, detail: boolean): string {
  const omit = detail
    ? resource.secret
    : [...resource.heavy, ...resource.secret];
  const omitClause = omit.length
    ? ` OMIT ${omit.map((f) => assertIdent(f)).join(', ')}`
    : '';
  return `*, meta::id(id) AS _key${omitClause}`;
}

/** Build a validated ORDER BY body. Falls back to the resource default. */
export function sortClause(
  resource: AdminResource,
  field?: string,
  dir?: string,
): string {
  const f =
    field &&
    /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field) &&
    !resource.secret.includes(field)
      ? field
      : resource.defaultSort.field;
  const d = dir === 'asc' || dir === 'desc' ? dir : resource.defaultSort.dir;
  return `${f} ${d.toUpperCase()}`;
}

/** Build the search WHERE body (binds `$q` lowercased), or null. */
export function searchClause(
  resource: AdminResource,
  q?: string,
): string | null {
  if (!q || !resource.searchFields.length) return null;
  return `(${resource.searchFields
    .map((f) => `string::contains(string::lowercase(${assertIdent(f)}), $q)`)
    .join(' OR ')})`;
}

// ── Metadata projection (what the web fetches from GET /meta) ─────────────────

export interface ResourceMeta {
  table: string;
  label: string;
  group: string;
  columns: ColumnDef[];
  searchable: boolean;
  userScoped: boolean;
  defaultSort: { field: string; dir: 'asc' | 'desc' };
  caps: ResourceCaps;
}

export function toMeta(resource: AdminResource): ResourceMeta {
  return {
    table: resource.table,
    label: resource.label,
    group: resource.group,
    columns: resource.columns,
    searchable: resource.searchFields.length > 0,
    userScoped: resource.owner.kind !== 'none',
    defaultSort: resource.defaultSort,
    caps: resource.caps,
  };
}

export const ADMIN_RESOURCE_META: ResourceMeta[] = ADMIN_RESOURCES.map(toMeta);
