import { ADMIN_API_URL } from './config';
import { getToken, clearToken } from './token';
import type {
	AiUsageOverview,
	ListParams,
	ListResult,
	Overview,
	ResourceMeta,
	Row,
	SubscriptionListParams,
	SubscriptionRow,
	UserDetail
} from './types';
import type {
	AccessCode,
	AdminEvent,
	BillingConfig,
	BillingProviderKind,
	LimitsConfig,
	StorePlatform,
	SubStatus,
	SubscriptionRecord,
	SubTier,
	UserTimelineEntry,
	UserTimelineView
} from '@pendi/types';

/** The community/support Discord config singleton. */
export interface DiscordConfig {
	id: string;
	discordUrl?: string;
	enabled: boolean;
	updatedAt: string;
	updatedBy?: string;
}

/**
 * The static-asset cache epoch singleton.
 *
 * `version` is absent until the epoch has ever been bumped — which is a real
 * state, not a missing one: the app then stamps nothing onto its asset urls.
 */
export interface AssetCacheRow {
	id: string;
	version?: number;
	enabled: boolean;
	updatedAt: string;
	updatedBy?: string;
}

/** Which illustration kit the signed-out welcome screen uses. */
export type WelcomeKit = 'retro-warm' | 'pendulum';

/** The brand/appearance config singleton. */
export interface BrandConfig {
	id: string;
	welcomeKit?: WelcomeKit;
	enabled: boolean;
	updatedAt: string;
	updatedBy?: string;
}

// ── Model hub (LLM provider/model routing + usage metrics) ───────────────────

export interface LlmRouteOverride {
	provider: string;
	model: string;
}
export interface LlmProviderStatus {
	configured: boolean;
	model: string;
	/** Curated selectable models (first = default); absent on old snapshots. */
	models?: string[];
}
export interface LlmHubStatus {
	providers: Record<string, LlmProviderStatus>;
	features: string[];
	featureProviders?: Record<string, string[]>;
	defaults: Record<string, LlmRouteOverride>;
	updatedAt: string;
}
export interface LlmMetricSummary {
	feature: string;
	provider: string;
	model: string;
	calls: number;
	ok: number;
	errors: number;
	avgLatencyMs: number;
	inTokens: number;
	outTokens: number;
}
export interface LlmMetrics {
	totals: {
		calls: number;
		ok: number;
		errors: number;
		successRate: number;
		avgLatencyMs: number;
		inTokens: number;
		outTokens: number;
	};
	rows: LlmMetricSummary[];
	series: { day: string; n: number }[];
	days: number;
}
export interface LlmOverview {
	status: LlmHubStatus | null;
	features: string[];
	providers: string[];
	/** Providers selectable per feature (chat needs an Anthropic-Messages-capable
	 *  provider); falls back to all providers for features without an entry. */
	featureProviders: Record<string, string[]>;
	overrides: Record<string, LlmRouteOverride>;
	/** Admin-set global default route (null = env defaults). */
	defaultRoute: LlmRouteOverride | null;
	metrics: LlmMetrics;
}

// ── Billing / paywall (pricing, token limits, access codes, support) ─────────

export type {
	AccessCode,
	BillingConfig,
	LimitsConfig,
	SubscriptionRecord,
	SubTier,
	SubStatus,
	UserTimelineEntry,
	UserTimelineView
};

/** The per-user support view (subscription + usage rollup — no message content). */
export interface UserBillingView {
	user: { id: string; email: string; name: string };
	subscription: SubscriptionRecord | null;
	usage: {
		tier: SubTier;
		status: SubStatus | null;
		aiEntitled: boolean;
		tokenBudget: number | null;
		periodDays: number;
		burstPerMinute: number;
		tokensThisPeriod: number;
		tokensToday: number;
		day: string;
		sinceDay: string;
	};
	flags: {
		trialConsumed: boolean;
		abuse: boolean;
		tombstoned: boolean;
		tombstoneStatus: string | null;
		/** On the runtime sandbox allowlist — sandbox store receipts may grant
		 *  entitlement in production for this user (QA escape hatch). */
		sandboxTester: boolean;
	};
	/** The identity's ONE free-trial window (one trial per canonical email, ever). */
	trial: {
		used: boolean;
		consumedAt: string | null;
		eligible: boolean;
	} | null;
}

