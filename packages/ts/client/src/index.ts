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
  type ClientClock,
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
  type ChatCommitBody,
  type ChatPlatformKind,
} from "@pendi/types";

export type SendMessageBody = z.input<typeof SendMessageRequest>;

function sendPayload(b: SendMessageBody): Record<string, unknown> {
  return {
    ...(b.text ? { text: b.text } : {}),
    ...(b.attachments?.length ? { attachments: b.attachments } : {}),
    ...(b.replyToIds?.length ? { replyToIds: b.replyToIds } : {}),
    ...(b.clientMsgId ? { clientMsgId: b.clientMsgId } : {}),
  };
}

/** This process's own wall clock — right for a caller running where the user
 *  is, wrong for one running anywhere else. */
function processClock(): ClientClock {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    localTime: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    weekday: now.toLocaleDateString("en", { weekday: "long" }),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export type { ConnectivityMode } from "@pendi/types";

/** 402 body code. The client answers it with a warm upsell, never a raw
 *  "unavailable". Mirrors the API's constant. */
export const AI_ENTITLEMENT_REQUIRED = "AI_ENTITLEMENT_REQUIRED";
/** 429 body code — an entitled user over their token budget or burst cap. The
 *  answer is a warm "resets in N" and NEVER an upsell: this user already pays.
 *  Mirrors the API's constant. */
export const AI_QUOTA_EXCEEDED = "AI_QUOTA_EXCEEDED";

/**
 * Thrown by hosted-AI calls the paywall/quota layer rejects (402/429). An
 * accelerator with a deterministic fallback — motivation lines, "more ideas",
 * the re-tune judge — swallows this and degrades rather than surfacing it.
 */
export class PendiAiError extends Error {
  readonly code: typeof AI_ENTITLEMENT_REQUIRED | typeof AI_QUOTA_EXCEEDED;
  readonly status: number;
  /** Present on a quota (429) rejection, when the server knew it. */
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
  get isEntitlement(): boolean {
    return this.code === AI_ENTITLEMENT_REQUIRED;
  }
  get isQuota(): boolean {
    return this.code === AI_QUOTA_EXCEEDED;
  }
}

/**
 * Any non-OK response that isn't a typed AI-gate error ({@link PendiAiError}).
 * Carries `status` plus the JSON body's `code`/`message`, so a caller branches
 * on a named failure — the 409 `IAP_ACCOUNT_MISMATCH` from
 * `POST /billing/iap/validate` — rather than string-matching a message.
 */
export class PendiApiError extends Error {
  readonly status: number;
  readonly code?: string;
  /** The JSON body's `message` — the server's own reason, not this Error's. */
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

export type TokenSource = string | (() => string | undefined);

/**
 * Configuration for a {@link PendiClient}, which is backend-agnostic: `baseUrl`
 * may be the hosted API or any self-hosted one, and in BYOK / on-device modes
 * the host app routes requests locally instead — see docs/ARCHITECTURE.md.
 */
export interface PendiClientOptions {
  /** A getter re-points a live client (the native shell's custom servers). */
  baseUrl: string | (() => string);
  mode?: ConnectivityMode;
  token?: TokenSource;
  fetch?: typeof fetch;
  /** Fired once, on a 403 `ACCOUNT_SUSPENDED` — sign the user out. */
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
    // A suspended account 403s EVERY domain endpoint with this code.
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

  /** NestJS puts the reason in `message` — a string, or an array of validation
   *  issues — and machine codes in `code`. */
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
    // A nullable GET (a day with no journal entry) answers an empty 200 body,
    // which `res.json()` rejects — so read text and treat blank as `null`.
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

  /** `allow404` treats a missing target as success (idempotent deletes). */
  private async del(
    path: string,
    opts?: { allow404?: boolean },
  ): Promise<void> {
    const res = await this.request(path, { method: "DELETE" });
    if (!res.ok && !(opts?.allow404 && res.status === 404)) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for ${path}`);
    }
  }

  /** Each frame as `{ type, ...payload }` validated against `schema`; anything
   *  that fails is dropped, as are heartbeats. The caller guarantees `res.body`. */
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

  // Accounts, sessions and password reset are Better Auth's, at `/api/auth/*`;
  // clients pass the bearer token it mints in as `token`.

  async getProfile(): Promise<OnboardingProfile | null> {
    const res = await this.request(`/profile`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for /profile`);
    }
    return OnboardingProfile.parse(await res.json());
  }

  async saveProfile(profile: OnboardingProfile): Promise<OnboardingProfile> {
    return OnboardingProfile.parse(await this.post(`/profile`, profile));
  }

  async getDashboards(): Promise<DashboardState | null> {
    const res = await this.request(`/dashboards`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(
        `Pendi API ${res.status} ${res.statusText} for /dashboards`,
      );
    }
    // Nest serializes the controller's `null` as an EMPTY 200 body.
    const text = await res.text();
    if (!text) return null;
    const body: unknown = JSON.parse(text);
    if (body == null) return null;
    const parsed = DashboardState.safeParse(body);
    return parsed.success ? parsed.data : null;
  }

  /** Upserts the whole state — last write wins. */
  async saveDashboards(state: DashboardState): Promise<void> {
    const body = JSON.stringify(state);
    // Survive document teardown (the store flushes on pagehide). Browsers
    // enforce the ~64 KiB keepalive cap in UTF-8 BYTES and reject an over-cap
    // request outright, so measure bytes and let a big board go the normal way.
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

  /** `session` groups an autocomplete burst with its later `placeDetails` call,
   *  which is how Google bills it. */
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

  /** Coordinates for a picked candidate; only needed for the ones that arrive
   *  without inline coords. **The blanket catch is unique to this read** — every
   *  other nullable read here swallows only the statuses it names
   *  ({@link getAvatarUrl} hides 403 and 404) and surfaces the rest. */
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
   * Weather for a place that is not the profile's location — the day plan
   * already carries the home reading. The label alone is enough; the server
   * geocodes it. `null` is a real answer, not a failure: dates outside
   * Open-Meteo's range (≈3 months back, 16 days ahead) have no reading.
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

  /** Presign → direct PUT to S3 → finalize; the bytes never proxy through the API. */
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

  /** With `userId`, a friend or circle-mate's avatar — 403 (not allowed) and
   *  404 (none) both resolve to null. */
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

  async deleteAvatar(): Promise<void> {
    await this.del(`/profile/avatar`, { allow404: true });
  }

  /** Step 1: the caller PUTs to `uploadUrl`, then {@link finalizeStory} publishes. */
  async presignStory(
    input: CreateStoryPresignRequest,
  ): Promise<StoryPresignResponse> {
    return StoryPresignResponse.parse(
      await this.post(`/stories/presign`, input),
    );
  }

  async finalizeStory(input: FinalizeStoryRequest): Promise<StorySlide> {
    return StorySlide.parse(await this.post(`/stories/finalize`, input));
  }

  async getStoryFeed(): Promise<StoryFeed> {
    return StoryFeed.parse(await this.json(`/stories/feed`));
  }

  async getMyStory(): Promise<MyStory> {
    return MyStory.parse(await this.json(`/stories/mine`));
  }

  /** One author's active slides, filtered to what the viewer may see. */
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

  async markStorySeen(id: string): Promise<void> {
    await this.postVoid(`/stories/${encodeURIComponent(id)}/seen`, {});
  }

  async deleteStory(id: string): Promise<void> {
    await this.del(`/stories/${encodeURIComponent(id)}`, { allow404: true });
  }

  /** Idempotent. */
  async registerDevice(req: RegisterDeviceRequest): Promise<void> {
    await this.post(`/notifications/devices`, req);
  }

  async unregisterDevice(req: UnregisterDeviceRequest): Promise<void> {
    await this.postVoid(`/notifications/devices/unregister`, req);
  }

  async getNotificationPrefs(): Promise<NotificationPrefs> {
    return NotificationPrefs.parse(await this.json(`/notifications/prefs`));
  }

  /** A PATCH in PUT's clothing: send only the categories you are changing and
   *  the rest keep their stored answers. A full object still satisfies it. */
  async setNotificationPrefs(
    prefs: UpdateNotificationPrefsRequest,
  ): Promise<NotificationPrefs> {
    return NotificationPrefs.parse(
      await this.put(`/notifications/prefs`, prefs),
    );
  }

  /** The nightly window where nothing buzzes — separate from the per-category
   *  prefs because it cuts across all of them. */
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

  /** Null when web push is switched off. */
  async getVapidKey(): Promise<string | null> {
    return VapidKeyResponse.parse(await this.json(`/notifications/vapid`))
      .publicKey;
  }

  /** Admin-managed; empty when nothing is set or it is disabled. */
  async getSupportConfig(): Promise<SupportConfig> {
    return SupportConfig.parse(await this.json(`/config/support`));
  }

  /** Admin-managed; empty when nothing is set. */
  async getBrandConfig(): Promise<BrandConfig> {
    return BrandConfig.parse(await this.json(`/config/brand`));
  }

  /** The static-asset cache epoch. Empty is the meaningful default: the app
   *  stamps NOTHING onto its asset URLs, so a deployment that never needed a
   *  bust serves the exact URLs nginx and the CDN already hold. */
  async getAssetConfig(): Promise<AssetConfig> {
    return AssetConfig.parse(await this.json(`/config/assets`));
  }

  /** The SAME cap the server enforces, so the client can gate before uploading. */
  async getMediaConfig(): Promise<MediaConfig> {
    return MediaConfig.parse(await this.json(`/config/media`));
  }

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

  /** `refine: false` → the deterministic plan only, zero AI credits;
   *  `refresh: true` bypasses the server's AI-copy cache. `health` is
   *  request-scoped: it shapes the curve and is never persisted. */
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

  /** Sync this device's snapshot so other devices see the same sleep guidance. */
  async saveHealthSnapshot(snapshot: HealthSnapshot): Promise<void> {
    await this.json(`/health/snapshot`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(snapshot),
    });
  }

  async getHealthSnapshot(): Promise<HealthSnapshot | null> {
    const res = (await this.json(`/health/snapshot`)) as {
      snapshot: unknown;
    };
    if (!res?.snapshot) return null;
    const parsed = HealthSnapshot.safeParse(res.snapshot);
    return parsed.success ? parsed.data : null;
  }

  async deleteHealthSnapshot(): Promise<void> {
    await this.del(`/health/snapshot`);
  }

  /** A paywall/quota rejection degrades to "don't offer a re-tune", not an error. */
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

  async saveOverride(input: SaveOverrideRequest): Promise<void> {
    await this.post(`/plans/override`, input);
  }

  async deleteOverride(date: string, uid: string): Promise<void> {
    await this.del(`/plans/override/${date}/${encodeURIComponent(uid)}`);
  }

  async getSchedule(date?: string): Promise<ScheduleVersion> {
    const q = date ? `?date=${date}` : "";
    return (await this.json(`/plans/schedule${q}`)) as ScheduleVersion;
  }

  /** Append-only. A temporary version is a higher priority plus a date range. */
  async updateSchedule(input: ScheduleUpdateRequest): Promise<ScheduleVersion> {
    return (await this.post(`/plans/schedule`, input)) as ScheduleVersion;
  }

  /** A full reset: wipes every schedule version and upcoming per-day edit, then
   *  regenerates from the current profile. */
  async recreateSchedule(): Promise<ScheduleVersion> {
    return (await this.post(`/plans/schedule/recreate`, {})) as ScheduleVersion;
  }

  /** The clashes themselves ride on the generated day; these suppress the ones
   *  already settled. */
  async getPlanConflictDecisions(): Promise<PlanConflictDecision[]> {
    return z
      .array(PlanConflictDecision)
      .parse(await this.json(`/plans/conflicts/decisions`));
  }

  /** Idempotent: answering the same clash twice replaces. */
  async savePlanConflictDecision(
    input: SavePlanConflictDecisionRequest,
  ): Promise<PlanConflictDecision> {
    return PlanConflictDecision.parse(
      await this.post(`/plans/conflicts/decisions`, input),
    );
  }

  /** The clash starts being surfaced again. */
  async removePlanConflictDecision(key: string): Promise<void> {
    await this.del(`/plans/conflicts/decisions/${encodeURIComponent(key)}`, {
      allow404: true,
    });
  }

  /** The value a user pastes into another calendar app. External calendar
   *  clients cannot send a bearer token, so the token in the URL IS the
   *  credential: treat it as a secret, and revoke it by rotating. */
  calendarFeedUrl(token: string): string {
    return `${this.resolveBaseUrl()}/calendar/feed/${encodeURIComponent(token)}.ics`;
  }

  /** Shareable by design — it says only WHEN, never WHAT — but still a
   *  capability: rotating it revokes it. */
  calendarPublicFeedUrl(token: string): string {
    return `${this.resolveBaseUrl()}/calendar/public/${encodeURIComponent(token)}.ics`;
  }

  /** Minted on first read. Carries the public busy link too, once switched on. */
  async getCalendarFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(await this.json(`/calendar/feed`));
  }

  /** Instantly invalidates every existing subscriber. */
  async rotateCalendarFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/rotate`, {}),
    );
  }

  /** Off by default. Idempotent. */
  async enableCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/enable`, {}),
    );
  }

  /** The URL stops resolving immediately, and switching back on later mints a
   *  NEW one rather than resurrecting the retired link. */
  async disableCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/disable`, {}),
    );
  }

  async rotateCalendarPublicFeed(): Promise<CalendarFeedResponse> {
    return CalendarFeedResponse.parse(
      await this.post(`/calendar/feed/public/rotate`, {}),
    );
  }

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

  /** Sends the document text rather than multipart, so the identical call works
   *  on-device with no server (`parseIcs`, `@pendi/engine`). */
  async importCalendarFile(
    input: ImportCalendarFileRequest,
  ): Promise<CalendarSyncResult> {
    return CalendarSyncResult.parse(
      await this.post(`/calendar-sources/import`, input),
    );
  }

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

  /** One day, or the inclusive range `from`..`to`. */
  async getExternalEvents(from: string, to?: string): Promise<ExternalEvent[]> {
    const q = to ? `?from=${from}&to=${to}` : `?date=${from}`;
    return z
      .array(ExternalEvent)
      .parse(await this.json(`/calendar-sources/events${q}`));
  }

  /** Empty when no key is configured, and a paywall/quota rejection degrades to
   *  that same empty answer rather than erroring. `profile` carries the
   *  in-progress onboarding form, for suggestions asked for before a profile row
   *  exists; omit it once one does. */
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

  /** Null when no key is configured, or the hosted user is unentitled or over
   *  quota — the caller falls back to its own deterministic lines, which this
   *  never gates. */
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

  async enrichAmenity(label: string): Promise<EnrichAmenityResponse> {
    return EnrichAmenityResponse.parse(
      await this.post(`/amenities/enrich`, { label }),
    );
  }

  /** Across whichever providers have keys. */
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

  async trackMedia(input: TrackMediaRequest): Promise<TrackedMedia> {
    return TrackedMedia.parse(await this.post(`/media/track`, input));
  }

  async updateTrackedMedia(
    id: string,
    input: UpdateTrackedRequest,
  ): Promise<TrackedMedia> {
    // The client's LOCAL day — the server cannot know the caller's timezone.
    const body = { ...input, captureDay: input.captureDay ?? localDayISO() };
    return TrackedMedia.parse(
      await this.patch(`/media/track/${encodeURIComponent(id)}`, body),
    );
  }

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

  async getMediaCoverOptions(id: string): Promise<CoverOptionsResponse> {
    return CoverOptionsResponse.parse(
      await this.json(`/media/track/${encodeURIComponent(id)}/covers`),
    );
  }

  /** A provider alternative, or an owned library item linked as a custom cover. */
  async setMediaCover(
    id: string,
    input: SetCoverRequest,
  ): Promise<TrackedMedia> {
    return TrackedMedia.parse(
      await this.post(`/media/track/${encodeURIComponent(id)}/cover`, input),
    );
  }

  /** Unlinks the custom cover; the library item itself stays. */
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

  /** Defaults to the next two weeks. */
  async getReleases(from?: string, to?: string): Promise<MediaRelease[]> {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.size ? `?${params}` : "";
    return z.array(MediaRelease).parse(await this.json(`/media/releases${qs}`));
  }

  async getReaderState(): Promise<ReaderState> {
    return ReaderState.parse(await this.json(`/feeds/reader`));
  }

  /** The server validates, registers and ingests in the one call. */
  async subscribeFeed(input: SubscribeFeedRequest): Promise<FeedSubscription> {
    return FeedSubscription.parse(
      await this.post(`/feeds/subscriptions`, input),
    );
  }

  async unsubscribeFeed(feedId: string): Promise<void> {
    await this.del(`/feeds/subscriptions/${encodeURIComponent(feedId)}`);
  }

  async updateSubscription(
    feedId: string,
    patch: { folderId?: string | null; order?: number },
  ): Promise<void> {
    await this.patchVoid(
      `/feeds/subscriptions/${encodeURIComponent(feedId)}`,
      patch,
    );
  }

  /** Send the COMPLETE ordered membership of one group, never a delta. */
  async reorderSubscriptions(
    folderId: string | null,
    feedIds: string[],
  ): Promise<void> {
    await this.postVoid(`/feeds/subscriptions/reorder`, { folderId, feedIds });
  }

  async createFolder(input: CreateReaderFolderRequest): Promise<ReaderFolder> {
    return ReaderFolder.parse(await this.post(`/feeds/folders`, input));
  }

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

  /** `before` is the oldest item already loaded — its `publishedAt` and `guid` —
   *  and pages backwards; omit it for the first page. */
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

  async refreshFeeds(): Promise<{ added: number }> {
    return (await this.post(`/feeds/refresh`, {})) as { added: number };
  }

  async getFeedRecommendations(): Promise<FeedRecommendation[]> {
    return z
      .array(FeedRecommendation)
      .parse(await this.json(`/feeds/recommendations`));
  }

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

  /** Pending and delivered; dismissed ones are hidden. */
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

  async recordFocus(input: RecordFocusRequest): Promise<FocusSession> {
    return FocusSession.parse(await this.post(`/focus`, input));
  }

  async getFocusSessions(date?: string): Promise<FocusSession[]> {
    const qs = date ? `?date=${date}` : "";
    return z.array(FocusSession).parse(await this.json(`/focus${qs}`));
  }

  // The live timer is one row on the server, not a countdown in a component:
  // every device renders the SAME session and none of them ticks (callers draw
  // it with `deriveFocusNow`, @pendi/types). Every mutation carries the
  // `version` the caller last rendered, and a 409 `FOCUS_VERSION_CONFLICT`
  // carries the FRESH state in its body — so re-render from it, never retry.

  async getLiveFocus(): Promise<LiveFocusSession | null> {
    const raw = await this.json(`/focus/live`);
    return raw ? LiveFocusSession.parse(raw) : null;
  }

  /** 409 `FOCUS_ALREADY_ACTIVE` unless `replace` is set. */
  async startFocus(input: StartFocusRequest): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(await this.post(`/focus/live/start`, input));
  }

  /** Holds the current phase, keeping its remainder. */
  async pauseFocus(version: number): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(
      await this.post(`/focus/live/pause`, { version }),
    );
  }

  async resumeFocus(version: number): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(
      await this.post(`/focus/live/resume`, { version }),
    );
  }

  /** An absent key leaves the link alone; an explicit `null` REMOVES it. */
  async updateLiveFocus(
    patch: UpdateLiveFocusRequest,
  ): Promise<LiveFocusSession> {
    return LiveFocusSession.parse(await this.patch(`/focus/live`, patch));
  }

  /** `recorded` comes back only when something was worth keeping — an abandon,
   *  or a finish with no completed interval, records nothing. */
  async stopFocus(input: StopFocusRequest): Promise<StopFocusResponse> {
    return StopFocusResponse.parse(await this.post(`/focus/live/stop`, input));
  }

  async getExamPlans(): Promise<ExamPlan[]> {
    return z.array(ExamPlan).parse(await this.json(`/exams/plans`));
  }

  async createExamPlan(input: CreateExamPlanRequest): Promise<ExamPlan> {
    return ExamPlan.parse(await this.post(`/exams/plans`, input));
  }

  async updateExamPlan(
    id: string,
    patch: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    return ExamPlan.parse(
      await this.patch(`/exams/plans/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Practice re-pins to the actual sitting time. */
  async confirmExamPlan(
    id: string,
    input: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    return ExamPlan.parse(
      await this.post(`/exams/plans/${encodeURIComponent(id)}/confirm`, input),
    );
  }

  /** Takes everything it created with it — pursuit, blocks, reminders. */
  async deleteExamPlan(id: string): Promise<void> {
    await this.del(`/exams/plans/${encodeURIComponent(id)}`);
  }

  /** Prefill for the exam form; `aiAvailable: false` when no key is configured. */
  async suggestExam(label: string): Promise<ExamSuggestion> {
    return ExamSuggestion.parse(await this.post(`/exams/suggest`, { label }));
  }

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

  async getPursuitCoverOptions(id: string): Promise<CoverOptionsResponse> {
    return CoverOptionsResponse.parse(
      await this.json(`/pursuits/${encodeURIComponent(id)}/covers`),
    );
  }

  /** A provider alternative, or an owned library item (the asset is untouched). */
  async setPursuitCover(id: string, input: SetCoverRequest): Promise<Pursuit> {
    return Pursuit.parse(
      await this.post(`/pursuits/${encodeURIComponent(id)}/cover`, input),
    );
  }

  /** Unlinks the custom cover; the library item itself stays. */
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

  /** What actually happened in a cycle — reality the plan cannot see. */
  async logCycleActuals(input: LogCycleActualsRequest): Promise<CycleActuals> {
    return CycleActuals.parse(await this.post(`/plans/balance/log`, input));
  }

  /** Null when nothing was written that day — an empty 200, not a 404. */
  async getJournal(date: string): Promise<JournalEntry | null> {
    const raw = await this.json(`/journal/${encodeURIComponent(date)}`);
    return raw ? JournalEntry.parse(raw) : null;
  }

  /** Inclusive ISO dates at both ends. */
  async getJournalRange(from: string, to: string): Promise<JournalEntry[]> {
    return z
      .array(JournalEntry)
      .parse(await this.json(`/journal?from=${from}&to=${to}`));
  }

  async saveJournal(input: SaveJournalRequest): Promise<JournalEntry> {
    return JournalEntry.parse(await this.post(`/journal`, input));
  }

  /** Merges into the date's entry rather than replacing it, unlike
   *  {@link saveJournal}. */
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

  /** Each row carries its full series blob. */
  async listTrackers(): Promise<Tracker[]> {
    return z.array(Tracker).parse(await this.json(`/tracker`));
  }

  /**
   * **Against the API a missing tracker THROWS a 404 — it never arrives as
   * `null`**, so "it was deleted" is `err.status === 404`, and
   * `(await getTracker(id)) ?? gone` is a branch the server can never take. The
   * `| null` belongs to the other end of this port: a host app implementing the
   * surface locally may answer `null` for a row it does not have. Contrast
   * {@link getLiveFocus} and {@link getJournal}, whose endpoints really do.
   */
  async getTracker(id: string): Promise<Tracker | null> {
    const raw = await this.json(`/tracker/${encodeURIComponent(id)}`);
    return raw ? Tracker.parse(raw) : null;
  }

  async createTracker(input: CreateTrackerRequest): Promise<Tracker> {
    return Tracker.parse(await this.post(`/tracker`, input));
  }

  /** `data` REPLACES the series wholesale — the retroactive edit. */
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
   * Move ONE day by a signed amount — the tap. Not {@link updateTracker}, which
   * replaces the whole series, so two taps that both read `3` both write `4`
   * and one is lost. Negative undoes; the result floors at 0, and a 0 leaves
   * the day un-logged rather than storing a zero. Manual trackers only.
   */
  async logTracker(
    id: string,
    input: LogTrackerRequest,
  ): Promise<LogTrackerResponse> {
    return LogTrackerResponse.parse(
      await this.post(`/tracker/${encodeURIComponent(id)}/log`, input),
    );
  }

  /** The write path for the `api` source. */
  async ingestTracker(
    id: string,
    input: IngestTrackerRequest,
  ): Promise<Tracker> {
    return Tracker.parse(
      await this.post(`/tracker/${encodeURIComponent(id)}/ingest`, input),
    );
  }

  /** `tz` is the client's `getTimezoneOffset()` in MINUTES, for local-day
   *  bucketing. */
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

  /** An AD-HOC signal's per-day series — no saved tracker needed. */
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

  async listTrackerSignals(): Promise<TrackerSignalDef[]> {
    const raw = await this.json(`/tracker/signals`);
    return Array.isArray(raw) ? (raw as TrackerSignalDef[]) : [];
  }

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

  /** Stamps the client's LOCAL day, so the capture lands on the right date. */
  async markActivity(input: MarkActivityRequest): Promise<void> {
    await this.post(`/tracker/mark`, {
      ...input,
      day: input.day ?? localDayISO(),
    });
  }

  /** The COMPLETE shelf, in its new order. */
  async reorderPursuits(input: ReorderPursuitsRequest): Promise<Pursuit[]> {
    return z.array(Pursuit).parse(await this.post(`/pursuits/reorder`, input));
  }

  /** Either a delta or an absolute current. */
  async logPursuitProgress(
    id: string,
    input: LogPursuitProgressRequest,
  ): Promise<Pursuit> {
    return Pursuit.parse(
      await this.post(`/pursuits/${encodeURIComponent(id)}/log`, input),
    );
  }

  /** Existing watch progress is credited, so this never starts at 0%. */
  async promoteMediaToPursuit(input: PromotePursuitRequest): Promise<Pursuit> {
    return Pursuit.parse(await this.post(`/pursuits/from-media`, input));
  }

  async getPursuitSuggestions(): Promise<PursuitSuggestionsResponse> {
    return PursuitSuggestionsResponse.parse(
      await this.post(`/pursuits/suggest`, {}),
    );
  }

  /** A temporary ranged schedule version. Discretionary blocks pause for its
   *  duration and return afterwards. */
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

  /** Open-ended setup (an amenity) or finishable story (a pursuit)? */
  async classifyGame(title: string): Promise<ClassifyGameResponse> {
    return ClassifyGameResponse.parse(
      await this.post(`/pursuits/classify`, { title }),
    );
  }

  async getProjects(): Promise<ProjectListItem[]> {
    return z.array(ProjectListItem).parse(await this.json(`/projects`));
  }

  async createProject(input: CreateProjectRequest): Promise<ProjectDetail> {
    return ProjectDetail.parse(await this.post(`/projects`, input));
  }

  /** The schedule is recomputed on every read, so it is never stale. */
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

  /** The COMPLETE shelf, in its new order. */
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

  /** Topology still wins over the requested order. */
  async reorderProjectSteps(
    id: string,
    input: ReorderProjectStepsRequest,
  ): Promise<void> {
    await this.postVoid(
      `/projects/${encodeURIComponent(id)}/steps/reorder`,
      input,
    );
  }

  /** Log minutes on a step and/or mark it done. */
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

  /** Owner only, and only friends who have accepted. */
  async addProjectMembers(
    id: string,
    input: AddProjectMembersRequest,
  ): Promise<ProjectMembersDetail> {
    return ProjectMembersDetail.parse(
      await this.post(`/projects/${encodeURIComponent(id)}/members`, input),
    );
  }

  /** Self or owner. */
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

  async removeProjectMember(id: string, userId: string): Promise<void> {
    await this.del(
      `/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
    );
  }

  /** Owner or member, and the manual pick always wins over the division. */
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

  /** Only ever PREFILLS the editable step list. `aiAvailable: false` when no
   *  key is configured. */
  async suggestProjectPlan(
    input: SuggestProjectPlanRequest,
  ): Promise<SuggestProjectPlanResponse> {
    return SuggestProjectPlanResponse.parse(
      await this.post("/projects/suggest-plan", input),
    );
  }

  /** The declared split of time already committed. `containerId` narrows to one
   *  commitment's or pursuit's slices; omit it for all of them. */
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

  /** A standing charge on capacity, never a step (docs/PROJECTS.md). Members
   *  may read; only the owner may change. */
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

  /** Bounded on purpose — this table has no natural cap of its own. */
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

  /** Corrections are negative deltas, never edits, so there is no update
   *  counterpart. */
  async recordProgress(input: RecordProgressRequest): Promise<ProgressEvent> {
    return ProgressEvent.parse(await this.post(`/ledger/progress`, input));
  }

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

  /** Repeatable within a day — each call adds one to that day's count, unlike
   *  {@link updateRhythm}. `day` defaults to the SERVER's today, so pass the
   *  user's local day to keep the count on the right date. */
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

  /** Deterministic staleness ranking plus seeded amenities. `date` is the
   *  user's local day. */
  async getRhythmSuggestions(
    date?: string,
  ): Promise<RhythmSuggestionsResponse> {
    return RhythmSuggestionsResponse.parse(
      await this.post(`/rhythms/suggest`, date ? { date } : {}),
    );
  }

  /** A focused PATCH — saving quotas does not churn the schedule. */
  async saveQuotas(quotas: ProfileQuotas): Promise<OnboardingProfile> {
    return OnboardingProfile.parse(await this.patch(`/profile/quotas`, quotas));
  }

  /** At most 31 days. */
  async getBalanceHistory(from: string, to: string): Promise<BalanceDay[]> {
    const params = new URLSearchParams({ from, to });
    return z
      .array(BalanceDay)
      .parse(await this.json(`/plans/balance?${params}`));
  }

  /** `today` is the CLIENT's local date, and anchors the sentence's tense. */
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

  /** The response never reveals whether the email has an account. */
  async sendFriendRequest(email: string): Promise<void> {
    await this.post(`/social/requests`, { email });
  }

  async getFriends(): Promise<FriendEdge[]> {
    return z.array(FriendEdge).parse(await this.json(`/social/friends`));
  }

  async acceptFriend(userId: string): Promise<void> {
    await this.post(`/social/friends/${encodeURIComponent(userId)}/accept`, {});
  }

  async removeFriend(userId: string): Promise<void> {
    await this.del(`/social/friends/${encodeURIComponent(userId)}`);
  }

  async setFriendSharing(userId: string, share: boolean): Promise<void> {
    await this.patch(`/social/friends/${encodeURIComponent(userId)}/sharing`, {
      share,
    });
  }

  async getBlocks(): Promise<BlockedUser[]> {
    return z.array(BlockedUser).parse(await this.json(`/moderation/blocks`));
  }

  /** Severs the friendship and stops messaging in BOTH directions. */
  async blockUser(userId: string): Promise<void> {
    await this.postVoid(`/moderation/blocks/${encodeURIComponent(userId)}`, {});
  }

  async unblockUser(userId: string): Promise<void> {
    await this.del(`/moderation/blocks/${encodeURIComponent(userId)}`);
  }

  async reportContent(input: CreateReportRequest): Promise<void> {
    await this.postVoid(`/moderation/reports`, input);
  }

  /** Free/busy only — never a title. */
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

  /** Several marks per person per date is normal. Every server write re-merges
   *  the date, so they normally arrive disjoint — but nothing serializes two
   *  writers on one date, so RENDER overlaps rather than assuming there are
   *  none. Parsed as `SavedAvailabilityMark`, whose `id` is required and
   *  non-empty: a bar the user can see but not delete is worse than a loud
   *  failure at the boundary. */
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

  /** Computed, sharing-gated, and the same shape as the manual marks so the two
   *  merge per person — MINUS the id, because nobody drew these and there is
   *  nothing to move or delete. */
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

  /** An absent `req.id` draws a NEW window — a date can hold several — and a
   *  present one re-draws that window. Either way the server then merges the
   *  date, so a draw touching its neighbours comes back as one wider window. */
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

  /** Idempotent: an id that names nothing of yours is not an error. */
  async deleteAvailabilityMarkById(id: string): Promise<void> {
    await this.json(`/social/availability-marks/id/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  /** Every window I drew on one date, in one gesture. */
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

  /** Accepting writes the meetup onto BOTH calendars. */
  async respondMeetup(id: string, accept: boolean): Promise<Meetup> {
    return Meetup.parse(
      await this.post(
        `/social/meetups/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`,
        {},
      ),
    );
  }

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

  /** Owner only. Presign → direct PUT → finalize; the bytes never proxy
   *  through the API. */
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

  /** Owner only. */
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

  /** Takes emails, so it reaches people with no account yet. */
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

  async setCircleSharing(id: string, share: boolean): Promise<void> {
    await this.patch(`/circles/${encodeURIComponent(id)}/sharing`, { share });
  }

  /** Windows where every SHARING member is free — non-sharers are not counted. */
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

  async inviteFriends(emails: string[]): Promise<InviteResults> {
    return InviteResults.parse(await this.post(`/invites`, { emails }));
  }

  async getInvites(): Promise<IncomingInvite[]> {
    return z.array(IncomingInvite).parse(await this.json(`/invites`));
  }

  async respondInvite(id: string, accept: boolean): Promise<void> {
    await this.post(
      `/invites/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`,
      {},
    );
  }

  /** The token from the emailed link, redeemed once the user is signed in. */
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

  /** "Going" lands the hangout on my calendar as connection time. */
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

  /** REPLACES the whole set — weekly and one-time alike. */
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

  async addAvailabilityWindow(
    window: AvailabilityWindowInput,
  ): Promise<AvailabilityWindow[]> {
    return z
      .array(AvailabilityWindow)
      .parse(await this.post(`/availability-windows`, window));
  }

  async getFreeGaps(date: string): Promise<FreeGap[]> {
    return z
      .array(FreeGap)
      .parse(
        await this.json(
          `/availability-windows/free-gaps?date=${encodeURIComponent(date)}`,
        ),
      );
  }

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

  // Anything that changes the SHARED metric (`update`, `invite`, `delete`) is
  // the STEWARD's, who is not necessarily the creator: ask the viewer's own
  // member row for `role === 'owner'`, never `comparison.owner`
  // (docs/COMPARISONS.md). Anything a member does to their OWN row is always
  // theirs. Decline, leave and delete answer with nothing, because there is
  // either no comparison left to send or no longer a viewer entitled to it.

  /** Pending invitations included — a pending row IS how the invitation is
   *  surfaced. */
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

  /** `audienceId` is a circle id or a friend's user id, read through `scope`. */
  async createTrackerComparison(
    input: CreateComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.post(`/tracker-comparisons`, input),
    );
  }

  /** Steward only. A merge: an omitted key keeps what is stored and `null`
   *  clears it, so `target: null` removes the shared goal line where
   *  `target: 0` is a goal of zero. */
  async updateTrackerComparison(
    id: string,
    patch: UpdateComparisonRequest,
  ): Promise<TrackerComparison> {
    return TrackerComparison.parse(
      await this.patch(`/tracker-comparisons/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Steward only, and it ends for everybody. A member who wants out uses
   *  {@link leaveTrackerComparison}. */
  async deleteTrackerComparison(id: string): Promise<void> {
    await this.del(`/tracker-comparisons/${encodeURIComponent(id)}`);
  }

  /**
   * An absent `trackerId` is the whole of how somebody joins as a WATCHER.
   * Whoever was invited as a PARTICIPANT must send one and the server refuses
   * them without it, so an empty body never quietly converts somebody into a
   * watcher. Which they were invited as is on their own member row's `kind`,
   * carried on the pending row — read it rather than building a form that can
   * only be refused. A picker shown here sends its choice HERE, not to
   * {@link bindTrackerComparisonTracker}, which refuses a still-pending row.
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

  /** Swap which of your OWN trackers counts here — no owner approval involved.
   *  A MEMBER's call, so a still-pending invitation is refused (400); answer it
   *  with {@link acceptTrackerComparison}, which takes the same `trackerId`. */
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

  /** Steward only. Ids, not emails — only someone already inside the friendship
   *  or circle can be offered a place — and anyone on either side of a block
   *  with the caller is skipped in silence. */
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
   * Inclusive local days `[from, to]`. Only accepted PARTICIPANTS appear — a
   * watcher binds nothing and has no days — so `members` and `series` are
   * joined on `userId` and NEVER by index. `tz` is `getTimezoneOffset()` in
   * minutes; omitted, the server buckets by its own reckoning and shifts the
   * day boundary for anyone not on it.
   *
   * **The whole payload is PER-VIEWER, the band included**, so a cache keyed by
   * (comparison, window) alone is only safe within one signed-in session.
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

  // The tracker comparison's steward/member split again, over a TITLE. Two
  // differences: inviting takes `InviteToComparisonRequest` — the tracker
  // comparison's own type, since naming people and the kind they join as is one
  // question — and progress is a POSITION, not a series, so
  // {@link getMediaComparisonProgress} takes no window.

  /** Pending invitations included — a pending row IS how the invitation is
   *  surfaced. */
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

  /** The title is derived from `mediaId` rather than taken twice, so there is
   *  never a disagreement to resolve. */
  async createMediaComparison(
    input: CreateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(await this.post(`/media-comparisons`, input));
  }

  /** Steward only, and the shared DISPLAY only: a merge where an omitted key
   *  keeps what is stored and `imageUrl: null` drops the art back to each
   *  viewer's own. The title's IDENTITY is not patchable — a different title is
   *  a different comparison. */
  async updateMediaComparison(
    id: string,
    patch: UpdateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    return MediaComparison.parse(
      await this.patch(`/media-comparisons/${encodeURIComponent(id)}`, patch),
    );
  }

  /** Steward only, and it ends for everybody. A member who wants out uses
   *  {@link leaveMediaComparison}. */
  async deleteMediaComparison(id: string): Promise<void> {
    await this.del(`/media-comparisons/${encodeURIComponent(id)}`);
  }

  /**
   * An absent `mediaId` is the whole of how somebody joins as a WATCHER.
   * Whoever was invited as a PARTICIPANT must send one and the server refuses
   * them without it, so an empty body never quietly converts somebody into a
   * watcher. Which they were invited as is on their own member row's `kind`,
   * carried on the pending row. Somebody not yet tracking the title adds it to
   * their playlist the ordinary way and sends the id HERE, not to
   * {@link bindMediaComparisonMedia}, which refuses a still-pending row.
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

  /** A MEMBER's call, so a still-pending invitation is refused (400); answer it
   *  with {@link acceptMediaComparison}, which takes the same `mediaId`. A
   *  playlist holds at most one row per title, so there is nothing to choose:
   *  what this repairs is a binding left dangling by untracking the title and
   *  adding it back. */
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

  /** Steward only. Ids, not emails, and anyone on either side of a block with
   *  the caller is skipped in silence. */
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
   * **No window and no `tz`**, unlike the tracker series: a position is a single
   * state, and the one day-shaped field (`lastWatchedDay`) is already in its
   * OWNER's local reckoning. Only participants appear — a watcher shows nothing
   * — so `members` and `progress` are joined on `userId` and NEVER by index.
   * **The whole payload is PER-VIEWER**, so a cache keyed by comparison id
   * alone is only safe within one signed-in session.
   */
  async getMediaComparisonProgress(
    id: string,
  ): Promise<MediaComparisonProgressResponse> {
    return MediaComparisonProgressResponse.parse(
      await this.json(`/media-comparisons/${encodeURIComponent(id)}/progress`),
    );
  }

  /**
   * The step BEFORE any comparison exists. It carries no progress and never
   * will — that is what a comparison is for, and a comparison is accepted
   * before it is read.
   *
   * **Empty unless the viewer's OWN row for the title is `openToCompany` too**,
   * because the disclosure is symmetric: nobody learns what is on somebody's
   * playlist without being findable on it themselves. So empty is the ORDINARY
   * answer, and a surface meeting it offers the toggle rather than reporting a
   * failure. `MediaCompanion` (`@pendi/types`) states all four consent clauses.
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

  /** Whether an AI key is configured at all. */
  async getChatCapabilities(): Promise<ChatCapabilities> {
    return ChatCapabilities.parse(await this.json(`/chat/capabilities`));
  }

  async getChatHistory(): Promise<ChatMessage[]> {
    return z.array(ChatMessage).parse(await this.json(`/chat/history`));
  }

  async clearChat(): Promise<void> {
    await this.del(`/chat`);
  }

  /** Commits just this card's form, not the whole turn's batch.
   *
   *  `client` is the wall clock the commit is stamped with. Absent, this
   *  process's own is sent, which is right only for a caller running where the
   *  user is. `null` sends none — for a caller that knows it is somewhere else
   *  and could not resolve the user's zone, where the server reading the zone
   *  it holds beats being told the wrong one. */
  async commitToolCard(
    commit: ChatCommitRequest,
    client?: ClientClock | null,
  ): Promise<ChatCommitResult> {
    const body: ChatCommitBody = {
      ...commit,
      ...(client === null ? {} : { client: client ?? processClock() }),
    };
    return ChatCommitResult.parse(await this.post(`/chat/commit`, body));
  }

  /** Durable: a reopened chat shows the card settled rather than re-offering
   *  the buttons. The mirror of {@link commitToolCard}. */
  async dismissToolCard(commit: ChatCommitRequest): Promise<void> {
    await this.post(`/chat/dismiss`, commit);
  }

  /** Answers a mid-turn `lookup` stream event, delivering this browser's
   *  keyless provider results back to the waiting turn. */
  async postChatLookup(answer: ChatLookupResult): Promise<void> {
    await this.post(`/chat/lookup`, answer);
  }

  // The paywall gates ONLY Pendi-hosted AI. BYOK and on-device are exempt: the
  // native local adapter answers fully-entitled, so local is never paywalled.
  // `subscription.changed` (SSE) is the signal to refetch this.

  async getEntitlement(): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(await this.json(`/subscription`));
  }

  /** A reviewer/tester bypass, granting free `comp` access. */
  async redeemCode(code: string): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(
      await this.post(`/billing/redeem-code`, { code }),
    );
  }

  /** A diagnostic beacon only — it never changes entitlement, because the
   *  webhook is the one writer. The `eventId` it answers is what the return
   *  page shows the user, so a failed checkout is traceable. */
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

  /** `fetchToken` — the StoreKit 2 JWS on Apple, the Play purchase token on
   *  Android — is REQUIRED for a fresh purchase, since no client SDK uploads
   *  it; omit it only to re-read state the provider already knows (a restore).
   *  The server never trusts the receipt: the provider's verdict grants. */
  async validateIap(
    platform: "ios" | "android" | "macos",
    opts?: { fetchToken?: string; productId?: string },
  ): Promise<EntitlementDTO> {
    return EntitlementDTO.parse(
      await this.post(`/billing/iap/validate`, { platform, ...opts }),
    );
  }

  /** The escape hatch for a client that cannot self-manage the subscription it
   *  is looking at — a web-provider sub opened on iOS. */
  async sendManagementLink(
    action?: "cancel" | "update_card" | "price_consent",
  ): Promise<{ sent: boolean }> {
    return (await this.post(
      `/billing/management-link`,
      action ? { action } : {},
    )) as { sent: boolean };
  }

  /** No auth needed. */
  async getPublicBillingConfig(): Promise<PublicBillingConfig> {
    return PublicBillingConfig.parse(await this.json(`/config/billing`));
  }

  /** The pinned AI summary first, then friend and circle threads. */
  async getConversations(): Promise<ConversationSummary[]> {
    return z
      .array(ConversationSummary)
      .parse(await this.json(`/messages/conversations`));
  }

  /** Oldest→newest. `before` is an ISO `createdAt` cursor, for scrolling up. */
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

  async getMessage(messageId: string): Promise<Message> {
    return Message.parse(
      await this.json(`/messages/item/${encodeURIComponent(messageId)}`),
    );
  }

  async editMessage(messageId: string, text: string): Promise<Message> {
    return Message.parse(
      await this.patch(`/messages/item/${encodeURIComponent(messageId)}`, {
        text,
      }),
    );
  }

  /** A tombstone — the row stays. */
  async deleteMessage(messageId: string): Promise<void> {
    await this.del(`/messages/item/${encodeURIComponent(messageId)}`);
  }

  async clearMessageEmbeds(messageId: string): Promise<Message> {
    return Message.parse(
      await this.json(
        `/messages/item/${encodeURIComponent(messageId)}/embeds`,
        { method: "DELETE" },
      ),
    );
  }

  async presignMessageAttachment(
    req: PresignUploadRequest,
  ): Promise<PresignedUpload> {
    return PresignedUpload.parse(
      await this.post(`/messages/attachments/presign`, req),
    );
  }

  /** `device` hints fill the provider's inline ad slots and NEVER change which
   *  content comes back. `available`/`aliveKinds` report a server with no key,
   *  so the UI can teach rather than fail. */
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

  /** Tapping a category searches its `query`. */
  async getClipCategories(kind: ClipKind): Promise<ClipCategoriesResponse> {
    const params = new URLSearchParams({ kind });
    return ClipCategoriesResponse.parse(
      await this.json(`/clips/categories?${params}`),
    );
  }

  /** Fire-and-forget engagement signal — view on preview, share on send. */
  async trackClip(input: ClipTrackRequest): Promise<void> {
    await this.postVoid(`/clips/track`, input);
  }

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

  async addReaction(messageId: string, req: AddReactionRequest): Promise<void> {
    await this.postVoid(
      `/messages/item/${encodeURIComponent(messageId)}/reactions`,
      req,
    );
  }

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

  async presignLibraryUpload(
    req: LibraryPresignRequest,
  ): Promise<LibraryPresignResponse> {
    return LibraryPresignResponse.parse(
      await this.post(`/library/presign`, req),
    );
  }

  /** The server transcodes to WebP on the way in. */
  async createLibraryItem(req: CreateLibraryItemRequest): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/items`, req));
  }

  /** Presign + direct PUT for the blob and the thumbnail, then finalize; the
   *  bytes never proxy through the API. The on-device adapter stores them
   *  inline instead, so a caller need not know which mode it is in. */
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

  /** The bytes are stored AS-IS, never transcoded, and finalized with metadata
   *  the client probed because the server cannot decode it. Otherwise
   *  {@link saveTree}. */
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

  /** The user's items plus the global ones. */
  async listLibraryItems(kinds?: LibraryItemKind[]): Promise<LibraryItem[]> {
    const q = kinds?.length
      ? `?kind=${encodeURIComponent(kinds.join(","))}`
      : "";
    return z.array(LibraryItem).parse(await this.json(`/library/items${q}`));
  }

  /** Null when the item is missing OR not visible to this viewer — the two are
   *  deliberately indistinguishable. */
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

  /** The state lives on the library item, so every dashboard placement shares
   *  it. Send the whole merged object — the server stores it wholesale. */
  async updateTreeState(
    id: string,
    state: Record<string, unknown>,
  ): Promise<LibraryItem> {
    return LibraryItem.parse(
      await this.patch(`/library/items/${encodeURIComponent(id)}`, { state }),
    );
  }

  /** Defaults to the current user; pass a `userId` to resolve a message
   *  sender's, so a recipient renders the sender's custom emoji. */
  async getEmojiCatalog(userId?: string): Promise<EmojiCatalog> {
    const q = userId ? `?userId=${encodeURIComponent(userId)}` : "";
    return EmojiCatalog.parse(await this.json(`/library/catalog${q}`));
  }

  async saveClipToLibrary(req: SaveClipToLibraryRequest): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/save-clip`, req));
  }

  async saveEmojiToLibrary(
    req: SaveEmojiToLibraryRequest,
  ): Promise<LibraryItem> {
    return LibraryItem.parse(await this.post(`/library/save-emoji`, req));
  }

  /** Yours, or a global one if you are an admin. */
  async deleteLibraryItem(id: string): Promise<void> {
    await this.del(`/library/items/${encodeURIComponent(id)}`);
  }

  /**
   * The one door: every other read of a card is an unauthenticated GET of PNG
   * bytes at `CardImageRef.url`. **The id in that URL IS the capability**, which
   * is why the request names neither the id nor the owner — a caller that could
   * name either could mint a link to somebody else's picture.
   *
   * `spec` is `unknown` because it is parsed against the schema of whichever
   * card `kind` selects, on the far side. **Adding a card to that registry is
   * not enough to make it mintable**: the API refuses any kind nobody has
   * classified in `apps/pendi/api/src/cards/card-mint-policy.ts`, with a 400
   * that says so by name. The policy binds IDS, not names, and does NOT check
   * the numbers in `spec` — read docs/CARD_IMAGES.md before adding one.
   *
   * `appearance` is a SNAPSHOT, not a lookup, so an old link can never silently
   * repaint; a caller with none to hand passes `DEFAULT_APPEARANCE`
   * (`@pendi/types`). Expiry (`ttlSeconds`, 24h) stops the ORIGIN serving the
   * bytes and does nothing about a copy an image proxy already took, so say the
   * whole card in words too — `CardImageRef.alt` has to stand alone.
   */
  async mintCardImage(input: CreateCardImageRequest): Promise<CardImageRef> {
    return CardImageRef.parse(await this.post(`/cards`, input));
  }

  // The USER-authed half of chat-platform linking. The service trio — starting
  // a link, checking its status, minting a session — is authed by a shared
  // secret and is deliberately NOT here: `PendiClient` is user-session shaped,
  // and a method needing a secret would put that secret one careless import
  // from a browser bundle. A bot raw-fetches `/integrations/service/*` with its
  // own header (docs/BOT.md).

  /** The platform and the bot's label, so the approval page can name what it is
   *  approving. A spent or expired code is a 404, and the page's answer to that
   *  is to ask the bot for a fresh link. */
  async getIntegrationLinkRequest(
    code: string,
  ): Promise<IntegrationLinkRequestInfo> {
    return IntegrationLinkRequestInfo.parse(
      await this.json(`/integrations/request?code=${encodeURIComponent(code)}`),
    );
  }

  async listIntegrations(): Promise<IntegrationLink[]> {
    return z.array(IntegrationLink).parse(await this.json(`/integrations`));
  }

  /** Single-use: the code is spent by the ATTEMPT, so even a failure means
   *  asking the bot for a new one. */
  async approveIntegrationLink(
    input: ApproveIntegrationLinkRequest,
  ): Promise<IntegrationLink> {
    return IntegrationLink.parse(
      await this.post(`/integrations/approve`, input),
    );
  }

  /** The bot stops being able to act as this person there, immediately. */
  async deleteIntegrationLink(id: string): Promise<void> {
    await this.del(`/integrations/${encodeURIComponent(id)}`);
  }

  /**
   * Called with the INVOKER's own session, never a service secret, and answered
   * only when the target has linked that platform account AND has an accepted
   * friendship with the caller. Both halves matter: a platform id maps to a real
   * name, so an ungated version of this is a people-search primitive built out
   * of somebody's chat handle.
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
   * One conversational turn, streamed.
   *
   * `opts.client` is the wall clock the turn is stamped with. Absent, this
   * process's own is sent, which is right only for a caller running where the
   * user is. `null` sends none — for a caller that knows it is somewhere else
   * and could not resolve the user's zone, where the server reading the zone it
   * holds beats being told the wrong one.
   *
   * `opts.lookups` says whether THIS caller can answer a mid-turn `lookup`
   * event — the media search the server delegates back over the stream, to be
   * run on the user's own IP with no key. It defaults to true because every app
   * shell can. **A caller with no lookup handler MUST pass `false`**, or the
   * server waits on an answer that never arrives and the turn stalls rather
   * than degrading.
   */
  async *chatStream(
    message: string,
    signal?: AbortSignal,
    health?: HealthSnapshot,
    opts?: {
      onboarding?: boolean;
      lookups?: boolean;
      client?: ClientClock | null;
    },
  ): AsyncGenerator<ChatStreamEvent> {
    const headers = new Headers({
      "content-type": "application/json",
      accept: "text/event-stream",
    });
    const token = this.currentToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    const client =
      opts?.client === null ? undefined : (opts?.client ?? processClock());
    const res = await this.fetchImpl(`${this.resolveBaseUrl()}/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        message,
        client,
        ...(health ? { health } : {}),
        ...(opts?.onboarding ? { onboarding: true } : {}),
        lookups: opts?.lookups ?? true,
      }),
      signal,
    });
    if (!res.ok || !res.body) {
      // A paywall/quota rejection lands BEFORE the stream opens, because the
      // guards run first.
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
   * One long-lived SSE connection carrying every event whose audience includes
   * the signed-in user. `fetch` rather than `EventSource` so it can send the
   * bearer token, which is also what makes it work in the Tauri shell. The
   * generator ends when the stream closes or `signal` aborts; callers reconnect
   * with backoff.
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
