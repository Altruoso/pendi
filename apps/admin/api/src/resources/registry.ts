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
  | 'user';

export interface ColumnDef {
  key: string;
  label: string;
  type?: ColumnType;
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
    table: 'day_copy',
    label: 'Cached day plans',
    group: 'Profile & Planning',
    owner: U(),
    searchFields: ['date'],
    columns: [user(), { key: 'date', label: 'Date' }],
    heavy: ['plan'],
    secret: [],
    defaultSort: { field: 'date', dir: 'desc' },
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
      { key: 'circle', label: 'Circle' },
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
      { key: 'circle', label: 'Circle' },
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
      { key: 'circle', label: 'Circle' },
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
      { key: 'feedId', label: 'Feed' },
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
      { key: 'feedId', label: 'Feed' },
      { key: 'folderId', label: 'Folder' },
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