/** The operator-attention billing dashboard (mirrors the admin API's
 *  BillingAlertsView — derived at read time except `orphaned`). */
export interface BillingAlertsView {
	generatedAt: string;
	duplicates: Array<{
		userId: string;
		email: string;
		name: string;
		sources: Partial<
			Record<
				BillingProviderKind,
				{ status: SubStatus | null; store: string | null; multiStore: boolean }
			>
		>;
		webCancelable: boolean;
		updatedAt: string | null;
	}>;
	storeSubOnBlock: Array<{
		userId: string;
		email: string;
		name: string;
		tombstoneStatus: string;
		rcStatus: SubStatus;
		store: string | null;
		expiresAt: string | null;
	}>;
	stuckTombstones: Array<{
		userId: string;
		status: string;
		provider: string | null;
		attempts: number;
		lastError: string | null;
		hadProviders: BillingProviderKind[];
		createdAt: string | null;
		updatedAt: string | null;
	}>;
	orphaned: Array<{
		id: string;
		kind: string;
		provider: string | null;
		eventId: string | null;
		detail: string | null;
		at: string | null;
		acknowledgedAt: string | null;
		acknowledgedBy: string | null;
	}>;
	config: {
		rcWebhookAuth: boolean;
		storeProductIds: Partial<Record<StorePlatform, boolean>>;
	};
	/** Per-provider webhook delivery health, keyed by provider id (never
	 *  per-provider fields). `lastWebhookAt` is the most recent webhook received
	 *  (even a TEST) — the "is the delivery pipe alive" signal; `stale` is true
	 *  when the provider has live paid subs but has gone silent past the window. */
	webhooks: Array<{
		provider: BillingProviderKind;
		lastWebhookAt: string | null;
		stale: boolean;
	}>;
	/** True when a section's bounded scan hit its LIMIT — the list may be
	 *  incomplete, so the page says "showing the first N". */
	truncated: {
		duplicates: boolean;
		storeSubOnBlock: boolean;
		stuckTombstones: boolean;
	};
}

/** Body for issuing a new access/discount code. */
export interface CreateCodeInput {
	code?: string;
	kind: AccessCode['kind'];
	value?: number;
	maxRedemptions?: number;
	expiresAt?: string;
	note?: string;
}

export class AdminApiError extends Error {
	status: number;
	/** Machine-readable error code from the JSON body (e.g.
	 *  STORE_CANCEL_UNAVAILABLE) — match on THIS, never on a bare status. */
	code?: string;
	constructor(status: number, message: string, code?: string) {
		super(message);
		this.status = status;
		this.code = code;
		this.name = 'AdminApiError';
	}
}

function qs(params: Record<string, unknown>): string {
	const u = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
	}
	const s = u.toString();
	return s ? `?${s}` : '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	const token = getToken();
	const res = await fetch(`${ADMIN_API_URL}${path}`, {
		...init,
		headers: {
			'Content-Type': 'application/json',
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...(init.headers ?? {})
		}
	});

	if (res.status === 401) {
		// Session is gone — bounce to login.
		clearToken();
		if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
			window.location.href = '/login';
		}
		throw new AdminApiError(401, 'Session expired');
	}
	if (!res.ok) {
		let msg = `Request failed (${res.status})`;
		let code: string | undefined;
		try {
			const body = await res.json();
			const m = (body as { message?: unknown })?.message;
			if (Array.isArray(m)) msg = m.join(', ');
			else if (typeof m === 'string') msg = m;
			const c = (body as { code?: unknown })?.code;
			if (typeof c === 'string') code = c;
		} catch {
			/* non-JSON error body */
		}
		throw new AdminApiError(res.status, msg, code);
	}
	if (res.status === 204) return undefined as T;
	// A NestJS controller that returns null/undefined (e.g. an unset config
	// singleton like the Discord URL) replies 200 with an EMPTY body — which
	// res.json() would choke on as "Unexpected end of JSON input". Treat an
	// empty 2xx body as null so those endpoints resolve cleanly.
	const text = await res.text();
	return (text ? JSON.parse(text) : null) as T;
}

