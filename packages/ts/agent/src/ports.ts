/**
 * The runtime-agnostic `ToolCtx` port. The tools call exactly these methods
 * — never anything NestJS-specific — so both runtimes satisfy this interface:
 *  - the SERVER wires its NestJS services in (they match these signatures
 *    structurally, so no service edits are needed);
 *  - the on-device CLIENT wires `@pendi/data` repos + `@pendi/engine` in
 *    (reusing the local-api closures).
 * Signatures are copied from the real services so both sides type-check.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type {
  OnboardingProfile,
  HealthSnapshot,
  GeneratedDayPlan,
  ScheduleVersion,
  DayOverride,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  CycleActuals,
  LogCycleActualsRequest,
  TrackedMedia,
  TrackMediaRequest,
  MediaRelease,
  Todo,
  Reminder,
  Pursuit,
  CreatePursuitRequest,
  UpdatePursuitRequest,
  Rhythm,
  LogPursuitProgressRequest,
  PursuitLogEntry,
  FinishPushRequest,
  FinishPushResponse,
  CreateExamPlanRequest,
  UpdateExamPlanRequest,
  ConfirmExamPlanRequest,
  ExamPlan,
  ClassifyGameResponse,
  GeoLocation,
  WeatherSummary,
  Project,
  ProjectDetail,
  ProjectListItem,
  ProjectStep,
  ProjectLogEntry,
  CreateProjectRequest,
  UpdateProjectRequest,
  CreateProjectStepRequest,
  UpdateProjectStepRequest,
  LogProjectStepRequest,
  MediaDetail,
  MediaKind,
  MediaSearchResponse,
  ChatCard,
  Tracker,
  LogTrackerRequest,
  LogTrackerResponse,
  LiveFocusSession,
  StartFocusRequest,
  StopFocusRequest,
  StopFocusResponse,
  MutualFreeWindow,
} from "@pendi/types";

export interface PlansPort {
  generateForDate(
    userId: string,
    date: string,
    opts: {
      profile?: OnboardingProfile;
      refine?: boolean;
      refresh?: boolean;
      health?: HealthSnapshot;
    },
  ): Promise<GeneratedDayPlan>;
  applyOverride(
    userId: string,
    req: SaveOverrideRequest,
    source?: "user" | "llm",
  ): Promise<DayOverride>;
  removeOverride(userId: string, date: string, uid: string): Promise<void>;
  getSchedule(userId: string, date: string): Promise<ScheduleVersion | null>;
  appendVersion(
    userId: string,
    req: ScheduleUpdateRequest,
  ): Promise<ScheduleVersion>;
  logCycleActuals(
    userId: string,
    req: LogCycleActualsRequest,
  ): Promise<CycleActuals>;
}

export interface OverridesPort {
  byDate(userId: string, date: string): Promise<DayOverride[]>;
}

export interface ReleasesPort {
  forUser(userId: string, from: string, to: string): Promise<MediaRelease[]>;
}

export interface ReleaseSyncPort {
  syncFor(items: TrackedMedia[]): Promise<void>;
}

export interface TrackedMediaPort {
  track(userId: string, req: TrackMediaRequest): Promise<TrackedMedia>;
  listByUser(userId: string): Promise<TrackedMedia[]>;
  untrack(userId: string, id: string): Promise<void>;
  /** Merge refreshed provider metadata (episode counts, runtime) onto a row —
   *  the persist half of the shared count heal (`@pendi/engine` media-heal). */
  setMeta(
    userId: string,
    id: string,
    meta: TrackedMedia["meta"],
  ): Promise<void>;
  /** Patch watch progress (the watchlist checkboxes' write); `captureDay` is
   *  the user's LOCAL day for the "episodes watched/day" ambient counter. */
  updateProgress(
    userId: string,
    id: string,
    patch: { watchedEpisodes?: number[]; completedAt?: string | null },
    opts?: { captureDay?: string },
  ): Promise<TrackedMedia | null>;
}

export interface TodosPort {
  createFor(userId: string, todo: Omit<Todo, "id">): Promise<Todo>;
  listByUser(userId: string): Promise<Todo[]>;
  /**
   * The implementation also owns the LINKED REMINDER's lifecycle: completing a
   * todo, clearing its `remindAt` (explicit null), or moving it updates the cue
   * to match. That is why it lives in the repository rather than the HTTP
   * layer — these tools are a second door onto the same data, and a rule
   * enforced only in the controller would be bypassed here.
   *
   * The nullable half mirrors `UpdateTodoRequest`'s clearable fields exactly,
   * so `update_todo` can hand a parsed request straight through with no cast —
   * see `TodoPatch` in `@pendi/data`, which this port is the structural twin
   * of. Absent leaves the stored value; `null` REMOVES it. `priority` is
   * pointedly not in the list: an absent priority IS the default, so it has no
   * removed state to reach.
   *
   * `completedAt` is omitted for a different reason: it is not a field anyone
   * hands in at all. The implementation DERIVES it from the status transition
   * (stamping on done, unsetting on re-open) and discards any that arrives, so
   * a key here would be accepted by the type and dropped by the runtime —
   * exactly the drift the twin above exists to prevent.
   */
  patch(
    userId: string,
    id: string,
    patch: Omit<
      Partial<Omit<Todo, "id">>,
      | "remindAt"
      | "deadline"
      | "notBefore"
      | "notes"
      | "estimatedMin"
      | "goalLabel"
      | "firstStep"
      | "ifThen"
      | "appeal"
      | "completedAt"
    > & {
      /** `null` clears the reminder time AND drops the linked reminder. */
      remindAt?: string | null;
      deadline?: string | null;
      notBefore?: string | null;
      notes?: string | null;
      estimatedMin?: number | null;
      goalLabel?: string | null;
      firstStep?: string | null;
      ifThen?: string | null;
      appeal?: Todo["appeal"] | null;
    },
  ): Promise<Todo | null>;
  /** Also drops the todo's linked reminder. */
  remove(userId: string, id: string): Promise<void>;
}

