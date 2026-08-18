import { z } from "zod";
import {
  CalendarFeedResponse,
  PlanConflictDecision,
  type SavePlanConflictDecisionRequest,
  CalendarSource,
  CalendarSourceList,
  CalendarSyncResult,
  ExternalEvent,
  type CreateCalendarSourceRequest,
  type ImportCalendarFileRequest,
  type UpdateCalendarSourceRequest,
  AssessPlanResponse,
  AvatarUrlResponse,
  BalanceDay,
  BalanceReflectionResponse,
  CardImageRef,
  type CreateCardImageRequest,
  ChatCapabilities,
  ChatCommitRequest,
  type ChatLookupResult,
  ChatCommitResult,
  ChatMessage,
  ChatStreamEvent,
  RealtimeEvent,
  ConversationSummary,
  Message,
  MessagePage,
  ClipFeedResponse,
  ClipCategoriesResponse,
  type ClipFeedMode,
  type ClipKind,
  type ClipTrackRequest,
  SendMessageRequest,
  type PresignUploadRequest,
  EmojiCatalog,
  LibraryItem,
  LibraryPresignResponse,
  LIBRARY_TREE_BLOB_MIME,
  type AddReactionRequest,
  type CreateLibraryItemRequest,
  type LibraryItemKind,
  type LibraryPresignRequest,
  type SaveTreeInput,
  type SaveMediaInput,
  type SaveClipToLibraryRequest,
  type SaveEmojiToLibraryRequest,
  ClassifyGameResponse,
  EnrichAmenityResponse,
  ExamPlan,
  ExamSuggestion,
  FinishPushResponse,
  Pursuit,
  PursuitSuggestionsResponse,
  Project,
  ProjectDetail,
  ProjectCadence,
  ProjectListItem,
  ProjectMembersDetail,
  ProjectStep,
  ProgressEvent,
  TimeSlice,
  type CreateProjectCadenceRequest,
  type CreateTimeSliceRequest,
  type RecordProgressRequest,
  type UpdateProjectCadenceRequest,
  type UpdateTimeSliceRequest,
  type AddProjectMembersRequest,
  type AssignProjectStepRequest,
  type CreateProjectRequest,
  type CreateProjectStepRequest,
  type LogProjectStepRequest,
  type ReorderProjectStepsRequest,
  type ReorderProjectsRequest,
  type UpdateProjectMemberRequest,
  type UpdateProjectRequest,
  type UpdateProjectStepRequest,
  Rhythm,
  RhythmSuggestionsResponse,
  type CreateRhythmRequest,
  type UpdateRhythmRequest,
  FeedItem,
  FeedSubscription,
  ReaderFolder,
  ReaderState,
  type CreateReaderFolderRequest,
  type SubscribeFeedRequest,
  FriendEdge,
  BlockedUser,
  type CreateReportRequest,
  CircleAvailability,
  Meetup,
  MutualFreeWindow,
  AvailabilityMark,
  SavedAvailabilityMark,
  SaveAvailabilityMarkRequest,
  Circle,
  IncomingInvite,
  InviteResults,
  Hangout,
  AvailabilityWindow,
  AvailabilityGrant,
  FreeGap,
  type AvailabilityWindowInput,
  type AddAvailabilityGrantRequest,
  type CreateCircleRequest,
  type CreateHangoutRequest,
  TrackerComparison,
  ComparisonSeriesResponse,
  type AcceptComparisonRequest,
  type BindComparisonTrackerRequest,
  type CreateComparisonRequest,
  type InviteToComparisonRequest,
  type UpdateComparisonRequest,
  MediaComparison,
  MediaComparisonProgressResponse,
  MediaCompanionsResponse,
  type AcceptMediaComparisonRequest,
  type BindMediaComparisonRequest,
  type CreateMediaComparisonRequest,
  type UpdateMediaComparisonRequest,
  DashboardState,
  FeedRecommendation,
  FocusSession,
  GeneratedDayPlan,
  MediaDetail,
  MediaRelease,
  MediaSearchResponse,
  OnboardingProfile,
  PlacesAutocompleteResponse,
  PlaceDetails,
  PresignedUpload,
  WeatherSummary,
  Reminder,
  MyStory,
  StoryFeed,
  StoryPresignResponse,
  StorySlide,
  type CreateStoryPresignRequest,
  type FinalizeStoryRequest,
  InAppNotification,
  MediaConfig,
  NotificationPrefs,
  type UpdateNotificationPrefsRequest,
  NotificationQuietHours,
  NotificationQuietHoursState,
  SupportConfig,
  AssetConfig,
  BrandConfig,
  VapidKeyResponse,
  type RegisterDeviceRequest,
  type UnregisterDeviceRequest,
  SuggestResponse,
  GenerateMotivationResponse,
  Todo,
  TrackedMedia,
  CoverOptionsResponse,
  type SetCoverRequest,
  type ConfirmExamPlanRequest,
  type ConnectivityMode,
  type CreateExamPlanRequest,
  type UpdateExamPlanRequest,
  type CreatePursuitRequest,
  type CreateReminderRequest,
  type CreateTodoRequest,
  type FinishPushRequest,
  HealthSnapshot,
  type LogPursuitProgressRequest,
  type MediaKind,
  type ProfileQuotas,
  CycleActuals,
  type LogCycleActualsRequest,
  JournalEntry,
  type SaveJournalRequest,
  type UpdateJournalRequest,
  Tracker,
  TrackerGroup,
  localDayISO,
  type CreateTrackerRequest,
  type UpdateTrackerRequest,
  type IngestTrackerRequest,
  type CreateTrackerGroupRequest,
  type UpdateTrackerGroupRequest,
  type MarkActivityRequest,
  type TrackerSignalDef,
  type TrackerSystem,
  type PromotePursuitRequest,
  type ReorderPursuitsRequest,
  type ProposeMeetupRequest,
  type RecordFocusRequest,
  type SaveOverrideRequest,
  type ScheduleUpdateRequest,
  type ScheduleVersion,
  type SuggestKind,
  type TrackMediaRequest,
  type UpdatePursuitRequest,
  type UpdateTodoRequest,
  type UpdateTrackedRequest,
  SuggestProjectPlanRequest,
  SuggestProjectPlanResponse,
  ProjectInvite,
  ProjectHandoff,
  EntitlementDTO,
  PublicBillingConfig,
  UsageSummary,
  LiveFocusSession,
  StopFocusResponse,
  type StartFocusRequest,
  type StopFocusRequest,
  type UpdateLiveFocusRequest,
  LogTrackerResponse,
  type LogTrackerRequest,
  IntegrationLink,
  IntegrationLinkRequestInfo,
  IntegrationLookupResponse,
  type ApproveIntegrationLinkRequest,
  type ChatPlatformKind,
} from "@pendi/types";

/** Body for sending a DM or circle message (text and/or attachments + replies).
 *  The input shape of the shared wire schema, so client and server can't drift. */
export type SendMessageBody = z.input<typeof SendMessageRequest>;

/** Drop empty fields so the wire body stays minimal. */
function sendPayload(b: SendMessageBody): Record<string, unknown> {
  return {
    ...(b.text ? { text: b.text } : {}),
    ...(b.attachments?.length ? { attachments: b.attachments } : {}),
    ...(b.replyToIds?.length ? { replyToIds: b.replyToIds } : {}),
    ...(b.clientMsgId ? { clientMsgId: b.clientMsgId } : {}),
  };
}

export type { ConnectivityMode } from "@pendi/types";

/** 402 body code — the hosted user isn't AI-entitled. The client maps this to a
 *  warm upsell CTA, never a raw "unavailable". Mirrors the API's constant. */
export const AI_ENTITLEMENT_REQUIRED = "AI_ENTITLEMENT_REQUIRED";
/** 429 body code — an entitled user is over their token budget / burst cap. The
 *  client maps this to a warm "limit reached, resets in N" state — NEVER an
 *  upsell (upselling an already-paying user is wrong). Mirrors the API's constant. */
export const AI_QUOTA_EXCEEDED = "AI_QUOTA_EXCEEDED";

/**
 * Thrown by hosted-AI calls the paywall/quota layer rejects (HTTP 402/429).
 * Callers branch on `code` — an entitlement miss becomes an upsell affordance,
 * a quota miss becomes a warm resets-soon notice. Accelerators that already have
 * a deterministic fallback (motivation lines, "more ideas", the re-tune judge)
 * swallow it and degrade instead (AI is a feature, never a gate).
 */
export class PendiAiError extends Error {
  readonly code: typeof AI_ENTITLEMENT_REQUIRED | typeof AI_QUOTA_EXCEEDED;
  readonly status: number;
  /** Rolling usage summary, present on a quota (429) rejection when known. */
  readonly usage?: UsageSummary;
  constructor(
    code: typeof AI_ENTITLEMENT_REQUIRED | typeof AI_QUOTA_EXCEEDED,
    status: number,
    message: string,
    usage?: UsageSummary,
  ) {
    super(message);
    this.name = "PendiAiError";
    this.code = code;
    this.status = status;
    this.usage = usage;
  }
  /** The hosted user needs an active subscription (402) → upsell. */
  get isEntitlement(): boolean {
    return this.code === AI_ENTITLEMENT_REQUIRED;
  }
  /** An entitled user hit their limit (429) → warm resets-soon, never upsell. */
  get isQuota(): boolean {
    return this.code === AI_QUOTA_EXCEEDED;
  }
}

/**
 * Thrown for any non-OK Pendi API response that isn't a typed AI-gate error
 * (see {@link PendiAiError}). Carries the HTTP `status` plus the server body's
 * `code`/`message` (when the body was JSON), so callers can branch on specific
 * failures — e.g. the 409 `IAP_ACCOUNT_MISMATCH` from `POST /billing/iap/validate`
 * — instead of string-matching. The thrown message keeps the familiar
 * "Pendi API <status> <statusText> for <path>…" text.
 */
export class PendiApiError extends Error {
  /** The HTTP status code of the failed response. */
  readonly status: number;
  /** Machine-readable error code from the JSON body (e.g. IAP_ACCOUNT_MISMATCH). */
  readonly code?: string;
  /** The server's human-readable reason (the JSON body's `message`), when present. */
  readonly detail?: string;
  constructor(
    status: number,
    message: string,
    opts: { code?: string; detail?: string } = {},
  ) {
    super(message);
    this.name = "PendiApiError";
    this.status = status;
    this.code = opts.code;
    this.detail = opts.detail;
  }
}

/** A bearer token, or a function that returns the current one (for dynamic auth). */
export type TokenSource = string | (() => string | undefined);

/**
 * Configuration for a {@link PendiClient}.
 *
 * The client is backend-agnostic: point `baseUrl` at the default hosted API or
 * any self-hosted instance. In BYOK / on-device modes the host app may route
 * requests locally instead — see docs/ARCHITECTURE.md.
 */
export interface PendiClientOptions {
  /** Base URL of the Pendi API (hosted or self-hosted), or a getter so the
   *  host app can re-point the client at runtime (native custom servers). */
  baseUrl: string | (() => string);
  /** Which connectivity mode this client is operating in. */
  mode?: ConnectivityMode;
  /** Bearer token (or a getter) for authenticated requests. */
  token?: TokenSource;
  /** Override the fetch implementation (e.g. Tauri's, or a test double). */
  fetch?: typeof fetch;
  /** Called when the API reports the account is suspended (403
   *  ACCOUNT_SUSPENDED) — the host app should sign the user out. */
  onSuspended?: () => void;
}

/** Minimal, typed client for the Pendi API. Responses are validated with Zod. */
export class PendiClient {
  private readonly baseUrl: string | (() => string);
  private readonly mode: ConnectivityMode;
  private readonly token?: TokenSource;
  private readonly fetchImpl: typeof fetch;
  private readonly onSuspended?: () => void;
  private suspendedFired = false;

  constructor(options: PendiClientOptions) {
    this.baseUrl = options.baseUrl;
    this.mode = options.mode ?? "hosted";
    this.token = options.token;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.onSuspended = options.onSuspended;
  }

  private currentToken(): string | undefined {
    return typeof this.token === "function" ? this.token() : this.token;
  }

  private resolveBaseUrl(): string {
    const v =
      typeof this.baseUrl === "function" ? this.baseUrl() : this.baseUrl;
    return v.replace(/\/+$/, "");
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    const token = this.currentToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("accept", "application/json");
    const res = await this.fetchImpl(`${this.resolveBaseUrl()}${path}`, {
      ...init,
      headers,
    });
    // A suspended account 403s every domain endpoint with this code — sign the
    // user out (once) so they see the suspended state instead of error spam.
    if (res.status === 403 && this.onSuspended && !this.suspendedFired) {
      try {
        const body = (await res.clone().json()) as { code?: string };
        if (body?.code === "ACCOUNT_SUSPENDED") {
          this.suspendedFired = true;
          this.onSuspended();
        }
      } catch {
        /* non-JSON 403 — ignore */
      }
    }
    return res;
  }

  /**
   * Map a 402/429 hosted-AI rejection body to a typed {@link PendiAiError}, or
   * null when the status/body isn't an AI-gate error. Shared by `json` and
   * `chatStream` so every gated route surfaces the same typed error.
   */
  private aiGateError(status: number, text: string): PendiAiError | null {
    if (status !== 402 && status !== 429) return null;
    try {
      const body = JSON.parse(text) as {
        code?: string;
        message?: string;
        usage?: unknown;
      };
      if (
        body?.code === AI_ENTITLEMENT_REQUIRED ||
        body?.code === AI_QUOTA_EXCEEDED
      ) {
        const usage = UsageSummary.safeParse(body.usage);
        return new PendiAiError(
          body.code,
          status,
          body.message ?? "Pendi AI is unavailable right now.",
          usage.success ? usage.data : undefined,
        );
      }
    } catch {
      /* non-JSON body — not an AI-gate error */
    }
    return null;
  }

  /**
   * Build the typed {@link PendiApiError} for a non-OK response: same message
   * text as before ("Pendi API <status> <statusText> for <path>: <reason>"),
   * plus `status`/`code`/`detail` parsed from the body when it's JSON (NestJS
   * puts the reason in `message` — a string or an array of validation issues —
   * and machine codes in `code`).
   */
  private apiError(res: Response, path: string, text: string): PendiApiError {
    let code: string | undefined;
    let detail: string | undefined;
    let suffix = "";
    if (text) {
      try {
        const body = JSON.parse(text) as { message?: unknown; code?: unknown };
        if (typeof body?.code === "string") code = body.code;
        const msg = body?.message;
        if (msg == null) {
          suffix = `: ${text.slice(0, 300)}`;
        } else {
          detail = typeof msg === "string" ? msg : JSON.stringify(msg);
          suffix = `: ${detail}`;
        }
      } catch {
        suffix = `: ${text.slice(0, 300)}`;
      }
    }
    return new PendiApiError(
      res.status,
      `Pendi API ${res.status} ${res.statusText} for ${path}${suffix}`,
      { code, detail },
    );
  }