/**
 * Subscribe to the admin live-updates SSE stream (`GET /realtime/events`).
 * Yields AdminEvent refresh cues. Uses `fetch` (not raw EventSource) so it can
 * carry the bearer token — same approach as the product client. The caller
 * passes an AbortSignal to stop it; the live store owns reconnect/backoff.
 */
export async function* subscribeAdminEvents(signal: AbortSignal): AsyncGenerator<AdminEvent> {
	const token = getToken();
	const res = await fetch(`${ADMIN_API_URL}/realtime/events`, {
		headers: {
			accept: 'text/event-stream',
			...(token ? { Authorization: `Bearer ${token}` } : {})
		},
		signal
	});
	if (res.status === 401) {
		clearToken();
		if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
			window.location.href = '/login';
		}
		throw new AdminApiError(401, 'Session expired');
	}
	if (!res.ok || !res.body) throw new AdminApiError(res.status, 'Live stream failed');

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			// SSE frames are separated by a blank line.
			let sep = buffer.indexOf('\n\n');
			while (sep !== -1) {
				const frame = buffer.slice(0, sep);
				buffer = buffer.slice(sep + 2);
				const evt = parseSseFrame(frame);
				if (evt) yield evt;
				sep = buffer.indexOf('\n\n');
			}
		}
	} finally {
		reader.cancel().catch(() => {});
	}
}

/** Parse one SSE frame into an AdminEvent, or null (heartbeat / malformed). */
function parseSseFrame(raw: string): AdminEvent | null {
	let type = '';
	let data = '';
	for (const line of raw.split('\n')) {
		if (line.startsWith(':')) continue; // heartbeat comment
		if (line.startsWith('event:')) type = line.slice(6).trim();
		else if (line.startsWith('data:')) data += line.slice(5).trim();
	}
	if (!type) return null;
	let payload: Record<string, unknown> = {};
	if (data) {
		try {
			payload = JSON.parse(data) as Record<string, unknown>;
		} catch {
			return null;
		}
	}
	// The store only reads `type`; the server is the source of truth for shape.
	return { type, ...payload } as AdminEvent;
}

const keyParam = (key: unknown) => qs({ key: JSON.stringify(key) });

