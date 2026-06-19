export type ColumnType =
	| 'text'
	| 'number'
	| 'datetime'
	| 'boolean'
	| 'badge'
	| 'badges'
	| 'json'
	| 'id'
	| 'user';

export interface ColumnDef {
	key: string;
	label: string;
	type?: ColumnType;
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
	signals: {
		unverifiedUsers: number;
		noProfileUsers: number;
		inactiveUsers: number;
		feedsErroring: number;
		stuckInvites: number;
		remindersOverdue: number;
		erroringFeeds: Array<{ id: string; title: string; url: string; lastError: string }>;
	};
}

export interface UserSignal {
	key: string;
	label: string;
	severity: 'info' | 'warning';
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
	};
	profile: Row | null;
	counts: Record<string, number>;
	signals: UserSignal[];
}

export interface ListParams {
	page?: number;
	pageSize?: number;
	q?: string;
	sort?: string;
	dir?: 'asc' | 'desc';
	userId?: string;
	filterField?: string;
	filterValue?: string;
}