  private async json(path: string, init?: RequestInit): Promise<unknown> {
    const res = await this.request(path, init);
    if (!res.ok) {
      // Read the body once, then branch: a hosted-AI 402/429 becomes a typed
      // PendiAiError the UI maps to an upsell / warm-limit state; anything else
      // becomes a PendiApiError carrying the status + the server's reason.
      let text = "";
      try {
        text = await res.text();
      } catch {
        /* body unreadable */
      }
      const gate = this.aiGateError(res.status, text);
      if (gate) throw gate;
      throw this.apiError(res, path, text);
    }
    // A nullable GET (e.g. a per-day journal with no entry yet) comes back as an
    // empty 200 body; `res.json()` throws on that ("Unexpected end of JSON input"),
    // so read text and treat an empty/blank body as `null` rather than a parse error.
    // Endpoints that return data always send a non-empty body, so this is inert there.
    const text = await res.text();
    return text.trim() ? (JSON.parse(text) as unknown) : null;
  }

  private post(path: string, body: unknown): Promise<unknown> {
    return this.json(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /** POST for endpoints that answer 204 No Content — never parses a body on
   *  success; a failure still surfaces the typed error with the body's reason. */
  private async postVoid(path: string, body: unknown): Promise<void> {
    const res = await this.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let text = "";
      try {
        text = await res.text();
      } catch {
        /* body unreadable */
      }
      throw this.apiError(res, path, text);
    }
  }

  private put(path: string, body: unknown): Promise<unknown> {
    return this.json(path, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  private patch(path: string, body: unknown): Promise<unknown> {
    return this.json(path, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /** PATCH for endpoints that answer 204 No Content — never parses a body. */
  private async patchVoid(path: string, body: unknown): Promise<void> {
    const res = await this.request(path, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for ${path}`);
    }
  }

  /** DELETE that only needs a 2xx. `allow404` treats a missing target as success
   *  (idempotent deletes). Never parses a body. */
  private async del(
    path: string,
    opts?: { allow404?: boolean },
  ): Promise<void> {
    const res = await this.request(path, { method: "DELETE" });
    if (!res.ok && !(opts?.allow404 && res.status === 404)) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for ${path}`);
    }
  }

  /**
   * Parse a Server-Sent-Events response body into validated events. Splits on
   * blank-line frame boundaries, reads `event:`/`data:`, wraps each as
   * `{ type, ...payload }` and validates against `schema` (dropping anything
   * that fails). Heartbeat comments (no `data:`) are skipped. Shared by
   * `chatStream` and `subscribeUpdates`; the caller guarantees `res.body`.
   */
  private async *sseFrames<T>(
    res: Response,
    schema: z.ZodType<T>,
  ): AsyncGenerator<T> {
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          let event = "message";
          let data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice(7).trim();
            else if (line.startsWith("data: ")) data += line.slice(6);
          }
          if (!data) continue;
          const parsed = schema.safeParse({
            type: event,
            ...(JSON.parse(data) as object),
          });
          if (parsed.success) yield parsed.data;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  /** Liveness check — resolves true if the API base URL is reachable. */
  async ping(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.resolveBaseUrl()}/`, {
        method: "GET",
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  get baseURL(): string {
    return this.resolveBaseUrl();
  }

  get connectivityMode(): ConnectivityMode {
    return this.mode;
  }

  // Accounts, sessions, email verification and password reset are handled by
  // Better Auth at `/api/auth/*`; clients use the Better Auth client for those
  // and pass the resulting bearer token here via `token`.

  // ── Profile & plans (require auth) ───────────────────────────────────────

  /** The signed-in user's onboarding profile, or null if not set up yet. */
  async getProfile(): Promise<OnboardingProfile | null> {
    const res = await this.request(`/profile`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for /profile`);
    }
    return OnboardingProfile.parse(await res.json());
  }

  /** Upsert the signed-in user's profile. */
  async saveProfile(profile: OnboardingProfile): Promise<OnboardingProfile> {
    return OnboardingProfile.parse(await this.post(`/profile`, profile));
  }

  // ── Home dashboards (the customizable widget board) ──────────────────────

  /** The signed-in user's synced dashboards, or null if none synced yet. */
  async getDashboards(): Promise<DashboardState | null> {
    const res = await this.request(`/dashboards`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for /dashboards`,
      );
    }
    // Nest serializes the controller's `null` as an EMPTY 200 body — res.json()
    // would throw, which reads as "load failed" and wrongly disables board sync
    // for the whole session (a fresh account could then never save its first row).
    const text = await res.text();
    if (!text) return null;
    const body: unknown = JSON.parse(text);
    if (body == null) return null;
    const parsed = DashboardState.safeParse(body);
    return parsed.success ? parsed.data : null;
  }

  /** Upsert the signed-in user's whole dashboards state (last write wins). */
  async saveDashboards(state: DashboardState): Promise<void> {
    const body = JSON.stringify(state);
    // Survive document teardown (the store flushes on pagehide/navigation).
    // Browsers enforce the ~64 KiB keepalive cap in UTF-8 BYTES and REJECT an
    // over-cap request outright (no fallback), so measure bytes — string
    // .length counts UTF-16 code units and undercounts multibyte text (CJK
    // board names, emoji) — and let a too-big board use a normal request.
    const keepalive = new TextEncoder().encode(body).byteLength < 60_000;
    const res = await this.request(`/dashboards`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      ...(keepalive ? { keepalive: true } : {}),
    });
    if (!res.ok) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for /dashboards`,
      );
    }
  }

  // ── Location picker (geocoding) ──────────────────────────────────────────

  /** Type-ahead location suggestions (Google Places when keyed, else Open-Meteo
   *  geocoding). `session` groups an autocomplete burst with its later
   *  `placeDetails` call for Google billing. */
  async placesAutocomplete(
    query: string,
    opts: { session?: string; region?: string; language?: string } = {},
  ): Promise<PlacesAutocompleteResponse> {
    const params = new URLSearchParams({ q: query });
    if (opts.session) params.set("session", opts.session);
    if (opts.region) params.set("region", opts.region);
    if (opts.language) params.set("lang", opts.language);
    return PlacesAutocompleteResponse.parse(
      await this.json(`/places/autocomplete?${params}`),
    );
  }

  /** Resolve a picked candidate to coordinates. Only needed for candidates that
   *  arrive without inline coords (Google). Null covers every way this can fail
   *  to produce a point — an unresolved id (the server answers an empty body)
   *  and a failed request alike — because a picker that cannot place one
   *  candidate should fall back to the others rather than throw. What is unique
   *  here is the BLANKET catch: this is the only nullable read that turns any
   *  non-OK into `null`. Others swallow the statuses they name and surface the
   *  rest — `getAvatarUrl` hides a 403 exactly as it hides a 404 — so read the
   *  one you are calling rather than assuming a rejection is the only way it
   *  reports a failure (see {@link getTracker}). */
  async placeDetails(
    id: string,
    opts: { session?: string; language?: string } = {},
  ): Promise<PlaceDetails | null> {
    const params = new URLSearchParams({ id });
    if (opts.session) params.set("session", opts.session);
    if (opts.language) params.set("lang", opts.language);
    const res = await this.request(`/places/details?${params}`, {
      method: "GET",
    });
    if (!res.ok) return null;
    // The server answers an unresolved id with an empty body — tolerate it.
    const text = await res.text();
    if (!text) return null;
    return PlaceDetails.parse(JSON.parse(text));
  }

  /**
   * The weather for a place that is not the profile's location.
   *
   * The day plan already carries the home reading, so this is only for the other
   * places a person keeps on the weather tile. Coordinates when the picker gave
   * them, and the label alongside — the label is what the reading is stamped
   * with and what the tile shows, and on its own it is enough (the server
   * geocodes it, exactly as it does for a label-only profile).
   *
   * `null` is a real answer, not a failure: dates outside Open-Meteo's range
   * (≈3 months back, 16 days ahead) have no reading, and the tile says so.
   */
  async weatherAt(
    place: { label?: string; lat?: number; lon?: number },
    date: string,
  ): Promise<WeatherSummary | null> {
    const params = new URLSearchParams({ date });
    if (place.lat != null && place.lon != null) {
      params.set("lat", String(place.lat));
      params.set("lon", String(place.lon));
    }
    if (place.label) params.set("label", place.label);
    const res = await this.request(`/weather?${params}`, { method: "GET" });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed == null ? null : WeatherSummary.parse(parsed);
  }

  // ── Profile avatar (private S3; presigned upload + presigned GET) ─────────

  /** Upload/replace the account avatar: presign → direct PUT to S3 → finalize.
   *  The bytes never proxy through the API. `file` is a Blob/File. */
  async uploadAvatar(file: Blob): Promise<void> {
    const presigned = PresignedUpload.parse(
      await this.post(`/profile/avatar/presign`, {
        contentType: file.type,
        size: file.size,
      }),
    );
    const put = await this.fetchImpl(presigned.uploadUrl, {
      method: "PUT",
      headers: presigned.requiredHeaders,
      body: file,
    });
    if (!put.ok) throw new Error(`Avatar upload failed (${put.status})`);
    await this.post(`/profile/avatar/finalize`, { key: presigned.key });
  }

  /** A directly-usable avatar URL (presigned S3 or provider CDN), or null when
   *  none is set. With `userId`, a friend/circle-mate's avatar — 403 (not
   *  allowed) and 404 (none) both resolve to null. */
  async getAvatarUrl(userId?: string): Promise<string | null> {
    const path = userId
      ? `/circles/users/${encodeURIComponent(userId)}/avatar`
      : `/profile/avatar`;
    const res = await this.request(path, { method: "GET" });
    if (res.status === 404 || res.status === 403) return null;
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for ${path}`);
    }
    return AvatarUrlResponse.parse(await res.json()).url;
  }

  /** Remove the account avatar. */
  async deleteAvatar(): Promise<void> {
    await this.del(`/profile/avatar`, { allow404: true });
  }

  // ── Stories (ephemeral 24h, per-story audience ACL) ───────────────────────

  /** Presign a story media upload (step 1). The caller PUTs to `uploadUrl`,
   *  then calls {@link finalizeStory} to publish. */
  async presignStory(
    input: CreateStoryPresignRequest,
  ): Promise<StoryPresignResponse> {
    return StoryPresignResponse.parse(
      await this.post(`/stories/presign`, input),
    );
  }

  /** Publish a story (step 2): set metadata, caption and audience. */
  async finalizeStory(input: FinalizeStoryRequest): Promise<StorySlide> {
    return StorySlide.parse(await this.post(`/stories/finalize`, input));
  }

  /** The viewer's story feed (connections' active stories, grouped by author). */
  async getStoryFeed(): Promise<StoryFeed> {
    return StoryFeed.parse(await this.json(`/stories/feed`));
  }

  /** The signed-in user's own active stories + viewer counts. */
  async getMyStory(): Promise<MyStory> {
    return MyStory.parse(await this.json(`/stories/mine`));
  }