export const adminApi = {
	// Metadata + analytics
	meta: () => request<ResourceMeta[]>('/meta'),
	overview: () => request<Overview>('/overview'),

	// Generic resources
	list: (table: string, params: ListParams = {}) =>
		request<ListResult>(`/resources/${table}${qs(params as Record<string, unknown>)}`),
	getRecord: (table: string, key: unknown) =>
		request<Row>(`/resources/${table}/item${keyParam(key)}`),
	createRecord: (table: string, body: unknown) =>
		request<Row>(`/resources/${table}`, { method: 'POST', body: JSON.stringify(body) }),
	updateRecord: (table: string, key: unknown, body: unknown) =>
		request<Row>(`/resources/${table}/item${keyParam(key)}`, {
			method: 'PATCH',
			body: JSON.stringify(body)
		}),
	deleteRecord: (table: string, key: unknown) =>
		request<{ ok: true }>(`/resources/${table}/item${keyParam(key)}`, { method: 'DELETE' }),

	// Users
	users: (params: ListParams = {}) =>
		request<ListResult & { sortable?: string[] }>(`/users${qs(params as Record<string, unknown>)}`),
	user: (id: string) => request<UserDetail>(`/users/${encodeURIComponent(id)}`),
	resolveUsers: (ids: string[]) =>
		request<Record<string, { email: string; name: string; image?: string }>>('/users/resolve', {
			method: 'POST',
			body: JSON.stringify({ ids })
		}),
	verifyEmail: (id: string) =>
		request<{ ok: true }>(`/users/${encodeURIComponent(id)}/verify-email`, { method: 'POST' }),
	revokeSessions: (id: string) =>
		request<{ ok: true; revoked: number }>(`/users/${encodeURIComponent(id)}/revoke-sessions`, {
			method: 'POST'
		}),
	purgeUser: (id: string) =>
		request<{ ok: true }>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
	banUser: (id: string, reason?: string) =>
		request<{ ok: true }>(`/users/${encodeURIComponent(id)}/ban`, {
			method: 'POST',
			body: JSON.stringify({ reason })
		}),
	unbanUser: (id: string) =>
		request<{ ok: true }>(`/users/${encodeURIComponent(id)}/unban`, { method: 'POST' }),

	// Moderation (reports queue)
	reports: (params: { status?: string; page?: number; pageSize?: number; q?: string } = {}) =>
		request<ListResult>(`/moderation/reports${qs(params as Record<string, unknown>)}`),
	resolveReport: (
		id: string,
		body: { note?: string; deleteMessage?: boolean; banUser?: boolean }
	) =>
		request<{ ok: true }>(`/moderation/reports/${encodeURIComponent(id)}/resolve`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),
	dismissReport: (id: string, body: { note?: string } = {}) =>
		request<{ ok: true }>(`/moderation/reports/${encodeURIComponent(id)}/dismiss`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),

	// Audit
	audit: (
		params: {
			page?: number;
			pageSize?: number;
			entity?: string;
			adminEmail?: string;
			action?: string;
			q?: string;
		} = {}
	) => request<ListResult>(`/audit${qs(params as Record<string, unknown>)}`),

	// App settings — the community Discord invite URL
	getDiscord: () => request<DiscordConfig | null>('/settings/discord'),
	setDiscord: (url: string, enabled: boolean) =>
		request<DiscordConfig>('/settings/discord', {
			method: 'PUT',
			body: JSON.stringify({ url, enabled })
		}),
	deleteDiscord: () => request<{ ok: true }>('/settings/discord', { method: 'DELETE' }),

	// App settings — the static-asset cache epoch ("make browsers re-fetch")
	getAssets: () => request<AssetCacheRow | null>('/settings/assets'),
	/** Bump the epoch. No body: the server picks the next number, so an admin
	 *  cannot accidentally reuse one that clients already hold.
	 *
	 *  `version` is required on the way back, unlike on a read: a bump that
	 *  answers 200 is a bump that wrote one, so the console can show the number
	 *  instead of a "v?" fallback for a case that cannot happen. */
	bustAssets: () =>
		request<AssetCacheRow & { version: number }>('/settings/assets/bust', { method: 'POST' }),

	// App settings — the welcome-screen illustration kit
	getBrand: () => request<BrandConfig | null>('/settings/brand'),
	setBrand: (welcomeKit: WelcomeKit) =>
		request<BrandConfig>('/settings/brand', {
			method: 'PUT',
			body: JSON.stringify({ welcomeKit })
		}),

	// Model hub — per-feature provider/model routing + usage metrics
	llmOverview: (days?: number) => request<LlmOverview>(`/llm/overview${qs({ days })}`),
	setLlmRoutes: (
		features: Record<string, LlmRouteOverride>,
		defaultRoute: LlmRouteOverride | null = null
	) =>
		request<unknown>('/llm/routes', {
			method: 'PUT',
			body: JSON.stringify({ features, defaultRoute })
		}),

	// Billing — pricing, per-tier token limits, access codes, per-user support
	getPricing: () => request<BillingConfig>('/billing/pricing'),
	// The pricing PUT never carries sandboxUserIds — that field is managed
	// exclusively by setSandboxTester (the server strips it defensively too).
	setPricing: (body: Omit<BillingConfig, 'sandboxUserIds'>) =>
		request<BillingConfig>('/billing/pricing', { method: 'PUT', body: JSON.stringify(body) }),
	// Env-seeded product-id defaults (read-only): the pricing editor shows these
	// as the per-platform fallback and each field's reset restores them.
	getProductDefaults: () =>
		request<{ dodo?: string; ios?: string; android?: string }>('/billing/pricing/defaults'),
	getLimits: () => request<LimitsConfig>('/billing/limits'),
	setLimits: (body: LimitsConfig) =>
		request<LimitsConfig>('/billing/limits', { method: 'PUT', body: JSON.stringify(body) }),
	listCodes: () => request<AccessCode[]>('/billing/codes'),
	createCode: (body: CreateCodeInput) =>
		request<AccessCode>('/billing/codes', { method: 'POST', body: JSON.stringify(body) }),
	revokeCode: (id: string) =>
		request<AccessCode>(`/billing/codes/${encodeURIComponent(id)}/revoke`, { method: 'POST' }),
	// Subscriber roster + instance-wide token metering
	listSubscriptions: (params: SubscriptionListParams = {}) =>
		request<ListResult<SubscriptionRow> & { sortable?: string[] }>(
			`/billing/subscriptions${qs(params as Record<string, unknown>)}`
		),
	aiUsage: (days?: number, top?: number) =>
		request<AiUsageOverview>(`/billing/usage${qs({ days, top })}`),
	/** Read view — accepts a user id OR an email. */
	userBilling: (idOrEmail: string) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(idOrEmail)}`),
	/** Normalized per-user event history (#131) — accepts a user id OR an email. */
	userTimeline: (idOrEmail: string, opts: { limit?: number; before?: string } = {}) =>
		request<UserTimelineView>(
			`/billing/users/${encodeURIComponent(idOrEmail)}/timeline${qs({
				limit: opts.limit,
				before: opts.before
			})}`
		),
	grantComp: (id: string, body: { kind?: string; days?: number; note?: string }) =>
		request<SubscriptionRecord | null>(`/billing/users/${encodeURIComponent(id)}/comp`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),
	revokeComp: (id: string) =>
		request<SubscriptionRecord | null>(`/billing/users/${encodeURIComponent(id)}/comp/revoke`, {
			method: 'POST'
		}),
	addBillingNote: (id: string, note: string) =>
		request<{ ok: true }>(`/billing/users/${encodeURIComponent(id)}/note`, {
			method: 'POST',
			body: JSON.stringify({ note })
		}),
	// Subscription actions — each returns the refreshed per-user billing view.
	disableAi: (id: string) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/disable`, {
			method: 'POST'
		}),
	cancelSub: (id: string, mode: 'immediate' | 'period_end') =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/cancel`, {
			method: 'POST',
			body: JSON.stringify({ mode })
		}),
	refundSub: (id: string, body: { amount?: number; reason?: string }) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/refund`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),
	blockUser: (id: string, body: { banAccount?: boolean; reason?: string }) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/block`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),
	unblockUser: (id: string, body: { unban?: boolean } = {}) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/unblock`, {
			method: 'POST',
			body: JSON.stringify(body)
		}),
	resyncProvider: (id: string, provider: 'dodo' | 'rc') =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/resync`, {
			method: 'POST',
			body: JSON.stringify({ provider })
		}),
	resetTrial: (id: string) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/reset-trial`, {
			method: 'POST'
		}),
	setSandboxTester: (id: string, allowed: boolean) =>
		request<UserBillingView>(`/billing/users/${encodeURIComponent(id)}/sandbox`, {
			method: 'POST',
			body: JSON.stringify({ allowed })
		}),
	// Operator-attention billing alerts (duplicates / store-on-block / stuck
	// tombstones / orphaned revocations / config health)
	billingAlerts: () => request<BillingAlertsView>('/billing/alerts'),
	ackBillingAlert: (id: string) =>
		request<{ ok: true }>(`/billing/alerts/${encodeURIComponent(id)}/ack`, { method: 'POST' })
};