export interface RemindersPort {
  createFor(userId: string, reminder: Omit<Reminder, "id">): Promise<Reminder>;
}

export interface ProjectsPort {
  list(userId: string): Promise<ProjectListItem[]>;
  /** Every step the person owns, across every project, in ONE read. The
   *  per-turn context needs steps to name what comes NEXT
   *  (`projectContextFor`), and `detail()` per project would be N round-trips
   *  that each recompute a whole schedule to throw it away. */
  listSteps(userId: string): Promise<ProjectStep[]>;
  detail(userId: string, id: string): Promise<ProjectDetail>;
  create(userId: string, req: CreateProjectRequest): Promise<ProjectDetail>;
  update(
    userId: string,
    id: string,
    req: UpdateProjectRequest,
  ): Promise<Project>;
  addStep(
    userId: string,
    projectId: string,
    req: CreateProjectStepRequest,
  ): Promise<ProjectStep>;
  updateStep(
    userId: string,
    projectId: string,
    stepId: string,
    req: UpdateProjectStepRequest,
  ): Promise<ProjectStep>;
  logStep(
    userId: string,
    projectId: string,
    stepId: string,
    req: LogProjectStepRequest,
    source?: ProjectLogEntry["source"],
  ): Promise<ProjectDetail>;
}

export interface ProfilesPort {
  get(userId: string): Promise<OnboardingProfile | null>;
  save(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile | void>;
}

export interface PursuitsPort {
  list(userId: string): Promise<Pursuit[]>;
  create(userId: string, req: CreatePursuitRequest): Promise<Pursuit>;
  update(
    userId: string,
    id: string,
    req: UpdatePursuitRequest,
  ): Promise<Pursuit>;
  logProgress(
    userId: string,
    id: string,
    req: LogPursuitProgressRequest,
    source?: PursuitLogEntry["source"],
  ): Promise<Pursuit>;
  planFinishPush(
    userId: string,
    id: string,
    req: FinishPushRequest,
    source?: "user" | "llm",
  ): Promise<FinishPushResponse>;
  cancelFinishPush(userId: string, id: string): Promise<void>;
  remove(userId: string, id: string): Promise<void>;
}

export interface ExamsPort {
  create(userId: string, req: CreateExamPlanRequest): Promise<ExamPlan>;
  list(userId: string): Promise<ExamPlan[]>;
  update(
    userId: string,
    planId: string,
    req: UpdateExamPlanRequest,
  ): Promise<ExamPlan>;
  confirm(
    userId: string,
    planId: string,
    req: ConfirmExamPlanRequest,
  ): Promise<ExamPlan>;
  remove(userId: string, planId: string): Promise<void>;
}

/** The "pick it back up" tracker. Mirrors RhythmRepository so both runtimes
 *  satisfy it structurally — `track_rhythm` upserts by label over these. */
export interface RhythmsPort {
  listByUser(userId: string): Promise<Rhythm[]>;
  createFor(userId: string, rhythm: Omit<Rhythm, "id">): Promise<Rhythm>;
  patch(
    userId: string,
    id: string,
    data: Partial<Omit<Rhythm, "id">>,
  ): Promise<Rhythm | null>;
  remove(userId: string, id: string): Promise<void>;
}

/** Cross-provider title search, so "add Dune to my watchlist" can resolve the
 *  provider ids `track_media` requires (the chat twin of the search modal). */
export interface MediaSearchPort {
  search(query: string, kind?: MediaKind): Promise<MediaSearchResponse>;
  /** Provider-backed rich detail (episode counts, runtime); null when the
   *  provider has no detail API — `track_media` heals counts through this,
   *  the same lookup the manual track endpoint runs. */
  detail(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<MediaDetail | null>;
}

export interface GameClassifierPort {
  classify(title: string): Promise<ClassifyGameResponse>;
}

/** Named metrics and their series. `log` moves ONE day by a signed amount in a
 *  single transaction — never read-modify-write, which loses concurrent taps. */
export interface TrackersPort {
  list(userId: string): Promise<Tracker[]>;
  log(
    userId: string,
    id: string,
    req: LogTrackerRequest,
  ): Promise<LogTrackerResponse>;
}

/**
 * The live pomodoro. Start and stop only — deliberately no pause/resume.
 *
 * Every tool needs a manual door, but not every manual action needs a tool: a
 * pause is a sub-second press on a timer the person is already looking at, and
 * routing it through a language model adds a round trip, a confirmation and a
 * whole class of misunderstanding to a gesture that was instant. See docs/BOT.md
 * § "Why there will be no pause_focus LLM tool".
 */
export interface FocusPort {
  get(userId: string): Promise<LiveFocusSession | null>;
  start(userId: string, req: StartFocusRequest): Promise<LiveFocusSession>;
  stop(userId: string, req: StopFocusRequest): Promise<StopFocusResponse>;
}

/**
 * What a runtime throws from a port it cannot actually serve — today only
 * {@link FocusPort}, on a standalone profile with no Pendi server behind it.
 *
 * It exists so that "this device can't do that" and "that went wrong" stay
 * distinguishable. The focus tools catch exactly THIS and answer in words; a
 * blanket try/catch in its place would swallow the errors that carry real
 * meaning — a `FOCUS_ALREADY_ACTIVE` conflict is something the model must hear
 * and relay, not something to paper over with an apology about connectivity.
 */
export class PortUnavailableError extends Error {
  constructor(message = "That needs a Pendi server connection.") {
    super(message);
    this.name = "PortUnavailableError";
  }
}

/** Friends, and when two people are both free. Free/busy only — never a block
 *  title, because "when are you free" must not become "what are you doing". */
export interface SocialAvailabilityPort {
  listFriends(userId: string): Promise<Array<{ id: string; name: string }>>;
  mutualAvailability(
    userId: string,
    otherId: string,
    days?: number,
  ): Promise<MutualFreeWindow[]>;
}

export interface WeatherPort {
  forLocationOnDate(
    location: GeoLocation,
    isoDate: string,
  ): Promise<WeatherSummary | undefined>;
}

/** The browser's wall clock, shipped with each turn. */
export interface ClientClock {
  localTime: string; // "YYYY-MM-DD HH:MM"
  weekday: string;
  timezone: string;
}

/**
 * Everything a tool's `run` can touch. `userId`/`profile`/`health` are bound by
 * whoever builds the ctx (the server per-request; the client to LOCAL_USER).
 */
export interface ToolCtx {
  userId: string;
  profile: OnboardingProfile;
  health?: HealthSnapshot;
  /** The user's wall clock when the runtime knows it (the server's containers
   *  run UTC, so their local DAY can differ). Tools stamping a per-day capture
   *  read this first and fall back to process-local time. */
  clock?: ClientClock;
  plans: PlansPort;
  overrides: OverridesPort;
  releases: ReleasesPort;
  releaseSync: ReleaseSyncPort;
  trackedMedia: TrackedMediaPort;
  todos: TodosPort;
  reminders: RemindersPort;
  profiles: ProfilesPort;
  pursuits: PursuitsPort;
  rhythms: RhythmsPort;
  exams: ExamsPort;
  gameClassifier: GameClassifierPort;
  projects: ProjectsPort;
  weather: WeatherPort;
  mediaSearch: MediaSearchPort;
  trackers: TrackersPort;
  focus: FocusPort;
  /**
   * Friends and mutual free time — OPTIONAL, like `health`, because it is the
   * one port a runtime can genuinely lack rather than merely stub.
   *
   * Other people's calendars live on a server by definition: an on-device
   * profile has no friends list to read and nothing to intersect, so the tool
   * that needs this says "that needs a server connection" and returns a normal
   * outcome. A required port would force that runtime to supply a fake one, and
   * a fake would answer "you have no mutual free time" — which is a wrong
   * answer, not a missing feature.
   */
  social?: SocialAvailabilityPort;
}

/** What a tool run hands back to the loop + the UI chips. */
export interface ToolOutcome {
  /** JSON-able result for the model. */
  result: unknown;
  /** One human line for the chat's activity chip. */
  summary: string;
  /** Date whose plan changed (drives the `plan_updated` event). */
  mutatedDate?: string;
  /** Rich card for the chat UI only — the model never sees it. */
  card?: ChatCard;
  /**
   * Extra input to freeze into a PREVIEW card's commit call, merged over the
   * arguments the model sent.
   *
   * It exists for the facts a tool learns while building the preview that the
   * model never supplied and could not have — chiefly WHICH row was previewed.
   * A per-card Confirm replays the frozen input verbatim, so without this the
   * commit re-resolves the target and can act on a different one than the
   * person reviewed (`stop_focus` and a timer that turned over between the two).
   *
   * Ignored on any outcome whose card is not a preview: there is no commit to
   * carry it, and a committed card is already the record of what happened.
   */
  commitInput?: Record<string, unknown>;
}

export interface LlmTool {
  declaration: Anthropic.Tool;
  run(ctx: ToolCtx, input: unknown): Promise<ToolOutcome>;
}

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