  /** One author's active slides the viewer is allowed to see (empty when none). */
  async getAuthorStory(userId: string): Promise<StorySlide[]> {
    const res = await this.request(
      `/stories/author/${encodeURIComponent(userId)}`,
      { method: "GET" },
    );
    if (res.status === 404 || res.status === 403) return [];
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for stories`);
    }
    return z.array(StorySlide).parse(await res.json());
  }

  /** Mark a story seen. */
  async markStorySeen(id: string): Promise<void> {
    await this.postVoid(`/stories/${encodeURIComponent(id)}/seen`, {});
  }

  /** Delete one of your own stories. */
  async deleteStory(id: string): Promise<void> {
    await this.del(`/stories/${encodeURIComponent(id)}`, { allow404: true });
  }

  // ── Push notifications (multi-device: FCM / APNs / Web Push) ──────────────

  /** Register/refresh this device's push target (idempotent). */
  async registerDevice(req: RegisterDeviceRequest): Promise<void> {
    await this.post(`/notifications/devices`, req);
  }

  /** Drop a device's token (logout / web unsubscribe). */
  async unregisterDevice(req: UnregisterDeviceRequest): Promise<void> {
    await this.postVoid(`/notifications/devices/unregister`, req);
  }

  async getNotificationPrefs(): Promise<NotificationPrefs> {
    return NotificationPrefs.parse(await this.json(`/notifications/prefs`));
  }

  /** A PATCH in PUT's clothing: send only the categories you are changing and
   *  the rest keep their stored answers. Typed as the patch shape rather than
   *  the whole blob so that door is real — a full object still satisfies it. */
  async setNotificationPrefs(
    prefs: UpdateNotificationPrefsRequest,
  ): Promise<NotificationPrefs> {
    return NotificationPrefs.parse(
      await this.put(`/notifications/prefs`, prefs),
    );
  }

  /** The nightly window where nothing buzzes — separate from the per-category
   *  prefs blob, because it cuts across every category. */
  async getQuietHours(): Promise<NotificationQuietHoursState> {
    return NotificationQuietHoursState.parse(
      await this.json(`/notifications/quiet-hours`),
    );
  }

  async setQuietHours(
    quietHours: NotificationQuietHours,
  ): Promise<NotificationQuietHoursState> {
    return NotificationQuietHoursState.parse(
      await this.put(`/notifications/quiet-hours`, quietHours),
    );
  }

  /** The server's VAPID public key for web push (null when web push is off). */
  async getVapidKey(): Promise<string | null> {
    return VapidKeyResponse.parse(await this.json(`/notifications/vapid`))
      .publicKey;
  }

  /** Public support/community config (e.g. a Discord invite) — admin-managed,
   *  empty when nothing is set or it's disabled. */
  async getSupportConfig(): Promise<SupportConfig> {
    return SupportConfig.parse(await this.json(`/config/support`));
  }

  /** Public brand config (e.g. which welcome-screen illustration kit to use) —
   *  admin-managed, empty when nothing is set. */
  async getBrandConfig(): Promise<BrandConfig> {
    return BrandConfig.parse(await this.json(`/config/brand`));
  }

  /**
   * The static-asset cache epoch — admin-managed, empty until first bumped.
   *
   * Empty is the meaningful default: the app then stamps NOTHING onto its asset
   * URLs, so a deployment that has never needed a bust serves the exact URLs
   * nginx and the CDN already hold.
   */
  async getAssetConfig(): Promise<AssetConfig> {
    return AssetConfig.parse(await this.json(`/config/assets`));
  }

  /** Env-driven media limits (upload cap) so the client gates uploads + sizes
   *  voice recordings against the SAME cap the server enforces. */
  async getMediaConfig(): Promise<MediaConfig> {
    return MediaConfig.parse(await this.json(`/config/media`));
  }

  /** Recent in-app notifications (audit / future inbox UI). */
  async getNotificationInbox(limit = 50): Promise<InAppNotification[]> {
    return z
      .array(InAppNotification)
      .parse(await this.json(`/notifications/inbox?limit=${limit}`));
  }

  async markNotificationRead(id: string): Promise<void> {
    await this.postVoid(
      `/notifications/inbox/${encodeURIComponent(id)}/read`,
      {},
    );
  }

  /** Resolve + expand a day (schedule + overrides → energy curve + blocks).
   *  `refine: false` → deterministic plan only (fast, zero AI credits);
   *  `refresh: true` forces a fresh AI copy-rewrite (bypasses the server cache).
   *  `health` is the compact device summary (native mobile) — request-scoped,
   *  shapes the curve, never persisted server-side. */
  async generateDayPlan(
    profile: OnboardingProfile,
    date: string,
    opts?: {
      refresh?: boolean;
      refine?: boolean;
      health?: HealthSnapshot;
      /** Minutes since local midnight — pass ONLY when `date` is the user's
       *  current day, so regenerated suggestions never land before now. */
      nowMin?: number;
    },
  ): Promise<GeneratedDayPlan> {
    return GeneratedDayPlan.parse(
      await this.post(`/plans/generate`, {
        profile,
        date,
        refresh: opts?.refresh ?? false,
        refine: opts?.refine ?? true,
        ...(opts?.health ? { health: opts.health } : {}),
        ...(opts?.nowMin != null ? { nowMin: opts.nowMin } : {}),
      }),
    );
  }

  /** Sync this device's compact health snapshot so other devices (web) see
   *  the same sleep guidance and the server plans health-aware days. */
  async saveHealthSnapshot(snapshot: HealthSnapshot): Promise<void> {
    await this.json(`/health/snapshot`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(snapshot),
    });
  }

  /** The last-synced health snapshot (null when never synced). */
  async getHealthSnapshot(): Promise<HealthSnapshot | null> {
    const res = (await this.json(`/health/snapshot`)) as {
      snapshot: unknown;
    };
    if (!res?.snapshot) return null;
    const parsed = HealthSnapshot.safeParse(res.snapshot);
    return parsed.success ? parsed.data : null;
  }

  /** Stop syncing — removes the server copy of the snapshot. */
  async deleteHealthSnapshot(): Promise<void> {
    await this.del(`/health/snapshot`);
  }

  /** Post-edit judge: should the day get an AI re-tune? (Cheap, background.)
   *  A paywall/quota rejection degrades to "don't offer a re-tune", never an error. */
  async assessPlan(date: string, change: string): Promise<AssessPlanResponse> {
    try {
      return AssessPlanResponse.parse(
        await this.post(`/plans/assess`, { date, change }),
      );
    } catch (e) {
      if (e instanceof PendiAiError)
        return { recommend: false, reason: "", aiAvailable: false };
      throw e;
    }
  }

  /** Save a per-day adjustment (move/skip/swap/outcome) over the schedule. */
  async saveOverride(input: SaveOverrideRequest): Promise<void> {
    await this.post(`/plans/override`, input);
  }

  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  async deleteOverride(date: string, uid: string): Promise<void> {
    await this.del(`/plans/override/${date}/${encodeURIComponent(uid)}`);
  }

  /** The effective recurring schedule for a date (for editing the series). */
  async getSchedule(date?: string): Promise<ScheduleVersion> {
    const q = date ? `?date=${date}` : "";
    return (await this.json(`/plans/schedule${q}`)) as ScheduleVersion;
  }

  /** Append a schedule version (append-only; temporary = higher priority + range). */
  async updateSchedule(input: ScheduleUpdateRequest): Promise<ScheduleVersion> {
    return (await this.post(`/plans/schedule`, input)) as ScheduleVersion;
  }

  /** Recreate the standing schedule from the current profile — a full reset that
   *  wipes every schedule version and upcoming per-day edits, then regenerates a
   *  fresh base from the latest amenities / commitments / goals. */
  async recreateSchedule(): Promise<ScheduleVersion> {
    return (await this.post(`/plans/schedule/recreate`, {})) as ScheduleVersion;
  }

  // ── Plan conflicts: the user's standing answers ──────────────────────────

  /** Every clash this user has already answered. The clashes themselves ride on
   *  the generated day; this is what suppresses the ones already settled. */
  async getPlanConflictDecisions(): Promise<PlanConflictDecision[]> {
    return z
      .array(PlanConflictDecision)
      .parse(await this.json(`/plans/conflicts/decisions`));
  }

  /** Record a decision about one clash. Idempotent — answering twice replaces. */
  async savePlanConflictDecision(
    input: SavePlanConflictDecisionRequest,
  ): Promise<PlanConflictDecision> {
    return PlanConflictDecision.parse(
      await this.post(`/plans/conflicts/decisions`, input),
    );
  }

  /** Undo a decision — the clash starts being surfaced again. */
  async removePlanConflictDecision(key: string): Promise<void> {
    await this.del(`/plans/conflicts/decisions/${encodeURIComponent(key)}`, {
      allow404: true,
    });
  }

  // ── Calendar interop: outbound feeds ─────────────────────────────────────

  /** Token-authenticated subscription URL for the user's plan — the value the
   *  user pastes into another calendar app. It needs no bearer token (external
   *  calendar clients cannot send one); the token IS the credential, so treat it
   *  as a secret and revoke by rotating. */
  calendarFeedUrl(token: string): string {
    return `${this.resolveBaseUrl()}/calendar/feed/${encodeURIComponent(token)}.ics`;
  }

  /** URL for the PUBLIC busy-only feed. Shareable by design — it says only WHEN,
   *  never WHAT — but still a capability: rotating it revokes it. */
  calendarPublicFeedUrl(token: string): string {
    return `${this.resolveBaseUrl()}/calendar/public/${encodeURIComponent(token)}.ics`;
  }

  /** The user's feed token + ready-to-paste URL (minted on first read). Carries
   *  the public busy link too, when the user has switched it on. */
  async getCalendarFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(await this.json(`/calendar/feed`));
  }

  /** Mint a fresh token, instantly invalidating every existing subscriber. */
  async rotateCalendarFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/rotate`, {}),
    );
  }

  /** Switch the public busy-only link ON (off by default). Idempotent. */
  async enableCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/enable`, {}),
    );
  }

  /** Switch it OFF. The url stops resolving immediately; turning it back on
   *  later mints a NEW one rather than resurrecting the retired link. */
  async disableCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/disable`, {}),
    );
  }

  /** Fresh public token — the revoke button for the busy link. */
  async rotateCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/rotate`, {}),
    );
  }

  // ── Calendar interop: inbound sources ────────────────────────────────────

  /** The user's connected external calendars. */
  async getCalendarSources(): Promise<CalendarSource[]> {
    return CalendarSourceList.parse(await this.json(`/calendar-sources`))
      .sources;
  }

  async createCalendarSource(
    input: CreateCalendarSourceRequest,
  ): Promise<CalendarSource> {
    return CalendarSource.parse(await this.post(`/calendar-sources`, input));
  }

  async updateCalendarSource(
    id: string,
    input: UpdateCalendarSourceRequest,
  ): Promise<CalendarSource> {
    return CalendarSource.parse(
      await this.patch(`/calendar-sources/${encodeURIComponent(id)}`, input),
    );
  }

  async deleteCalendarSource(id: string): Promise<void> {
    await this.del(`/calendar-sources/${encodeURIComponent(id)}`, {
      allow404: true,
    });
  }

  /** Import raw ICS text (a user-picked `.ics` file). Sends the document text
   *  rather than multipart so the identical call works on-device with no
   *  server — the local implementation parses it with the same
   *  `parseIcs` from `@pendi/engine`. */
  async importCalendarFile(
    input: ImportCalendarFileRequest,
  ): Promise<CalendarSyncResult> {
    return CalendarSyncResult.parse(
      await this.post(`/calendar-sources/import`, input),
    );
  }

  /** Re-fetch a pollable source now. */
  async syncCalendarSource(
    id: string,
    timeZone?: string,
  ): Promise<CalendarSyncResult> {
    return CalendarSyncResult.parse(
      await this.post(
        `/calendar-sources/${encodeURIComponent(id)}/sync`,
        timeZone ? { timeZone } : {},
      ),
    );
  }

  /** Imported occurrences for a day (or an inclusive `from`..`to` range). */
  async getExternalEvents(from: string, to?: string): Promise<ExternalEvent[]> {
    const q = to ? `?from=${from}&to=${to}` : `?date=${from}`;
    return z
      .array(ExternalEvent)
      .parse(await this.json(`/calendar-sources/events${q}`));
  }

  // ── Suggestions & media search ───────────────────────────────────────────

  /** AI "more ideas" for goals / amenities / feeds (empty when no key configured).
   *  A hosted paywall/quota rejection degrades to the same "no AI" answer, so the
   *  suggestions surface simply shows nothing extra rather than erroring.
   *  `profile` carries the in-progress onboarding form so suggestions work before
   *  a profile row is saved; omit it once a profile exists (the server uses that). */
  async suggest(
    kind: SuggestKind,
    profile?: OnboardingProfile,
  ): Promise<SuggestResponse> {
    try {
      return SuggestResponse.parse(
        await this.post(`/suggest`, { kind, ...(profile ? { profile } : {}) }),
      );
    } catch (e) {
      if (e instanceof PendiAiError)
        return { aiAvailable: false, goals: [], amenities: [], feeds: [] };
      throw e;
    }
  }

  /** One warm motivational line, sized to the caller (`maxWords` for small tiles;
   *  `seed` shuffles). Returns null when no key is configured OR the hosted user
   *  isn't entitled / is over quota — the caller falls back to its own warm lines
   *  (the deterministic lines are never gated by this). */
  async generateMotivation(
    opts: { maxWords?: number; seed?: number } = {},
  ): Promise<string | null> {
    try {
      const res = GenerateMotivationResponse.parse(
        await this.post(`/motivation`, opts),
      );
      return res.text;
    } catch (e) {
      if (e instanceof PendiAiError) return null;
      throw e;
    }
  }

  /** Capability tags + category for a free-text amenity label. */
  async enrichAmenity(label: string): Promise<EnrichAmenityResponse> {
    return EnrichAmenityResponse.parse(
      await this.post(`/amenities/enrich`, { label }),
    );
  }

  /** Search games/anime/movies/books across whichever providers have keys. */
  async searchMedia(
    query: string,
    kind?: MediaKind,
  ): Promise<MediaSearchResponse> {
    const params = new URLSearchParams({ q: query });
    if (kind) params.set("kind", kind);
    return MediaSearchResponse.parse(
      await this.json(`/media/search?${params}`),
    );
  }

  // ── Tracked media & releases ─────────────────────────────────────────────

  /** Track a picked search result for release notifications & watch slots. */
  async trackMedia(input: TrackMediaRequest): Promise<TrackedMedia> {
    return TrackedMedia.parse(await this.post(`/media/track`, input));
  }

  /** Patch watch progress (per-episode marks / completed flag). */
  async updateTrackedMedia(
    id: string,
    input: UpdateTrackedRequest,
  ): Promise<TrackedMedia> {
    // Stamp the client's LOCAL day so the "episodes watched/day" capture buckets
    // on the right calendar day (the server has no way to know the client's tz).
    const body = { ...input, captureDay: input.captureDay ?? localDayISO() };
    return TrackedMedia.parse(
      await this.patch(`/media/track/${encodeURIComponent(id)}`, body),
    );
  }

  /** Rich title detail for the watchlist dialog. */
  async getMediaDetail(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<MediaDetail> {
    const params = new URLSearchParams({ provider, externalId, kind });
    return MediaDetail.parse(await this.json(`/media/detail?${params}`));
  }

  async untrackMedia(id: string): Promise<void> {
    await this.del(`/media/track/${encodeURIComponent(id)}`);
  }

  /** Alternative covers the item's source offers (posters, banners…). */
  async getMediaCoverOptions(id: string): Promise<CoverOptionsResponse> {
    return CoverOptionsResponse.parse(
      await this.json(`/media/track/${encodeURIComponent(id)}/covers`),
    );
  }

  /** Point the cover somewhere: a provider alternative (replaces the default
   *  art) or an owned image library item (linked as the custom cover). */
  async setMediaCover(
    id: string,
    input: SetCoverRequest,
  ): Promise<TrackedMedia> {
    return TrackedMedia.parse(
      await this.post(`/media/track/${encodeURIComponent(id)}/cover`, input),
    );
  }

  /** "Use source art" — unlink the custom cover (the library item stays). */
  async clearMediaCover(id: string): Promise<TrackedMedia> {
    const res = await this.request(
      `/media/track/${encodeURIComponent(id)}/cover`,
      { method: "DELETE" },
    );
    if (!res.ok)
      throw new Error(`Pendi API ${res.status} for clear media cover`);
    return TrackedMedia.parse(await res.json());
  }

  async getTrackedMedia(): Promise<TrackedMedia[]> {
    return z.array(TrackedMedia).parse(await this.json(`/media/tracked`));
  }

  /** Upcoming releases for tracked media (defaults to the next two weeks). */
  async getReleases(from?: string, to?: string): Promise<MediaRelease[]> {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.size ? `?${params}` : "";
    return z.array(MediaRelease).parse(await this.json(`/media/releases${qs}`));
  }

  // ── Feeds & reader (server-side state: subs/folders/read marks) ──────────

  /** The whole reader organization: folders + subscriptions, ordered. */
  async getReaderState(): Promise<ReaderState> {
    return ReaderState.parse(await this.json(`/feeds/reader`));
  }

  /** Subscribe by URL — the server validates, registers, and ingests items.
   *  Takes the request shape rather than loose arguments so the form that fills
   *  it and the route that accepts it are the same contract. */
  async subscribeFeed(input: SubscribeFeedRequest): Promise<FeedSubscription> {
    return FeedSubscription.parse(
      await this.post(`/feeds/subscriptions`, input),
    );
  }

  async unsubscribeFeed(feedId: string): Promise<void> {
    await this.del(`/feeds/subscriptions/${encodeURIComponent(feedId)}`);
  }

  /** Move a subscription between folders / set its order. */
  async updateSubscription(
    feedId: string,
    patch: { folderId?: string | null; order?: number },
  ): Promise<void> {
    await this.patchVoid(
      `/feeds/subscriptions/${encodeURIComponent(feedId)}`,
      patch,
    );
  }

  /** Drag-and-drop: the complete ordered membership of one group. */
  async reorderSubscriptions(
    folderId: string | null,
    feedIds: string[],
  ): Promise<void> {
    await this.postVoid(`/feeds/subscriptions/reorder`, { folderId, feedIds });
  }

  async createFolder(input: CreateReaderFolderRequest): Promise<ReaderFolder> {
    return ReaderFolder.parse(await this.post(`/feeds/folders`, input));
  }

  /** A rename sends the same single field a create does — one shape, so the
   *  two can't disagree about what a folder may be called. */
  async renameFolder(
    id: string,
    input: CreateReaderFolderRequest,
  ): Promise<void> {
    await this.patchVoid(`/feeds/folders/${encodeURIComponent(id)}`, input);
  }

  async deleteFolder(id: string): Promise<void> {
    await this.del(`/feeds/folders/${encodeURIComponent(id)}`);
  }

  async reorderFolders(ids: string[]): Promise<void> {
    await this.postVoid(`/feeds/folders/reorder`, { ids });
  }

  /**
   * Newest items across the user's subscriptions, with read flags. Pass
   * `before` (the oldest item already loaded — its publishedAt + guid) to page
   * backwards for infinite scroll; omit it for the first page.
   */
  async getFeedItems(query?: {
    feedId?: string;
    unreadOnly?: boolean;
    limit?: number;
    before?: { publishedAt: string; guid: string };
  }): Promise<FeedItem[]> {
    const params = new URLSearchParams();
    if (query?.feedId) params.set("feedId", query.feedId);
    if (query?.unreadOnly) params.set("unread", "true");
    if (query?.limit) params.set("limit", String(query.limit));
    if (query?.before) {
      params.set("before", query.before.publishedAt);
      params.set("beforeId", query.before.guid);
    }
    const qs = params.size ? `?${params}` : "";
    return z.array(FeedItem).parse(await this.json(`/feeds/items${qs}`));
  }

  async markFeedItemsRead(guids: string[] | "all"): Promise<void> {
    await this.postVoid(`/feeds/items/read`, { guids });
  }

  /** Pull fresh items for the account's feeds right now. */
  async refreshFeeds(): Promise<{ added: number }> {
    return (await this.post(`/feeds/refresh`, {})) as { added: number };
  }

  /** Curated feed recommendations matched to the profile's interests. */
  async getFeedRecommendations(): Promise<FeedRecommendation[]> {
    return z
      .array(FeedRecommendation)
      .parse(await this.json(`/feeds/recommendations`));
  }

  // ── Todos, reminders, focus, exam plans ──────────────────────────────────

  async getTodos(): Promise<Todo[]> {
    return z.array(Todo).parse(await this.json(`/todos`));
  }

  async createTodo(input: CreateTodoRequest): Promise<Todo> {
    return Todo.parse(await this.post(`/todos`, input));
  }

  async updateTodo(id: string, patch: UpdateTodoRequest): Promise<Todo> {
    return Todo.parse(
      await this.patch(`/todos/${encodeURIComponent(id)}`, patch),
    );
  }

  async deleteTodo(id: string): Promise<void> {
    await this.del(`/todos/${encodeURIComponent(id)}`);
  }

  /** Reminders for the bell (pending + delivered; dismissed are hidden). */
  async getReminders(): Promise<Reminder[]> {
    return z.array(Reminder).parse(await this.json(`/reminders`));
  }

  async createReminder(input: CreateReminderRequest): Promise<Reminder> {
    return Reminder.parse(await this.post(`/reminders`, input));
  }

  async dismissReminder(id: string): Promise<void> {
    await this.json(`/reminders/${encodeURIComponent(id)}/dismiss`, {
      method: "PATCH",
    });
  }

  /** Record a finished Pomodoro run. */
  async recordFocus(input: RecordFocusRequest): Promise<FocusSession> {
    return FocusSession.parse(await this.post(`/focus`, input));
  }

  async getFocusSessions(date?: string): Promise<FocusSession[]> {
    const qs = date ? `?date=${date}` : "";
    return z.array(FocusSession).parse(await this.json(`/focus${qs}`));
  }

  // ── The LIVE pomodoro (server-held, so every device agrees) ───────────────
  //
  // The timer is one row on the server, not a countdown in a component: a
  // phone, a laptop and a chat bot all render the SAME session, and none of
  // them ticks. Callers derive what to draw from the row plus their own clock
  // (`deriveFocusNow`, @pendi/types), which is why nothing here streams.
  //
  // Every mutation carries the `version` the caller last rendered. A 409
  // `FOCUS_VERSION_CONFLICT` means somebody else moved first — and the error
  // body carries the FRESH state, so the right response is to re-render from
  // it rather than to retry. `PendiApiError` exposes `status`, `code` and
  // `detail` for exactly that branch. A 409 `FOCUS_ALREADY_ACTIVE` from
  // {@link startFocus} is the other one: ask, then send `replace: true`.

  /** The running timer, or null when there isn't one. */
  async getLiveFocus(): Promise<LiveFocusSession | null> {
    const raw = await this.json(`/focus/live`);
    return raw ? LiveFocusSession.parse(raw) : null;
  }

  /** Begin a run. 409 `FOCUS_ALREADY_ACTIVE` unless `replace` is set. */
  async startFocus(input: StartFocusRequest): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(await this.post(`/focus/live/start`, input));
  }

  /** Hold the current phase, keeping its remainder. */
  async pauseFocus(version: number): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(
      await this.post(`/focus/live/pause`, { version }),
    );
  }

  /** Pick the held phase back up from where it stopped. */
  async resumeFocus(version: number): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(
      await this.post(`/focus/live/resume`, { version }),
    );
  }

  /** Re-point a running timer at a to-do or a plan block — or, with an explicit
   *  `null`, at nothing. Absent leaves it; `null` REMOVES it. */
  async updateLiveFocus(
    patch: UpdateLiveFocusRequest,
  ): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(await this.patch(`/focus/live`, patch));
  }

  /** End the run. `recorded` comes back only when something was worth keeping
   *  — an abandon, or a finish with no completed interval, records nothing. */
  async stopFocus(input: StopFocusRequest): Promise<StopFocusResponse> {
    return StopFocusResponse.parse(await this.post(`/focus/live/stop`, input));
  }

  async getExamPlans(): Promise<ExamPlan[]> {
    return z.array(ExamPlan).parse(await this.json(`/exams/plans`));
  }

  /** Start an exam plan: slot-pinned practice goal + confirm-slot reminder. */
  async createExamPlan(input: CreateExamPlanRequest): Promise<ExamPlan> {
    return ExamPlan.parse(await this.post(`/exams/plans`, input));
  }

  /** Patch an exam plan — label, date, sitting window, cadence, length. */
  async updateExamPlan(
    id: string,
    patch: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    return ExamPlan.parse(
      await this.patch(`/exams/plans/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Confirm the real slot/date — practice re-pins to the actual sitting time. */
  async confirmExamPlan(
    id: string,
    input: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    return ExamPlan.parse(
      await this.post(`/exams/plans/${encodeURIComponent(id)}/confirm`, input),
    );
  }

  /** Remove an exam plan + everything it created (pursuit, blocks, reminders). */
  async deleteExamPlan(id: string): Promise<void> {
    await this.del(`/exams/plans/${encodeURIComponent(id)}`);
  }

  /** AI prefill for the exam form (empty / aiAvailable:false when no key). */
  async suggestExam(label: string): Promise<ExamSuggestion> {
    return ExamSuggestion.parse(await this.post(`/exams/suggest`, { label }));
  }

  // ── Pursuits & quotas (the Goals tab — docs/GOALS.md) ────────────────────

  async getPursuits(): Promise<Pursuit[]> {
    return z.array(Pursuit).parse(await this.json(`/pursuits`));
  }

  async createPursuit(input: CreatePursuitRequest): Promise<Pursuit> {
    return Pursuit.parse(await this.post(`/pursuits`, input));
  }

  async updatePursuit(
    id: string,
    patch: UpdatePursuitRequest,
  ): Promise<Pursuit> {
    return Pursuit.parse(
      await this.patch(`/pursuits/${encodeURIComponent(id)}`, patch),
    );
  }

  async deletePursuit(id: string): Promise<void> {
    await this.del(`/pursuits/${encodeURIComponent(id)}`);
  }

  /** Alternative covers for a pursuit (from its linked media's source). */
  async getPursuitCoverOptions(id: string): Promise<CoverOptionsResponse> {
    return CoverOptionsResponse.parse(
      await this.json(`/pursuits/${encodeURIComponent(id)}/covers`),
    );
  }

  /** Point the cover somewhere: a provider alternative or an owned image
   *  library item (linked as the custom cover; the asset is untouched). */
  async setPursuitCover(id: string, input: SetCoverRequest): Promise<Pursuit> {
    return Pursuit.parse(
      await this.post(`/pursuits/${encodeURIComponent(id)}/cover`, input),
    );
  }

  /** Unlink the custom cover (the library item stays in the library). */
  async clearPursuitCover(id: string): Promise<Pursuit> {
    const res = await this.request(
      `/pursuits/${encodeURIComponent(id)}/cover`,
      {
        method: "DELETE",
      },
    );
    if (!res.ok)
      throw new Error(`Pendi API ${res.status} for clear pursuit cover`);
    return Pursuit.parse(await res.json());
  }

  /** Log what actually happened in a cycle (social / you-time hours) —
   *  reality the plan can't see; the balance views speak from it. */
  async logCycleActuals(input: LogCycleActualsRequest): Promise<CycleActuals> {
    return CycleActuals.parse(await this.post(`/plans/balance/log`, input));
  }

  // ── Journal (per-day rich entry) ─────────────────────────────────────────

  /** The day's journal entry, or null when nothing was written that day. */
  async getJournal(date: string): Promise<JournalEntry | null> {
    const raw = await this.json(`/journal/${encodeURIComponent(date)}`);
    return raw ? JournalEntry.parse(raw) : null;
  }

  /** Entries in [from, to] (inclusive ISO dates) — for prefetching a range. */
  async getJournalRange(from: string, to: string): Promise<JournalEntry[]> {
    return z
      .array(JournalEntry)
      .parse(await this.json(`/journal?from=${from}&to=${to}`));
  }

  /** Full save (first write / explicit save). */
  async saveJournal(input: SaveJournalRequest): Promise<JournalEntry> {
    return JournalEntry.parse(await this.post(`/journal`, input));
  }

  /** Debounced autosave from the editor — merges content for the date. */
  async updateJournal(
    date: string,
    patch: UpdateJournalRequest,
  ): Promise<JournalEntry> {
    return JournalEntry.parse(
      await this.patch(`/journal/${encodeURIComponent(date)}`, patch),
    );
  }

  async deleteJournal(date: string): Promise<void> {
    await this.del(`/journal/${encodeURIComponent(date)}`);
  }

  // ── Trackers (a shared named metric + its dated series) ───────────────────

  /** All of the user's trackers (each carries its full series blob). */
  async listTrackers(): Promise<Tracker[]> {
    return z.array(Tracker).parse(await this.json(`/tracker`));
  }

  /**
   * One tracker with its series.
   *
   * **Against the API a missing tracker THROWS — it does not arrive as `null`.**
   * `GET /tracker/:id` answers a row that is gone with a 404, and this method
   * surfaces every non-OK as a {@link PendiApiError} carrying `.status`.
   * So "the tracker was deleted" is `err.status === 404` on the rejection path,
   * and a caller who writes `(await getTracker(id)) ?? gone` has written a branch
   * the server can never take.
   *
   * The `| null` is not dead, and it belongs to the other end of this port: a
   * host app may implement the same surface locally (the native shell does, over
   * its embedded database) and answer `null` for a row it does not have. Both
   * are legal here, which is precisely why the null cannot be relied on as THE
   * missing case.
   *
   * Nullable reads in this client are not all of one kind, and the split is
   * deliberate rather than incidental — {@link getLiveFocus} and
   * {@link getJournal} really do resolve `null` against the API, because their
   * endpoints answer "nothing is running" and "nothing was written that day"
   * with an empty 200 on purpose, so neither can be confused with a bad path. A
   * deleted tracker is not that; it is gone, and 404 is the honest word for it.
   */
  async getTracker(id: string): Promise<Tracker | null> {
    const raw = await this.json(`/tracker/${encodeURIComponent(id)}`);
    return raw ? Tracker.parse(raw) : null;
  }

  async createTracker(input: CreateTrackerRequest): Promise<Tracker> {
    return Tracker.parse(await this.post(`/tracker`, input));
  }

  /** Patch meta and/or REPLACE the series (`data`) — the retroactive/future edit. */
  async updateTracker(
    id: string,
    patch: UpdateTrackerRequest,
  ): Promise<Tracker> {
    return Tracker.parse(
      await this.patch(`/tracker/${encodeURIComponent(id)}`, patch),
    );
  }

  async deleteTracker(id: string): Promise<void> {
    await this.del(`/tracker/${encodeURIComponent(id)}`);
  }

  /**
   * Move ONE day by a signed amount — the tap.
   *
   * Use this and not {@link updateTracker} for anything a person taps:
   * `updateTracker` replaces the whole series, so two taps that both read `3`
   * both write `4` and one of them is lost. The delta is applied server-side to
   * whatever is stored, and the response is what the day now reads.
   *
   * Negative undoes; the result floors at 0, and a 0 result leaves the day
   * un-logged rather than storing a zero. Manual trackers only — a derived
   * tracker's days are computed from its signal spec.
   */
  async logTracker(
    id: string,
    input: LogTrackerRequest,
  ): Promise<LogTrackerResponse> {
    return LogTrackerResponse.parse(
      await this.post(`/tracker/${encodeURIComponent(id)}/log`, input),
    );
  }

  /** Merge/replace external dated readings (the "api" source's write path). */
  async ingestTracker(
    id: string,
    input: IngestTrackerRequest,
  ): Promise<Tracker> {
    return Tracker.parse(
      await this.post(`/tracker/${encodeURIComponent(id)}/ingest`, input),
    );
  }

  /** The derived per-day series for a `derived` tracker over [from,to]. `tz` is
   *  the client's `getTimezoneOffset()` (minutes) for local-day bucketing. */
  async getTrackerSeries(
    id: string,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<Record<string, number>> {
    const q = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&tz=${tzOffsetMin}`;
    const raw = await this.json(
      `/tracker/${encodeURIComponent(id)}/series?${q}`,
    );
    const out: Record<string, number> = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === "number") out[k] = v;
      }
    }
    return out;
  }

  /** Derive an AD-HOC single signal's per-day series over [from,to] — no saved
   *  tracker needed. Powers the reverse mini-views embedded back into pursuits,
   *  rhythms, chat: give a system + metric (+ optional ref) and get the series. */
  async getSignalSeries(input: {
    system: TrackerSystem;
    metric: string;
    ref?: string;
    from: string;
    to: string;
    tz: number;
  }): Promise<Record<string, number>> {
    const q = new URLSearchParams({
      system: input.system,
      metric: input.metric,
      from: input.from,
      to: input.to,
      tz: String(input.tz),
    });
    if (input.ref) q.set("ref", input.ref);
    const raw = await this.json(`/tracker/signal-series?${q.toString()}`);
    const out: Record<string, number> = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === "number") out[k] = v;
      }
    }
    return out;
  }

  /** The offered ambient-signal catalog (for the config picker). */
  async listTrackerSignals(): Promise<TrackerSignalDef[]> {
    const raw = await this.json(`/tracker/signals`);
    return Array.isArray(raw) ? (raw as TrackerSignalDef[]) : [];
  }

  /** Selectable refs for a system's picker (which show / person / rhythm). */
  async listSignalRefs(
    system: TrackerSystem,
  ): Promise<Array<{ id: string; label: string }>> {
    const raw = await this.json(
      `/tracker/refs?system=${encodeURIComponent(system)}`,
    );
    return Array.isArray(raw)
      ? (raw as Array<{ id: string; label: string }>)
      : [];
  }

  // ── Reusable tracker groups ("Family", "Anime") ──
  async listTrackerGroups(): Promise<TrackerGroup[]> {
    return z.array(TrackerGroup).parse(await this.json(`/tracker/groups`));
  }

  async createTrackerGroup(
    input: CreateTrackerGroupRequest,
  ): Promise<TrackerGroup> {
    return TrackerGroup.parse(await this.post(`/tracker/groups`, input));
  }

  async updateTrackerGroup(
    id: string,
    patch: UpdateTrackerGroupRequest,
  ): Promise<TrackerGroup> {
    return TrackerGroup.parse(
      await this.patch(`/tracker/groups/${encodeURIComponent(id)}`, patch),
    );
  }

  async deleteTrackerGroup(id: string): Promise<void> {
    await this.del(`/tracker/groups/${encodeURIComponent(id)}`);
  }

  /** Record an explicit ambient mark (commitment attended / amenity used). Stamps
   *  the client's LOCAL day so the capture lands on the right calendar day. */
  async markActivity(input: MarkActivityRequest): Promise<void> {
    await this.post(`/tracker/mark`, {
      ...input,
      day: input.day ?? localDayISO(),
    });
  }

  /** Persist a drag-to-reorder: the shelf's ids in their new order. */
  async reorderPursuits(input: ReorderPursuitsRequest): Promise<Pursuit[]> {
    return z.array(Pursuit).parse(await this.post(`/pursuits/reorder`, input));
  }

  /** Record progress — the explicit act (a delta or an absolute current). */
  async logPursuitProgress(
    id: string,
    input: LogPursuitProgressRequest,
  ): Promise<Pursuit> {
    return Pursuit.parse(
      await this.post(`/pursuits/${encodeURIComponent(id)}/log`, input),
    );
  }

  /** Promote a tracked media item to a pursuit (kind/unit/total derived;
   *  existing watch progress is credited — never starts at 0%). */
  async promoteMediaToPursuit(input: PromotePursuitRequest): Promise<Pursuit> {
    return Pursuit.parse(await this.post(`/pursuits/from-media`, input));
  }

  /** Promote candidates from the lists (+ optional AI polish). */
  async getPursuitSuggestions(): Promise<PursuitSuggestionsResponse> {
    return PursuitSuggestionsResponse.parse(
      await this.post(`/pursuits/suggest`, {}),
    );
  }

  /** Book a finish push: temporary ranged schedule version reserving
   *  entertainment time; discretionary blocks pause and return after. */
  async planFinishPush(
    id: string,
    input: FinishPushRequest,
  ): Promise<FinishPushResponse> {
    return FinishPushResponse.parse(
      await this.post(`/pursuits/${encodeURIComponent(id)}/finish-push`, input),
    );
  }

  async cancelFinishPush(id: string): Promise<void> {
    await this.del(`/pursuits/${encodeURIComponent(id)}/finish-push`);
  }

  /** Open-ended setup (amenity) or finishable story (pursuit)? */
  async classifyGame(title: string): Promise<ClassifyGameResponse> {
    return ClassifyGameResponse.parse(
      await this.post(`/pursuits/classify`, { title }),
    );
  }

  // ── Projects (multi-step, deadline-driven — docs/PROJECTS.md) ─────────────

  /** All projects with computed vitals (health, remaining, next session). */
  async getProjects(): Promise<ProjectListItem[]> {
    return z.array(ProjectListItem).parse(await this.json(`/projects`));
  }

  /** Create a project, optionally with its inline step decomposition. */
  async createProject(input: CreateProjectRequest): Promise<ProjectDetail> {
    return ProjectDetail.parse(await this.post(`/projects`, input));
  }

  /** One project: entity + steps + the recomputed schedule (never stale). */
  async getProject(id: string): Promise<ProjectDetail> {
    return ProjectDetail.parse(
      await this.json(`/projects/${encodeURIComponent(id)}`),
    );
  }

  async updateProject(
    id: string,
    patch: UpdateProjectRequest,
  ): Promise<Project> {
    return Project.parse(
      await this.patch(`/projects/${encodeURIComponent(id)}`, patch),
    );
  }

  async deleteProject(id: string): Promise<void> {
    await this.del(`/projects/${encodeURIComponent(id)}`);
  }

  /** Persist a drag-to-reorder: the shelf's project ids in their new order. */
  async reorderProjects(input: ReorderProjectsRequest): Promise<void> {
    await this.postVoid(`/projects/reorder`, input);
  }

  async addProjectStep(
    id: string,
    input: CreateProjectStepRequest,
  ): Promise<ProjectStep> {
    return ProjectStep.parse(
      await this.post(`/projects/${encodeURIComponent(id)}/steps`, input),
    );
  }

  async updateProjectStep(
    id: string,
    sid: string,
    patch: UpdateProjectStepRequest,
  ): Promise<ProjectStep> {
    return ProjectStep.parse(
      await this.patch(
        `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}`,
        patch,
      ),
    );
  }

  async deleteProjectStep(id: string, sid: string): Promise<void> {
    await this.del(
      `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}`,
    );
  }

  /** Persist a drag-to-reorder of one project's steps (topology still wins). */
  async reorderProjectSteps(
    id: string,
    input: ReorderProjectStepsRequest,
  ): Promise<void> {
    await this.postVoid(
      `/projects/${encodeURIComponent(id)}/steps/reorder`,
      input,
    );
  }

  /** Log minutes on a step and/or mark it done — returns the fresh detail
   *  (schedule and health recompute on every read). */
  async logProjectStep(
    id: string,
    sid: string,
    input: LogProjectStepRequest,
  ): Promise<ProjectDetail> {
    return ProjectDetail.parse(
      await this.post(
        `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}/log`,
        input,
      ),
    );
  }

  // ── Group projects (hosted): roster + the deterministic division ──────────

  /** Roster (owner first) + the engine's division proposal when it applies. */
  /** Steps handed to me awaiting my yes — consent before workload. */
  async getProjectHandoffs(): Promise<ProjectHandoff[]> {
    return z.array(ProjectHandoff).parse(await this.json(`/projects/handoffs`));
  }

  async acceptProjectHandoff(id: string, sid: string): Promise<void> {
    await this.json(
      `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}/handoff/accept`,
      { method: "POST" },
    );
  }

  async declineProjectHandoff(id: string, sid: string): Promise<void> {
    await this.json(
      `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}/handoff/decline`,
      { method: "POST" },
    );
  }

  /** Pending project invites for me — accept or decline below. */
  async getProjectInvites(): Promise<ProjectInvite[]> {
    return z.array(ProjectInvite).parse(await this.json(`/projects/invites`));
  }

  async acceptProjectInvite(id: string): Promise<void> {
    await this.json(`/projects/${encodeURIComponent(id)}/invite/accept`, {
      method: "POST",
    });
  }

  async declineProjectInvite(id: string): Promise<void> {
    await this.json(`/projects/${encodeURIComponent(id)}/invite/decline`, {
      method: "POST",
    });
  }

  async getProjectMembers(id: string): Promise<ProjectMembersDetail> {
    return ProjectMembersDetail.parse(
      await this.json(`/projects/${encodeURIComponent(id)}/members`),
    );
  }

  /** Add accepted friends as members (owner only) — the refreshed roster. */
  async addProjectMembers(
    id: string,
    input: AddProjectMembersRequest,
  ): Promise<ProjectMembersDetail> {
    return ProjectMembersDetail.parse(
      await this.post(`/projects/${encodeURIComponent(id)}/members`, input),
    );
  }

  /** Tune a member's capacity/working days/time off/skills (self or owner). */
  async updateProjectMember(
    id: string,
    userId: string,
    patch: UpdateProjectMemberRequest,
  ): Promise<ProjectMembersDetail> {
    return ProjectMembersDetail.parse(
      await this.patch(
        `/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
        patch,
      ),
    );
  }

  /** Remove a member (owner), or yourself (leave). */
  async removeProjectMember(id: string, userId: string): Promise<void> {
    await this.del(
      `/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
    );
  }

  /** Assign or clear a step (owner or member) — the manual pick always wins;
   *  returns the recomputed detail. */
  async assignProjectStep(
    id: string,
    sid: string,
    input: AssignProjectStepRequest,
  ): Promise<ProjectDetail> {
    return ProjectDetail.parse(
      await this.post(
        `/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(sid)}/assign`,
        input,
      ),
    );
  }

  /** "✨ Draft steps" for the project form — the reply only ever PREFILLS the
   *  editable step list; no key configured means `aiAvailable: false`. */
  async suggestProjectPlan(
    input: SuggestProjectPlanRequest,
  ): Promise<SuggestProjectPlanResponse> {
    return SuggestProjectPlanResponse.parse(
      await this.post("/projects/suggest-plan", input),
    );
  }

  // ── Project cohesion: time slices, cadences, the ledger (issue #180) ──────

  /**
   * Every one of the methods in this block is a MANUAL door. No chat tool
   * exists for any of these four entities, and per AI.md none may until its
   * form ships: the form IS the capability, and AI is only ever a faster way to
   * fill the same fields.
   */

  /** The declared split of time already committed. Pass `containerId` for one
   *  commitment's or pursuit's slices; omit it for every slice they have. */
  async getTimeSlices(containerId?: string): Promise<TimeSlice[]> {
    const qs = containerId
      ? `?containerId=${encodeURIComponent(containerId)}`
      : "";
    return z.array(TimeSlice).parse(await this.json(`/time-slices${qs}`));
  }

  async createTimeSlice(input: CreateTimeSliceRequest): Promise<TimeSlice> {
    return TimeSlice.parse(await this.post(`/time-slices`, input));
  }

  async updateTimeSlice(
    id: string,
    patch: UpdateTimeSliceRequest,
  ): Promise<TimeSlice> {
    return TimeSlice.parse(
      await this.patch(`/time-slices/${encodeURIComponent(id)}`, patch),
    );
  }

  async deleteTimeSlice(id: string): Promise<void> {
    await this.del(`/time-slices/${encodeURIComponent(id)}`);
  }

  /** A project's recurring work — a standing charge on capacity, never a step
   *  (docs/PROJECTS.md). Members may read; only the owner may change. */
  async getProjectCadences(projectId: string): Promise<ProjectCadence[]> {
    return z
      .array(ProjectCadence)
      .parse(
        await this.json(`/projects/${encodeURIComponent(projectId)}/cadences`),
      );
  }

  async addProjectCadence(
    projectId: string,
    input: CreateProjectCadenceRequest,
  ): Promise<ProjectCadence> {
    return ProjectCadence.parse(
      await this.post(
        `/projects/${encodeURIComponent(projectId)}/cadences`,
        input,
      ),
    );
  }

  async updateProjectCadence(
    projectId: string,
    cadenceId: string,
    patch: UpdateProjectCadenceRequest,
  ): Promise<ProjectCadence> {
    return ProjectCadence.parse(
      await this.patch(
        `/projects/${encodeURIComponent(projectId)}/cadences/${encodeURIComponent(cadenceId)}`,
        patch,
      ),
    );
  }

  async deleteProjectCadence(
    projectId: string,
    cadenceId: string,
  ): Promise<void> {
    await this.del(
      `/projects/${encodeURIComponent(projectId)}/cadences/${encodeURIComponent(cadenceId)}`,
    );
  }

  /** The one ledger both old log shapes collapse into. Bounded on purpose:
   *  this table generalises a log that was capped at 100 and inherits no cap. */
  async getProgressEvents(opts?: {
    subjectId?: string;
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<ProgressEvent[]> {
    const params = new URLSearchParams();
    if (opts?.subjectId) params.set("subjectId", opts.subjectId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    if (opts?.limit != null) params.set("limit", String(opts.limit));
    const qs = params.size ? `?${params.toString()}` : "";
    return z
      .array(ProgressEvent)
      .parse(await this.json(`/ledger/progress${qs}`));
  }

  /** Record that a piece of pending work moved. Corrections are negative
   *  deltas, never edits, so there is no update counterpart. */
  async recordProgress(input: RecordProgressRequest): Promise<ProgressEvent> {
    return ProgressEvent.parse(await this.post(`/ledger/progress`, input));
  }

  // ── Rhythms (the "pick it back up" tracker — docs/GOALS.md) ───────────────

  async getRhythms(): Promise<Rhythm[]> {
    return z.array(Rhythm).parse(await this.json(`/rhythms`));
  }

  async createRhythm(input: CreateRhythmRequest): Promise<Rhythm> {
    return Rhythm.parse(await this.post(`/rhythms`, input));
  }

  async updateRhythm(id: string, patch: UpdateRhythmRequest): Promise<Rhythm> {
    return Rhythm.parse(
      await this.patch(`/rhythms/${encodeURIComponent(id)}`, patch),
    );
  }

  /** An explicit "Did it" tick: repeatable within a day (each call adds one to
   *  the day's count), unlike `updateRhythm`. `day` defaults to the server's
   *  today; pass the user's local day to keep the count on the right date. */
  async tickRhythm(id: string, day?: string): Promise<Rhythm> {
    return Rhythm.parse(
      await this.post(
        `/rhythms/${encodeURIComponent(id)}/tick`,
        day ? { day } : {},
      ),
    );
  }

  async deleteRhythm(id: string): Promise<void> {
    await this.del(`/rhythms/${encodeURIComponent(id)}`);
  }

  /** "Pick it up?" suggestions — deterministic staleness ranking + seeded
   *  amenities/practices. `date` is the user's local day (weather-awareness). */
  async getRhythmSuggestions(
    date?: string,
  ): Promise<RhythmSuggestionsResponse> {
    return RhythmSuggestionsResponse.parse(
      await this.post(`/rhythms/suggest`, date ? { date } : {}),
    );
  }

  /** Save per-cycle time quotas (focused PATCH — no schedule churn). */
  async saveQuotas(quotas: ProfileQuotas): Promise<OnboardingProfile> {
    return OnboardingProfile.parse(await this.patch(`/profile/quotas`, quotas));
  }

  /** Per-cycle balance + quota adherence over a date range (≤31 days). */
  async getBalanceHistory(from: string, to: string): Promise<BalanceDay[]> {
    const params = new URLSearchParams({ from, to });
    return z
      .array(BalanceDay)
      .parse(await this.json(`/plans/balance?${params}`));
  }

  /** One warm sentence about how a cycle's hours landed (donut caption).
   *  `today` is the CLIENT's local date — it anchors the tense (present
   *  continuous for today, past for revisits, plan-speak for days ahead). */
  async getBalanceReflection(
    date: string,
    today?: string,
  ): Promise<BalanceReflectionResponse> {
    const params = new URLSearchParams({ date });
    if (today) params.set("today", today);
    return BalanceReflectionResponse.parse(
      await this.json(`/plans/balance/reflection?${params}`),
    );
  }

  // ── Social: friends, availability, meetups ───────────────────────────────

  /** Friend request by email (response never reveals account existence). */
  async sendFriendRequest(email: string): Promise<void> {
    await this.post(`/social/requests`, { email });
  }

  async getFriends(): Promise<FriendEdge[]> {
    return z.array(FriendEdge).parse(await this.json(`/social/friends`));
  }

  async acceptFriend(userId: string): Promise<void> {
    await this.post(`/social/friends/${encodeURIComponent(userId)}/accept`, {});
  }

  /** Decline a pending request or unfriend. */
  async removeFriend(userId: string): Promise<void> {
    await this.del(`/social/friends/${encodeURIComponent(userId)}`);
  }

  /** Pause/resume sharing your free/busy with this friend. */
  async setFriendSharing(userId: string, share: boolean): Promise<void> {
    await this.patch(`/social/friends/${encodeURIComponent(userId)}/sharing`, {
      share,
    });
  }

  // ── Moderation: blocking & reporting ────────────────────────────────────────

  /** The accounts you've blocked. */
  async getBlocks(): Promise<BlockedUser[]> {
    return z.array(BlockedUser).parse(await this.json(`/moderation/blocks`));
  }

  /** Block a user — severs the friendship and stops messaging both ways. */
  async blockUser(userId: string): Promise<void> {
    await this.postVoid(`/moderation/blocks/${encodeURIComponent(userId)}`, {});
  }

  async unblockUser(userId: string): Promise<void> {
    await this.del(`/moderation/blocks/${encodeURIComponent(userId)}`);
  }

  /** Report a message, user, or circle for staff review. */
  async reportContent(input: CreateReportRequest): Promise<void> {
    await this.postVoid(`/moderation/reports`, input);
  }

  /** Windows where you're BOTH free this week (free/busy only, no titles). */
  async getMutualAvailability(
    userId: string,
    days = 7,
  ): Promise<MutualFreeWindow[]> {
    return z
      .array(MutualFreeWindow)
      .parse(
        await this.json(
          `/social/availability/${encodeURIComponent(userId)}?days=${days}`,
        ),
      );
  }

  /** The hand-drawn availability graph's marks for a friend pair or a circle.
   *  Manual only — every row exists because someone drew it. Several per person
   *  per date is normal, and every server write re-merges the date, so a
   *  person's windows normally arrive disjoint and non-touching. Render them,
   *  don't assume it: nothing serializes two writers on one date, so a read can
   *  land on an overlap that the next write to that date resolves.
   *
   *  Parsed as `SavedAvailabilityMark`, so the `id` every one of these rows
   *  carries is a REQUIRED, NON-EMPTY field here rather than a hopeful one: a
   *  bar the user can see but not delete is worse than a loud failure at the
   *  boundary.
   */
  async getAvailabilityMarks(
    scope: { friend?: string; circle?: string },
    from: string,
    days = 3,
  ): Promise<SavedAvailabilityMark[]> {
    const who = scope.friend
      ? `friend=${encodeURIComponent(scope.friend)}`
      : `circle=${encodeURIComponent(scope.circle ?? "")}`;
    return z
      .array(SavedAvailabilityMark)
      .parse(
        await this.json(
          `/social/availability-marks?${who}&from=${from}&days=${days}`,
        ),
      );
  }

  /** Computed free time (schedule gaps within open hours) for the people the
   *  viewer may see — the matrix's base tint, sharing-gated. Same shape as the
   *  manual marks, so the client can merge them per person, MINUS the id:
   *  nobody drew these, so there is nothing to move or delete. That is the one
   *  reason `AvailabilityMark.id` is optional rather than required. */
  async getAvailabilityFree(
    scope: { friend?: string; circle?: string },
    from: string,
    days = 3,
  ): Promise<AvailabilityMark[]> {
    const who = scope.friend
      ? `friend=${encodeURIComponent(scope.friend)}`
      : `circle=${encodeURIComponent(scope.circle ?? "")}`;
    return z
      .array(AvailabilityMark)
      .parse(
        await this.json(
          `/social/availability-free?${who}&from=${from}&days=${days}`,
        ),
      );
  }

  /** Draw one window of "I'm free here" on a date.
   *
   *  `req.id` absent draws a NEW window — a date can hold several. `req.id`
   *  present re-draws that one (a move, a resize). Either way the server merges
   *  the date's windows afterwards, so a draw that overlaps or touches its
   *  neighbours comes back as one wider window.
   */
  async saveAvailabilityMark(
    req: SaveAvailabilityMarkRequest,
  ): Promise<SavedAvailabilityMark[] | null> {
    const body = await this.json(`/social/availability-marks`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    const day = z.array(SavedAvailabilityMark).safeParse(body);
    return day.success ? day.data : null;
  }

  /** Remove ONE drawn window, by the opaque id it came back with. Idempotent —
   *  an id that names nothing of yours is not an error. */
  async deleteAvailabilityMarkById(id: string): Promise<void> {
    await this.json(`/social/availability-marks/id/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  /** Clear EVERY window I drew on one date (the × on my lane). Unchanged: a
   *  date is still something you can wipe in one gesture. */
  async deleteAvailabilityMark(date: string): Promise<void> {
    await this.json(`/social/availability-marks/${encodeURIComponent(date)}`, {
      method: "DELETE",
    });
  }

  async getMeetups(): Promise<Meetup[]> {
    return z.array(Meetup).parse(await this.json(`/social/meetups`));
  }

  async proposeMeetup(input: ProposeMeetupRequest): Promise<Meetup> {
    return Meetup.parse(await this.post(`/social/meetups`, input));
  }

  /** Accepting writes the plan onto BOTH calendars. */
  async respondMeetup(id: string, accept: boolean): Promise<Meetup> {
    return Meetup.parse(
      await this.post(
        `/social/meetups/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`,
        {},
      ),
    );
  }

  // ── Circles, invites, open hours & hangouts ──────────────────────────────

  async getCircles(): Promise<Circle[]> {
    return z.array(Circle).parse(await this.json(`/circles`));
  }

  async getCircle(id: string): Promise<Circle> {
    return Circle.parse(await this.json(`/circles/${encodeURIComponent(id)}`));
  }

  async createCircle(input: CreateCircleRequest): Promise<Circle> {
    return Circle.parse(await this.post(`/circles`, input));
  }

  async deleteCircle(id: string): Promise<void> {
    await this.del(`/circles/${encodeURIComponent(id)}`);
  }

  /** Set/replace a circle's photo (owner only): presign → direct PUT → finalize.
   *  The bytes never proxy through the API. Returns the updated circle. */
  async uploadCircleIcon(id: string, file: Blob): Promise<Circle> {
    const base = `/circles/${encodeURIComponent(id)}/icon`;
    const presigned = PresignedUpload.parse(
      await this.post(`${base}/presign`, {
        contentType: file.type,
        size: file.size,
      }),
    );
    const put = await this.fetchImpl(presigned.uploadUrl, {
      method: "PUT",
      headers: presigned.requiredHeaders,
      body: file,
    });
    if (!put.ok) throw new Error(`Circle photo upload failed (${put.status})`);
    return Circle.parse(
      await this.post(`${base}/finalize`, { key: presigned.key }),
    );
  }

  /** Remove a circle's photo (owner only). Returns the updated circle. */
  async deleteCircleIcon(id: string): Promise<Circle> {
    const res = await this.request(`/circles/${encodeURIComponent(id)}/icon`, {
      method: "DELETE",
    });
    if (!res.ok)
      throw new Error(`Pendi API ${res.status} for delete circle icon`);
    return Circle.parse(await res.json());
  }

  async leaveCircle(id: string): Promise<void> {
    await this.post(`/circles/${encodeURIComponent(id)}/leave`, {});
  }

  /** Invite many emails to a circle (existing users AND non-users). */
  async inviteToCircle(id: string, emails: string[]): Promise<InviteResults> {
    return InviteResults.parse(
      await this.post(`/circles/${encodeURIComponent(id)}/invites`, { emails }),
    );
  }

  async removeCircleMember(circleId: string, userId: string): Promise<void> {
    await this.del(
      `/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(userId)}`,
    );
  }

  /** Share/unshare my open-hours availability with this circle. */
  async setCircleSharing(id: string, share: boolean): Promise<void> {
    await this.patch(`/circles/${encodeURIComponent(id)}/sharing`, { share });
  }

  /** Windows where every sharing circle member is free together. */
  async getCircleAvailability(
    id: string,
    days = 7,
  ): Promise<CircleAvailability> {
    return CircleAvailability.parse(
      await this.json(
        `/circles/${encodeURIComponent(id)}/availability?days=${days}`,
      ),
    );
  }

  /** Invite people as plain friends by email (no circle). */
  async inviteFriends(emails: string[]): Promise<InviteResults> {
    return InviteResults.parse(await this.post(`/invites`, { emails }));
  }

  /** Invites waiting on me — accept or decline whenever. */
  async getInvites(): Promise<IncomingInvite[]> {
    return z.array(IncomingInvite).parse(await this.json(`/invites`));
  }

  async respondInvite(id: string, accept: boolean): Promise<void> {
    await this.post(
      `/invites/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`,
      {},
    );
  }

  /** Accept an invite via the emailed link's token (after login/signup). */
  async acceptInviteToken(token: string): Promise<void> {
    await this.post(`/invites/token/${encodeURIComponent(token)}/accept`, {});
  }

  async getHangouts(circleId: string): Promise<Hangout[]> {
    return z
      .array(Hangout)
      .parse(
        await this.json(`/circles/${encodeURIComponent(circleId)}/hangouts`),
      );
  }

  async createHangout(
    circleId: string,
    input: CreateHangoutRequest,
  ): Promise<Hangout> {
    return Hangout.parse(
      await this.post(
        `/circles/${encodeURIComponent(circleId)}/hangouts`,
        input,
      ),
    );
  }

  /** RSVP "going" lands the hangout on my calendar as connection time. */
  async respondHangout(
    id: string,
    status: "going" | "declined",
  ): Promise<Hangout> {
    return Hangout.parse(
      await this.post(`/hangouts/${encodeURIComponent(id)}/rsvp`, { status }),
    );
  }

  async deleteHangout(id: string): Promise<void> {
    await this.del(`/hangouts/${encodeURIComponent(id)}`);
  }

  async getAvailabilityWindows(): Promise<AvailabilityWindow[]> {
    return z
      .array(AvailabilityWindow)
      .parse(await this.json(`/availability-windows`));
  }

  /** Replace my open-hours windows (weekly + one-time, optionally committed). */
  async setAvailabilityWindows(
    windows: AvailabilityWindowInput[],
  ): Promise<AvailabilityWindow[]> {
    return z.array(AvailabilityWindow).parse(
      await this.json(`/availability-windows`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ windows }),
      }),
    );
  }

  /** Append a single window (Days-tab "offer free time"). */
  async addAvailabilityWindow(
    window: AvailabilityWindowInput,
  ): Promise<AvailabilityWindow[]> {
    return z
      .array(AvailabilityWindow)
      .parse(await this.post(`/availability-windows`, window));
  }

  /** My own free gaps for a date — seeds the offer-slot list. */
  async getFreeGaps(date: string): Promise<FreeGap[]> {
    return z
      .array(FreeGap)
      .parse(
        await this.json(
          `/availability-windows/free-gaps?date=${encodeURIComponent(date)}`,
        ),
      );
  }

  /** Who can see my free/busy (everyone / circle / person grants). */
  async getAvailabilityGrants(): Promise<AvailabilityGrant[]> {
    return z
      .array(AvailabilityGrant)
      .parse(await this.json(`/availability-grants`));
  }

  async addAvailabilityGrant(
    req: AddAvailabilityGrantRequest,
  ): Promise<AvailabilityGrant[]> {
    return z
      .array(AvailabilityGrant)
      .parse(await this.post(`/availability-grants`, req));
  }

  async removeAvailabilityGrant(id: string): Promise<AvailabilityGrant[]> {
    return z.array(AvailabilityGrant).parse(
      await this.json(`/availability-grants/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    );
  }

  // ── Tracker comparisons (a metric friends watch together) ────────────────

  /**
   * Every method here is a MANUAL door — creating a comparison, binding your
   * tracker, inviting, leaving. Per AI.md no chat tool may own any of these:
   * the form IS the capability.
   *
   * Note the asymmetry the routes inherit from the domain. Anything that
   * changes the SHARED metric (`update`, `invite`, `delete`) is restricted to
   * whoever currently looks after the comparison — its STEWARD, which is not
   * necessarily its creator; ask the viewer's own member row (`role ===
   * 'owner'`), never `comparison.owner`, before offering one of them. Anything
   * a member does to their OWN row (`accept`, `bind`) is always theirs to do.
   * Everything but the three exits answers with the whole comparison, because
   * membership changed inside it; decline, leave and delete answer with
   * nothing, since there is either no comparison left to send or no longer a
   * viewer entitled to see it.
   */

  /** Every comparison the signed-in user is in, pending invitations included —
   *  a pending row is how the invitation itself is surfaced. */
  async listTrackerComparisons(): Promise<TrackerComparison[]> {
    return z
      .array(TrackerComparison)
      .parse(await this.json(`/tracker-comparisons`));
  }

  async getTrackerComparison(id: string): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.json(`/tracker-comparisons/${encodeURIComponent(id)}`),
    );
  }

  /** Start one, binding your own tracker in the same act — `audienceId` is a
   *  circle id or a friend's user id, read through `scope`. */
  async createTrackerComparison(
    input: CreateComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.post(`/tracker-comparisons`, input),
    );
  }

  /** Edit the shared metric (steward only — see the block above). A merge: an
   *  omitted key keeps what is stored, and `null` clears it — `target: null`
   *  removes the shared goal line, while `target: 0` is a goal of zero. */
  async updateTrackerComparison(
    id: string,
    patch: UpdateComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.patch(`/tracker-comparisons/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Steward only — ends it for everybody. A member who wants out uses
   *  {@link leaveTrackerComparison}. */
  async deleteTrackerComparison(id: string): Promise<void> {
    await this.del(`/tracker-comparisons/${encodeURIComponent(id)}`);
  }

  /**
   * Accept an invitation.
   *
   * `trackerId` is OPTIONAL here, and its absence is the whole of how somebody
   * joins as a WATCHER — seeing the participants' days while contributing none
   * of their own. Send one to join as a participant, which is also how a person
   * invited to watch chooses to contribute instead.
   *
   * It used to take a rebind's body, on the reasoning that accepting was only
   * complete once you had chosen what to compare. That stopped being true when
   * watchers arrived: a required `trackerId` cannot express the one kind of
   * member who has none. Whoever was invited as a PARTICIPANT must still send
   * one and the server refuses them without it — an empty body never quietly
   * converts somebody into a watcher. See `AcceptComparisonRequest`.
   *
   * Which one the viewer was invited as is on their OWN member row's `kind`,
   * carried on the pending row itself — read that to decide whether to show a
   * tracker picker or a plain "start watching", rather than building a form
   * that can only be refused.
   *
   * A picker shown here sends its choice HERE, not to
   * {@link bindTrackerComparisonTracker}: that call is for members and refuses a
   * row that is still pending. This one joins and binds in a single act.
   */
  async acceptTrackerComparison(
    id: string,
    input: AcceptComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.post(
        `/tracker-comparisons/${encodeURIComponent(id)}/accept`,
        input,
      ),
    );
  }

  async declineTrackerComparison(id: string): Promise<void> {
    await this.postVoid(
      `/tracker-comparisons/${encodeURIComponent(id)}/decline`,
      {},
    );
  }

  async leaveTrackerComparison(id: string): Promise<void> {
    await this.postVoid(
      `/tracker-comparisons/${encodeURIComponent(id)}/leave`,
      {},
    );
  }

  /** Swap which of your OWN trackers counts here. No owner approval is involved
   *  and nobody else's binding is yours to change — but this is a MEMBER's call,
   *  so a still-pending invitation is refused (400). Answer it with
   *  {@link acceptTrackerComparison}, which takes the same `trackerId`. */
  async bindTrackerComparisonTracker(
    id: string,
    input: BindComparisonTrackerRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.patch(
        `/tracker-comparisons/${encodeURIComponent(id)}/tracker`,
        input,
      ),
    );
  }

  /** Invite more people (steward). Ids, not emails — only someone already
   *  inside the friendship or circle can be offered a place, and anyone on
   *  either side of a block with the caller is skipped in silence. */
  async inviteToTrackerComparison(
    id: string,
    input: InviteToComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.post(
        `/tracker-comparisons/${encodeURIComponent(id)}/invite`,
        input,
      ),
    );
  }

  /**
   * Everything one chart needs over the inclusive local days `[from, to]`: each
   * accepted PARTICIPANT's series, the band the axis is fitted to, and the
   * points that sit above it. Not every member — a watcher binds nothing and
   * has no days, so they appear in `comparison.members` and nowhere in
   * `series`, which is why the two are joined on `userId` and never by index.
   * `tz` is the client's `getTimezoneOffset()` in minutes,
   * for local-day bucketing; omitted, the server buckets by its own reckoning,
   * which shifts a day's boundary for anyone not on it.
   *
   * **The whole payload is PER-VIEWER — the band included.** Members hidden
   * from the signed-in user are absent from `series` AND from the cloud the
   * band is fitted to, so a cache holding this by (comparison, window) alone is
   * only ever safe within one signed-in session. See `ComparisonBand`.
   */
  async getTrackerComparisonSeries(
    id: string,
    from: string,
    to: string,
    tz?: number,
  ): Promise<ComparisonSeriesResponse> {
    const q = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${
      tz == null ? "" : `&tz=${tz}`
    }`;
    return ComparisonSeriesResponse.parse(
      await this.json(
        `/tracker-comparisons/${encodeURIComponent(id)}/series?${q}`,
      ),
    );
  }

  // ── Watching together (one title, side by side) ──────────────────────────

  /**
   * The same block again over a TITLE rather than a metric, and deliberately
   * the same shape: every method is a MANUAL door, anything that changes the
   * shared subject is the STEWARD's (ask the viewer's own member row's
   * `role === 'owner'`, never `comparison.owner`), and anything a member does
   * to their OWN row is always theirs. Everything but the three exits answers
   * with the whole comparison; decline, leave and delete answer with nothing.
   *
   * Two differences worth carrying into a UI. **Inviting takes
   * `InviteToComparisonRequest` — the tracker comparison's own type**, because
   * naming people and the kind they join as is one question with one answer;
   * there is no `InviteToMediaComparisonRequest` to look for. And **progress is
   * a POSITION, not a series**: {@link getMediaComparisonProgress} takes no
   * window, because how far through a title somebody is has no per-day shape
   * (see `MediaComparisonMemberProgress`).
   */

  /** Every title the signed-in user is watching with somebody, pending
   *  invitations included — a pending row is how the invitation is surfaced. */
  async listMediaComparisons(): Promise<MediaComparison[]> {
    return z
      .array(MediaComparison)
      .parse(await this.json(`/media-comparisons`));
  }

  async getMediaComparison(id: string): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.json(`/media-comparisons/${encodeURIComponent(id)}`),
    );
  }

  /** Start one, binding your own copy in the same act. The TITLE is derived
   *  from `mediaId` — the server reads the identity off your row rather than
   *  taking it twice and having to choose when the two disagree. */
  async createMediaComparison(
    input: CreateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(await this.post(`/media-comparisons`, input));
  }

  /** Refresh the shared DISPLAY (steward only) — a stale title, or art the
   *  creator's row lacked. A merge: an omitted key keeps what is stored, and
   *  `imageUrl: null` drops the shared art back to each viewer's own. The
   *  title's identity is not patchable at all; a different title is a different
   *  comparison. */
  async updateMediaComparison(
    id: string,
    patch: UpdateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.patch(`/media-comparisons/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Steward only — ends it for everybody. A member who wants out uses
   *  {@link leaveMediaComparison}. */
  async deleteMediaComparison(id: string): Promise<void> {
    await this.del(`/media-comparisons/${encodeURIComponent(id)}`);
  }

  /**
   * Accept an invitation.
   *
   * `mediaId` is OPTIONAL, and its absence is the whole of how somebody joins
   * as a WATCHER — following how far the others have got while showing none of
   * their own. Send one to join as a participant, which is also how a person
   * invited to watch chooses to take part instead. Whoever was invited as a
   * PARTICIPANT must send one and the server refuses them without it: an empty
   * body never quietly converts somebody into a watcher.
   *
   * Somebody who does not track the title yet has nothing to send and needs no
   * special door — they add it to their playlist the ordinary way, then send the
   * id HERE. Not to {@link bindMediaComparisonMedia}: that call is for members,
   * and it refuses a row that is still pending. This one takes the same
   * `mediaId` and does the joining and the binding together. Accepting as a
   * watcher now and binding once they are in is the other route, but only for
   * somebody invited to WATCH — a participant invitee sending an empty body is
   * refused, as the paragraph above says.
   *
   * Which one the viewer was invited as is on their OWN member row's `kind`,
   * carried on the pending row itself.
   */
  async acceptMediaComparison(
    id: string,
    input: AcceptMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.post(
        `/media-comparisons/${encodeURIComponent(id)}/accept`,
        input,
      ),
    );
  }

  async declineMediaComparison(id: string): Promise<void> {
    await this.postVoid(
      `/media-comparisons/${encodeURIComponent(id)}/decline`,
      {},
    );
  }

  async leaveMediaComparison(id: string): Promise<void> {
    await this.postVoid(
      `/media-comparisons/${encodeURIComponent(id)}/leave`,
      {},
    );
  }

  /** Point your row at your own copy of the title. Nobody else's binding is
   *  yours to change — but this is a MEMBER's call, so a still-pending
   *  invitation is refused (400); answer it with
   *  {@link acceptMediaComparison}, which takes the same `mediaId`. There is
   *  nothing to CHOOSE — a playlist holds at most one row per title — so this is
   *  a confirmation, and the case it genuinely repairs is a binding left
   *  dangling by untracking the title and adding it back. */
  async bindMediaComparisonMedia(
    id: string,
    input: BindMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.patch(
        `/media-comparisons/${encodeURIComponent(id)}/media`,
        input,
      ),
    );
  }

  /** Invite more people (steward). Takes the tracker comparison's
   *  `InviteToComparisonRequest`, which is the same request — ids, not emails,
   *  and anyone on either side of a block with the caller is skipped in
   *  silence. */
  async inviteToMediaComparison(
    id: string,
    input: InviteToComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.post(
        `/media-comparisons/${encodeURIComponent(id)}/invite`,
        input,
      ),
    );
  }

  /**
   * Where each participant has got to: how much they have marked, how far in
   * they are, and whether they have finished.
   *
   * **No window, and no `tz`** — unlike the tracker comparison's series, which
   * buckets days in the caller's local reckoning. A position is a single state,
   * so there are no local days to bucket; the one day-shaped field
   * (`lastWatchedDay`) is already in its OWNER's local reckoning, recorded when
   * they marked it.
   *
   * Not every member appears: a watcher shows nothing, so they are in
   * `comparison.members` and nowhere in `progress`, which is why the two are
   * joined on `userId` and never by index. **The whole payload is PER-VIEWER** —
   * members hidden from the signed-in user are absent — so a cache holding it by
   * comparison id alone is only ever safe within one signed-in session.
   */
  async getMediaComparisonProgress(
    id: string,
  ): Promise<MediaComparisonProgressResponse> {
    return MediaComparisonProgressResponse.parse(
      await this.json(`/media-comparisons/${encodeURIComponent(id)}/progress`),
    );
  }

  /**
   * Which friends are also watching one title and are open to company on it —
   * the step BEFORE any comparison exists, and the answer to "we're watching
   * the same thing?".
   *
   * It carries no progress and never will: where somebody has got to is what a
   * comparison is for, and a comparison is accepted before it is read.
   *
   * **The answer is empty unless the viewer's OWN row for the title is
   * `openToCompany` too.** The disclosure is symmetric by design — nobody
   * learns what is on somebody's playlist without being findable on it
   * themselves — so an empty list is the ordinary answer, and a surface meeting
   * it should offer the toggle rather than report a failure. `MediaCompanion`
   * in `@pendi/types` states all four consent clauses.
   */
  async findMediaCompanions(
    provider: string,
    externalId: string,
  ): Promise<MediaCompanionsResponse> {
    const q = `provider=${encodeURIComponent(provider)}&externalId=${encodeURIComponent(externalId)}`;
    return MediaCompanionsResponse.parse(
      await this.json(`/media-comparisons/companions?${q}`),
    );
  }

  // ── Chat with Pendi ──────────────────────────────────────────────────────

  /** Whether the schedule-adjusting chat is available (AI key configured). */
  async getChatCapabilities(): Promise<ChatCapabilities> {
    return ChatCapabilities.parse(await this.json(`/chat/capabilities`));
  }

  async getChatHistory(): Promise<ChatMessage[]> {
    return z.array(ChatMessage).parse(await this.json(`/chat/history`));
  }

  async clearChat(): Promise<void> {
    await this.del(`/chat`);
  }

  /** Confirm ONE previewed change — commit just this card's form (not the whole
   *  turn's batch) by re-running its tool with confirm forced on. */
  async commitToolCard(commit: ChatCommitRequest): Promise<ChatCommitResult> {
    return ChatCommitResult.parse(await this.post(`/chat/commit`, commit));
  }

  /** Dismiss ONE previewed change durably — flag the stored card so a reopened
   *  or reloaded chat shows it settled ("not done") instead of re-offering the
   *  buttons. The mirror of {@link commitToolCard}. */
  async dismissToolCard(commit: ChatCommitRequest): Promise<void> {
    await this.post(`/chat/dismiss`, commit);
  }

  /** Answer a mid-turn `lookup` stream event: the results this browser got
   *  from the keyless media providers, delivered back to the waiting turn. */
  async postChatLookup(answer: ChatLookupResult): Promise<void> {
    await this.post(`/chat/lookup`, answer);
  }

  // ── Billing & entitlement (the hosted-AI paywall) ─────────────────────────
  // The paywall gates ONLY Pendi-hosted AI. BYOK / on-device are exempt — the
  // native local adapter returns a fully-entitled result so local is never
  // paywalled. `subscription.changed` (SSE) tells the client to refetch this.

  /** The signed-in user's authoritative entitlement view. */
  async getEntitlement(): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(await this.json(`/subscription`));
  }

  /** Redeem an access code (reviewer / tester bypass) → free `comp` access. */
  async redeemCode(code: string): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(
      await this.post(`/billing/redeem-code`, { code }),
    );
  }

  /**
   * Diagnostic beacon for a hosted-checkout RETURN outcome (success/fail/cancel).
   * Writes one correlatable line to the API log and returns an `eventId` the
   * return page shows the user, so a FAILED checkout is traceable instead of a
   * silent redirect. Never changes entitlement (the webhook is the one writer).
   */
  async reportCheckoutOutcome(report: {
    outcome: "succeeded" | "failed" | "cancelled" | "unknown";
    status?: string;
    reason?: string;
    params?: Record<string, string>;
  }): Promise<{ eventId: string }> {
    return (await this.post(`/billing/checkout-report`, report)) as {
      eventId: string;
    };
  }

  /** Register a store purchase with the server (which hands the receipt to
   *  RevenueCat) and reconcile entitlement. `fetchToken` — the StoreKit 2 JWS
   *  on Apple, the Play purchase token on Android — is required for a FRESH
   *  purchase (there is no client RC SDK to upload it); omit it to merely
   *  re-read state RC already knows (e.g. after a restore). The server never
   *  trusts the receipt — RC's verdict is what grants. */
  async validateIap(
    platform: "ios" | "android" | "macos",
    opts?: { fetchToken?: string; productId?: string },
  ): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(
      await this.post(`/billing/iap/validate`, { platform, ...opts }),
    );
  }

  /** Email/push the billing-management (Dodo portal) link — the escape hatch on
   *  clients that can't self-manage the sub (e.g. a Dodo sub opened on iOS). */
  async sendManagementLink(
    action?: "cancel" | "update_card" | "price_consent",
  ): Promise<{ sent: boolean }> {
    return (await this.post(
      `/billing/management-link`,
      action ? { action } : {},
    )) as { sent: boolean };
  }

  /** The public price slice the checkout / onboarding UI needs (no auth needed). */
  async getPublicBillingConfig(): Promise<PublicBillingConfig> {
    return PublicBillingConfig.parse(await this.json(`/config/billing`));
  }

  // ── Messaging (friend DMs + circle threads) ──────────────────────────────

  /** The unified chat list: the pinned AI summary, then friend/circle threads. */
  async getConversations(): Promise<ConversationSummary[]> {
    return z
      .array(ConversationSummary)
      .parse(await this.json(`/messages/conversations`));
  }

  /** A page of a thread, oldest→newest. `before` = ISO createdAt cursor (scroll-up). */
  async getMessages(
    conversationId: string,
    before?: string,
    limit = 30,
  ): Promise<MessagePage> {
    const q = new URLSearchParams({ limit: String(limit) });
    if (before) q.set("before", before);
    return MessagePage.parse(
      await this.json(
        `/messages/conversations/${encodeURIComponent(conversationId)}?${q.toString()}`,
      ),
    );
  }

  async sendDirectMessage(
    userId: string,
    body: SendMessageBody,
  ): Promise<Message> {
    return Message.parse(
      await this.post(
        `/messages/dm/${encodeURIComponent(userId)}`,
        sendPayload(body),
      ),
    );
  }

  async sendCircleMessage(
    circleId: string,
    body: SendMessageBody,
  ): Promise<Message> {
    return Message.parse(
      await this.post(
        `/messages/circle/${encodeURIComponent(circleId)}`,
        sendPayload(body),
      ),
    );
  }

  /** Fetch one message by id (used to patch the thread on `message.updated`). */
  async getMessage(messageId: string): Promise<Message> {
    return Message.parse(
      await this.json(`/messages/item/${encodeURIComponent(messageId)}`),
    );
  }

  /** Edit your own message's text. */
  async editMessage(messageId: string, text: string): Promise<Message> {
    return Message.parse(
      await this.patch(`/messages/item/${encodeURIComponent(messageId)}`, {
        text,
      }),
    );
  }

  /** Soft-delete your own message (tombstone). */
  async deleteMessage(messageId: string): Promise<void> {
    await this.del(`/messages/item/${encodeURIComponent(messageId)}`);
  }

  /** Remove link previews from your own message. */
  async clearMessageEmbeds(messageId: string): Promise<Message> {
    return Message.parse(
      await this.json(
        `/messages/item/${encodeURIComponent(messageId)}/embeds`,
        { method: "DELETE" },
      ),
    );
  }

  /** Presign a direct S3 PUT for a message attachment. */
  async presignMessageAttachment(
    req: PresignUploadRequest,
  ): Promise<PresignedUpload> {
    return PresignedUpload.parse(
      await this.post(`/messages/attachments/presign`, req),
    );
  }

  // ── Clip picker (GIFs / stickers / clips / memes via Klipy) ───────────────

  /** A page of the picker for one kind. `device` hints (viewport/screen) help
   *  the server fill Klipy's inline ad slots; they never change which content is
   *  returned. The response reports `available`/`aliveKinds` so the UI can show a
   *  precise teach panel when the server has no Klipy key. */
  async getClipFeed(opts: {
    kind: ClipKind;
    mode: ClipFeedMode;
    q?: string;
    page?: number;
    lang?: string;
    device?: {
      width?: number;
      deviceW?: number;
      deviceH?: number;
      dpr?: number;
    };
  }): Promise<ClipFeedResponse> {
    const params = new URLSearchParams({ kind: opts.kind, mode: opts.mode });
    if (opts.q) params.set("q", opts.q);
    if (opts.page) params.set("page", String(opts.page));
    if (opts.lang) params.set("lang", opts.lang);
    if (opts.device?.width)
      params.set("w", String(Math.round(opts.device.width)));
    if (opts.device?.deviceW)
      params.set("dw", String(Math.round(opts.device.deviceW)));
    if (opts.device?.deviceH)
      params.set("dh", String(Math.round(opts.device.deviceH)));
    if (opts.device?.dpr) params.set("dpr", String(opts.device.dpr));
    return ClipFeedResponse.parse(await this.json(`/clips/feed?${params}`));
  }

  /** Browse categories for a kind (tapping one searches its `query`). */
  async getClipCategories(kind: ClipKind): Promise<ClipCategoriesResponse> {
    const params = new URLSearchParams({ kind });
    return ClipCategoriesResponse.parse(
      await this.json(`/clips/categories?${params}`),
    );
  }

  /** Fire-and-forget Klipy engagement signal (view on preview, share on send). */
  async trackClip(input: ClipTrackRequest): Promise<void> {
    await this.postVoid(`/clips/track`, input);
  }

  /** Remove an item from the user's Klipy recents. */
  async removeClipRecent(kind: ClipKind, slug: string): Promise<void> {
    const params = new URLSearchParams({ kind, slug });
    await this.del(`/clips/recent?${params}`);
  }

  async markConversationRead(conversationId: string): Promise<void> {
    await this.post(
      `/messages/conversations/${encodeURIComponent(conversationId)}/read`,
      {},
    );
  }

  // ── Reactions ──────────────────────────────────────────────────────────────

  /** Add (toggle on) a reaction to a message. */
  async addReaction(messageId: string, req: AddReactionRequest): Promise<void> {
    await this.postVoid(
      `/messages/item/${encodeURIComponent(messageId)}/reactions`,
      req,
    );
  }

  /** Remove your own reaction matching `value` from a message. */
  async removeReaction(messageId: string, value: string): Promise<void> {
    const res = await this.request(
      `/messages/item/${encodeURIComponent(messageId)}/reactions`,
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ value }),
      },
    );
    if (!res.ok) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for remove reaction`,
      );
    }
  }

  // ── Media library (custom emoji / stickers / saved gifs) ────────────────────

  /** Presign a direct S3 PUT for an emoji/sticker/gif upload (transcoded server-side). */
  async presignLibraryUpload(
    req: LibraryPresignRequest,
  ): Promise<LibraryPresignResponse> {
    return LibraryPresignResponse.parse(
      await this.post(`/library/presign`, req),
    );
  }

  /** Finalize an uploaded asset into a library item (server transcodes to WebP). */
  async createLibraryItem(req: CreateLibraryItemRequest): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/items`, req));
  }

  /** Persist a baked tree as a `tree` library item: presign + direct PUT for the
   *  blob and the thumbnail, then finalize. Mirrors {@link uploadAvatar}; the
   *  bytes never proxy through the API. The on-device adapter stores them inline
   *  instead, so callers just `api.saveTree(...)` regardless of mode. */
  async saveTree(input: SaveTreeInput): Promise<LibraryItem> {
    const blobPresign = await this.presignLibraryUpload({
      contentType: LIBRARY_TREE_BLOB_MIME,
      size: input.blob.byteLength,
      kind: "tree",
    });
    const blobPut = await this.fetchImpl(blobPresign.uploadUrl, {
      method: "PUT",
      headers: blobPresign.requiredHeaders,
      body: new Blob([input.blob]),
    });
    if (!blobPut.ok) throw new Error(`Tree upload failed (${blobPut.status})`);

    const thumbPresign = await this.presignLibraryUpload({
      contentType: "image/png",
      size: input.thumbnail.byteLength,
      kind: "tree",
    });
    const thumbPut = await this.fetchImpl(thumbPresign.uploadUrl, {
      method: "PUT",
      headers: thumbPresign.requiredHeaders,
      body: new Blob([input.thumbnail]),
    });
    if (!thumbPut.ok)
      throw new Error(`Tree thumbnail upload failed (${thumbPut.status})`);

    return this.createLibraryItem({
      kind: "tree",
      scope: "user",
      keywords: input.keywords ?? [],
      rawKey: blobPresign.rawKey,
      thumbRawKey: thumbPresign.rawKey,
      treeSpec: input.spec,
    });
  }

  /** Persist a Showcase `media` item: presign + direct PUT for the raw bytes
   *  (stored as-is, never transcoded), then finalize with the client-probed
   *  metadata the server can't decode. Mirrors {@link saveTree}; the on-device
   *  adapter stores the bytes inline instead, so callers just `api.saveMedia(...)`
   *  regardless of mode. */
  async saveMedia(input: SaveMediaInput): Promise<LibraryItem> {
    const presign = await this.presignLibraryUpload({
      contentType: input.mimeType,
      size: input.bytes.byteLength,
      kind: "media",
    });
    const put = await this.fetchImpl(presign.uploadUrl, {
      method: "PUT",
      headers: presign.requiredHeaders,
      body: new Blob([input.bytes]),
    });
    if (!put.ok) throw new Error(`Media upload failed (${put.status})`);

    return this.createLibraryItem({
      kind: "media",
      scope: "user",
      keywords: input.keywords ?? [],
      rawKey: presign.rawKey,
      mimeType: input.mimeType,
      ...(input.width ? { width: input.width } : {}),
      ...(input.height ? { height: input.height } : {}),
      ...(input.durationMs != null ? { durationMs: input.durationMs } : {}),
    });
  }

  /** List the user's (+ global) library items, optionally filtered by kind. */
  async listLibraryItems(kinds?: LibraryItemKind[]): Promise<LibraryItem[]> {
    const q = kinds?.length
      ? `?kind=${encodeURIComponent(kinds.join(","))}`
      : "";
    return z.array(LibraryItem).parse(await this.json(`/library/items${q}`));
  }

  /** Resolve one visible library item by id (the Showcase widget re-resolves its
   *  stored item id to a fresh, cacheable url). Null if missing/not visible. */
  async getLibraryItem(id: string): Promise<LibraryItem | null> {
    const res = await this.request(`/library/items/${encodeURIComponent(id)}`, {
      method: "GET",
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for get library item`,
      );
    }
    return LibraryItem.parse(await res.json());
  }

  /** Replace a tree's mutable state blob (growth + settings + daily tally). The state
   *  lives on the tree library item, so every dashboard placement shares it. The
   *  client sends the whole merged object; the server stores it wholesale. */
  async updateTreeState(
    id: string,
    state: Record<string, unknown>,
  ): Promise<LibraryItem> {
    return LibraryItem.parse(
      await this.patch(`/library/items/${encodeURIComponent(id)}`, { state }),
    );
  }

  /** The lightweight emoji+sticker catalog for a user (their own items + global).
   *  Defaults to the current user; pass a `userId` to resolve a message sender's
   *  emoji (so recipients render the sender's custom emoji, like syren). */
  async getEmojiCatalog(userId?: string): Promise<EmojiCatalog> {
    const q = userId ? `?userId=${encodeURIComponent(userId)}` : "";
    return EmojiCatalog.parse(await this.json(`/library/catalog${q}`));
  }

  /** Save a Klipy pick into the library as a reusable gif. */
  async saveClipToLibrary(req: SaveClipToLibraryRequest): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/save-clip`, req));
  }

  /** Quick-add another user's custom emoji/sticker (seen in a message). */
  async saveEmojiToLibrary(
    req: SaveEmojiToLibraryRequest,
  ): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/save-emoji`, req));
  }

  /** Delete a library item you own (or a global one if you're an admin). */
  async deleteLibraryItem(id: string): Promise<void> {
    await this.del(`/library/items/${encodeURIComponent(id)}`);
  }

  // ── Card images (a picture Pendi drew, reachable by URL) ──────────────────

  /**
   * Mint a card image and get back the URL that serves it.
   *
   * The one door: everything else about a card is a GET of PNG bytes at
   * `CardImageRef.url`, unauthenticated by design, because the surfaces that
   * need the picture (a Discord embed, an image proxy) carry no session and can
   * never present one. **The id in that URL IS the capability** — a CSPRNG token
   * minted here and derived from nothing — so this method is where the whole
   * access-control story happens, and it is why the request names neither the id
   * nor the owner. A caller that could name either could mint a link to somebody
   * else's picture. See docs/CARD_IMAGES.md §"Serving the bytes".
   *
   * `kind` selects a card from `@pendi/card-images`'s registry and `spec` is
   * parsed against THAT card's schema on the far side, which is why `spec` is
   * `unknown` here: typing it would put every card in one declaration and make
   * two authors adding two cards conflict on it.
   *
   * **Adding a card to that registry is not enough to make it mintable.** The
   * API refuses any kind nobody has classified — `apps/pendi/api/src/cards/
   * card-mint-policy.ts` — because a card's `spec` arrives from the client, so
   * a card that names other people needs something server-side to check who is
   * allowed to publish it. A new card is one line there: either "this spec is
   * only ever the minter's own material", or a policy that verifies their
   * standing. The refusal is a 400 that says so by name. The rule for a
   * `watching` card is already made: only a member of the comparison whose
   * consent is still live (re-derived per mint from the friendship or circle
   * edge and the block list, never read off the membership row), naming only
   * members visible to them — so its spec must carry `comparisonId`, `viewerId`,
   * and an id on every drawn person for any of that to be checkable. The route
   * checks each drawn row rather than a list declared beside the picture, so no
   * row can be drawn without being checked. It binds **ids**: `people[].name` is
   * free client text checked by nothing, so a card can display a name its minter
   * is not entitled to; what it cannot do is carry an unauthorized identity.
   *
   * That gate checks WHOSE ROWS a card may carry, and that `viewerId` is the
   * caller. It does NOT check the numbers in `spec`, which are stored verbatim
   * — so a card carrying derived figures about other people needs the server to
   * derive them instead, or a `verify` hook on the policy. See
   * docs/CARD_IMAGES.md before adding one.
   *
   * `appearance` is a SNAPSHOT, not a lookup — the picture is drawn in the
   * viewer's theme, and the row keeps what was rendered so an old link can never
   * silently repaint. A caller with no appearance to hand (a bot, a job) passes
   * `DEFAULT_APPEARANCE` (`@pendi/types`) rather than guessing.
   *
   * What comes back is short-lived (`ttlSeconds`, 24h by default), and expiry is
   * honest about its one limit: it stops the origin serving the bytes, and it
   * does nothing about a copy an image proxy already took. Say the whole card in
   * words as well — bot-core's floor is that `CardImageRef.alt` stands alone.
   */
  async mintCardImage(input: CreateCardImageRequest): Promise<CardImageRef> {
    return CardImageRef.parse(await this.post(`/cards`, input));
  }

  // ── Chat-platform integrations ────────────────────────────────────────────
  //
  // The USER-authed surface. A bot starts a link and then hands its owner a
  // URL; the approval happens in that person's own browser, signed in as
  // themselves.
  //
  // The service trio — starting a link, checking its status, minting a session
  // — is authed by a shared secret and is deliberately NOT here. `PendiClient`
  // is user-session shaped: giving it methods that need a secret would put that
  // secret one careless import away from a browser bundle. A bot raw-fetches
  // `/integrations/service/*` with its own header (docs/BOT.md).
  //
  // `lookupIntegrationUser` is NOT part of that trio. Resolving a tagged person
  // is done with the INVOKER's own minted session, and the API answers only for
  // someone they are already friends with — so it stays here, where a user
  // session belongs.

  /**
   * What a pending link code is asking for, so the approval page can name it
   * before anybody clicks: the platform and the label the bot supplied, and
   * nothing else.
   *
   * A spent or expired code is a 404 (a `PendiApiError` with `status` 404) —
   * the page's answer is to ask for a fresh link from the bot.
   */
  async getIntegrationLinkRequest(
    code: string,
  ): Promise<IntegrationLinkRequestInfo> {
    return IntegrationLinkRequestInfo.parse(
      await this.json(`/integrations/request?code=${encodeURIComponent(code)}`),
    );
  }

  /** Every platform account this person has connected. */
  async listIntegrations(): Promise<IntegrationLink[]> {
    return z.array(IntegrationLink).parse(await this.json(`/integrations`));
  }

  /** Approve a pending link, as the signed-in user. Single-use: the code is
   *  spent by the attempt, so a failure means asking the bot for a new one. */
  async approveIntegrationLink(
    input: ApproveIntegrationLinkRequest,
  ): Promise<IntegrationLink> {
    return IntegrationLink.parse(
      await this.post(`/integrations/approve`, input),
    );
  }

  /** Disconnect one link — the bot stops being able to act as this person on
   *  that platform, immediately. */
  async deleteIntegrationLink(id: string): Promise<void> {
    await this.del(`/integrations/${encodeURIComponent(id)}`);
  }

  /**
   * Who a platform id belongs to — "the person I just tagged, is that someone I
   * can plan with?".
   *
   * Called with the INVOKER's own session, never a service secret, and answered
   * only when the target has linked that platform account AND has an accepted
   * friendship with the caller. Both halves matter: a platform id maps to a
   * person's real name, so an unauthenticated or ungated version of this would
   * be a people-search primitive built out of somebody's Discord handle. It
   * says a name and nothing else, for someone who already knows them.
   */
  async lookupIntegrationUser(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<IntegrationLookupResponse> {
    const q = `platform=${encodeURIComponent(platform)}&platformUserId=${encodeURIComponent(platformUserId)}`;
    return IntegrationLookupResponse.parse(
      await this.json(`/integrations/lookup?${q}`),
    );
  }

  /**
   * One conversational turn, streamed. Yields typed events: `text` deltas,
   * `tool_start`/`tool_result` activity, `plan_updated` (refresh the day!),
   * `error`, and a final `done`. `health` is the compact device summary
   * (native mobile) so the assistant plans with real sleep/workout data.
   *
   * `opts.lookups` says whether THIS caller can answer a mid-turn `lookup`
   * event — the browser-side media search the server delegates back over the
   * stream, run on the user's own IP with no key. It defaults to true because
   * every app shell can. A caller that consumes the stream without a lookup
   * handler must pass `false`: the server otherwise waits on an answer that
   * will never arrive, and the turn stalls rather than degrading.
   */
  async *chatStream(
    message: string,
    signal?: AbortSignal,
    health?: HealthSnapshot,
    opts?: { onboarding?: boolean; lookups?: boolean },
  ): AsyncGenerator<ChatStreamEvent> {
    const headers = new Headers({
      "content-type": "application/json",
      accept: "text/event-stream",
    });
    const token = this.currentToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    // Ship the user's actual wall clock with every turn so "right now" is
    // never a question the assistant has to ask.
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const client = {
      localTime: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
      weekday: now.toLocaleDateString("en", { weekday: "long" }),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    const res = await this.fetchImpl(`${this.resolveBaseUrl()}/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        message,
        client,
        ...(health ? { health } : {}),
        // First-run setup: the server opens by asking about commitments,
        // practices, and amenities, and fills each via the tools.
        ...(opts?.onboarding ? { onboarding: true } : {}),
        // Whether this client answers mid-turn `lookup` events (browser-side
        // keyless media search on the user's own IP) — see the pendi-chat
        // handler. True unless the caller says it cannot.
        lookups: opts?.lookups ?? true,
      }),
      signal,
    });
    if (!res.ok || !res.body) {
      // A paywall/quota rejection lands before the stream opens (guards run
      // first) — surface it typed so the chat shows an upsell (402) or a warm
      // limit notice (429) rather than a generic "couldn't reach Pendi".
      let text = "";
      try {
        text = await res.text();
      } catch {
        /* body unreadable */
      }
      const gate = this.aiGateError(res.status, text);
      if (gate) throw gate;
      throw new Error(`Pendi API ${res.status} ${res.statusText} for /chat`);
    }
    yield* this.sseFrames(res, ChatStreamEvent);
  }

  /**
   * The aggregate live-updates stream. Opens one long-lived SSE connection and
   * yields typed events whose audience includes the signed-in user (circle /
   * social changes made by anyone they share state with). Like {@link chatStream}
   * this uses fetch (not EventSource) so it can carry the bearer token, which
   * also makes it work in the Tauri shell. The generator ends when the stream
   * closes or `signal` aborts; callers reconnect with backoff.
   */
  async *subscribeUpdates(signal?: AbortSignal): AsyncGenerator<RealtimeEvent> {
    const headers = new Headers({ accept: "text/event-stream" });
    const token = this.currentToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    const res = await this.fetchImpl(
      `${this.resolveBaseUrl()}/realtime/stream`,
      {
        method: "GET",
        headers,
        signal,
      },
    );
    if (!res.ok || !res.body) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for /realtime/stream`,
      );
    }
    yield* this.sseFrames(res, RealtimeEvent);
  }
}
