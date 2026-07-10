export type ColumnType =
	| 'text'
	| 'number'
	| 'datetime'
	| 'boolean'
	| 'badge'
	| 'badges'
	| 'json'
	| 'id'
	| 'user'
	| 'ref';

export interface ColumnDef {
	key: string;
	label: string;
	type?: ColumnType;
	/** For `type:'ref'` — the table the id in this column points at. */
	ref?: string;
	/** false ⇒ don't offer a sort header (the API would silently ignore it). */
	sortable?: boolean;
}

export interface ResourceCaps {
	create: boolean;
	update: boolean;
	delete: boolean;
}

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

export type Row = Record<string, unknown> & { id?: string; _key?: unknown };

export interface ListResult<T = Row> {
	rows: T[];
	total: number;
	page: number;
	pageSize: number;
	pageCount: number;
}

export interface Slice {
	label: string;
	value: number;
}
export interface SeriesPoint {
	day: string;
	n: number;
}

export interface Overview {
	generatedAt: string;
	kpis: {
		totalUsers: number;
		verifiedUsers: number;
		verifiedPct: number;
		newUsers7d: number;
		newUsers30d: number;
		dau: number;
		wau: number;
		mau: number;
		totalCircles: number;
		totalFeeds: number;
		totalPursuits: number;
		totalTodos: number;
		totalChat: number;
	};
	funnel: Slice[];
	series: {
		signups: SeriesPoint[];
		activeSessions: SeriesPoint[];
		chatMessages: SeriesPoint[];
		focusSessions: SeriesPoint[];
	};
	distributions: {
		pursuitByStatus: Slice[];
		todoByStatus: Slice[];
		mediaByKind: Slice[];
		inviteByStatus: Slice[];
		circleMembership: Slice[];
	};
	/** Point-in-time billing rollup (isSourceActive fold over every record). */
	billing: {
		activeWeb: number;
		activeStore: number;
		activeComp: number;
		inGrace: number;
		duplicates: number;
	};
	signals: {
		unverifiedUsers: number;
		noProfileUsers: number;
		inactiveUsers: number;
		feedsErroring: number;
		stuckInvites: number;
		remindersOverdue: number;
		erroringFeeds: Array<{ id: string; title: string; url: string; lastError: string }>;
		duplicateBilling: number;
		tombstonesStuck: number;
	};
}

export interface UserSignal {
	key: string;
	label: string;
	severity: 'info' | 'warning';
}

/** A linked auth provider (Better Auth account row, read-only). */
export interface ProviderLink {
	providerId: string;
	accountId: string;
	linkedAt?: string | null;
}

export interface UserDetail {
	user: Row & {
		id: string;
		email?: string;
		name?: string;
		emailVerified?: boolean;
		createdAt?: string;
		lastSeenAt?: string | null;
		sessions?: number;
		hasAvatar?: boolean;
		banned?: boolean;
		bannedReason?: string | null;
		providers?: ProviderLink[];
	};
	profile: Row | null;
	counts: Record<string, number>;
	signals: UserSignal[];
}

export type UserListFilter = 'unverified' | 'onboarding' | 'inactive' | 'banned';

export interface ListParams {
	page?: number;
	pageSize?: number;
	q?: string;
	sort?: string;
	dir?: 'asc' | 'desc';
	userId?: string;
	filterField?: string;
	filterValue?: string;
	/** Users list only — the Overview signal deep-link filters. */
	filter?: UserListFilter | '';
	/** Users list only — subscription tier + billing-provider slot filters. */
	tier?: SubTier | '';
	provider?: 'dodo' | 'rc' | '';
}

// ── Billing roster / metering ────────────────────────────────────────────────

export type SubTier = 'free' | 'trial' | 'paid' | 'comp';
export type SubStatus =
	| 'trialing'
	| 'active'
	| 'grace'
	| 'paused'
	| 'refunded'
	| 'disputed'
	| 'canceled'
	| 'expired';
export type SubSource = 'dodo' | 'rc' | 'comp';

export interface SubscriptionSummary {
	activeSource: SubSource | null;
	displayStatus: SubStatus | null;
	effectiveTier: SubTier;
	aiEntitledNow: boolean;
}

export interface SubscriptionRow extends Row {
	id: string;
	tier?: SubTier;
	aiEntitled?: boolean;
	managementPlatform?: string;
	updatedAt?: string;
	holder: { email: string; name: string; image?: string };
	summary: SubscriptionSummary;
	/** True when the stored tier/aiEntitled disagree with the point-in-time
	 *  summary (stale between reconcile crons) — display-only. */
	drift: boolean;
}

export interface SubscriptionListParams {
	page?: number;
	pageSize?: number;
	q?: string;
	tier?: SubTier | '';
	status?: SubStatus | '';
	source?: SubSource | '';
	/** 'duplicate' narrows to accounts where BOTH billing methods are live. */
	flag?: 'duplicate' | '';
	sort?: string;
	dir?: 'asc' | 'desc';
}

export interface AiUsageOverview {
	days: number;
	sinceDay: string;
	totalTokens: number;
	daily: Array<{ day: string; tokens: number }>;
	topUsers: Array<{ user: string; tokens: number; email: string; name: string }>;
}
