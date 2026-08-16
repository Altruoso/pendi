export type { DbHandle } from "./db-handle";
export {
  connectSurreal,
  ensureNsDb,
  type SurrealConnectConfig,
} from "./connect";
export { defineCoreSchema } from "./schema";
export { userPurgeStatements, USER_PURGE_TABLES } from "./purge";
export { BaseRepository } from "./base.repository";
export {
  createRepositories,
  type PendiRepositories,
} from "./create-repositories";
export { createLocalDb, type LocalDb, type LocalDbOptions } from "./local-db";
export { bytesToBase64, base64ToBytes } from "./internal/base64";

export {
  ProfileRepository,
  AvatarRepository,
  type AvatarData,
  type AvatarResult,
  type PendingAvatar,
} from "./repositories/profile.repository";
export { DashboardRepository } from "./repositories/dashboard.repository";
export {
  ScheduleRepository,
  OverrideRepository,
  PlanConflictDecisionRepository,
} from "./repositories/plans.repository";
export {
  PlanBlockNoticeRepository,
  type PlanBlockNoticeRow,
  type PlanBlockNoticeInput,
  type PlanBlockNoticeKey,
  type PlanNoticeRunRow,
} from "./repositories/plan-block-notice.repository";
export {
  TrackedMediaRepository,
  MediaReleaseRepository,
  ReleaseNoticeRepository,
  type TrackerOfMedia,
  type ReleaseNoticeRow,
  type ReleaseNoticeInput,
  type ReleaseNoticeKey,
} from "./repositories/media.repository";
export {
  TodoRepository,
  ReminderRepository,
  FocusSessionRepository,
  ExamPlanRepository,
  type TodoLinkedReminders,
  type TodoPatch,
} from "./repositories/todos.repository";
export {
  FriendshipRepository,
  MeetupRepository,
  type FriendshipRow,
  type MeetupRow,
} from "./repositories/social.repository";
export {
  CircleRepository,
  CircleMembershipRepository,
  InviteRepository,
  AvailabilityWindowRepository,
  AvailabilityGrantRepository,
  HangoutRepository,
  type CircleRow,
  type CircleMemberRow,
  type InviteRow,
  type HangoutRow,
  type HangoutRsvpRow,
  type HangoutRecurrenceRow,
  type StoredAvailabilityWindow,
  type StoredGrant,
} from "./repositories/circles.repository";
export { ChatMessageRepository } from "./repositories/chat.repository";
export {
  MessageRepository,
  ConversationReadRepository,
  type MessageRow,
  type MessageMediaRow,
  type MessageEmbedRow,
  type MessageReplyRow,
} from "./repositories/messages.repository";
export { HealthSnapshotRepository } from "./repositories/health.repository";
export {
  AvailabilityMarksRepository,
  type AvailabilityMarkRow,
} from "./repositories/availability-marks.repository";
export {
  PursuitRepository,
  type PursuitPatch,
} from "./repositories/pursuits.repository";
export {
  ProjectRepository,
  ProjectStepRepository,
  ProjectMemberRepository,
  type ProjectMemberRow,
} from "./repositories/projects.repository";
export {
  TimeSliceRepository,
  ProjectCadenceRepository,
  ProgressEventRepository,
} from "./repositories/cohesion.repository";
export {
  RhythmRepository,
  type RhythmPatch,
} from "./repositories/rhythms.repository";
export { CycleLogRepository } from "./repositories/cycle-log.repository";
export { JournalRepository } from "./repositories/journal.repository";
export {
  TrackerRepository,
  type TrackerMetaPatch,
} from "./repositories/tracker.repository";
export { TrackerGroupRepository } from "./repositories/tracker-group.repository";
export {
  TrackerComparisonRepository,
  ComparisonMemberRepository,
  type TrackerComparisonRow,
  type ComparisonMemberRow,
} from "./repositories/tracker-comparison.repository";
export {
  MediaComparisonRepository,
  MediaComparisonMemberRepository,
  type MediaComparisonRow,
  type MediaComparisonMemberRow,
} from "./repositories/media-comparison.repository";
export {
  CardImageRepository,
  type CardImageRow,
} from "./repositories/card-image.repository";
export { ActivityCounterRepository } from "./repositories/activity-counter.repository";
export {
  DayCopyRepository,
  type DayCopy,
} from "./repositories/day-copy.repository";
export {
  UserRepository,
  type PublicUserRow,
} from "./repositories/user.repository";
export { DeletedUserRepository } from "./repositories/deleted-user.repository";
export {
  FeedRepository,
  FeedItemRepository,
  FeedSubscriptionRepository,
  ReaderFolderRepository,
  ItemReadRepository,
} from "./repositories/feeds.repository";
export {
  UserBlockRepository,
  ContentReportRepository,
  type UserBlockRow,
  type ContentReportRow,
} from "./repositories/moderation.repository";
export {
  StoryRepository,
  StoryViewRepository,
  type StoryRow,
  type StoryAudienceRow,
  type ReapedStory,
} from "./repositories/stories.repository";
export {
  DeviceTokenRepository,
  NotificationRepository,
  type DeviceTokenRow,
  type RegisterDeviceInput,
  type NotificationRow,
} from "./repositories/notifications.repository";
export {
  ConfigRepository,
  type ConfigRow,
} from "./repositories/config.repository";
export {
  LlmHubRepository,
  type LlmRouteOverride,
  type LlmRoutesConfig,
  type LlmProviderStatus,
  type LlmHubStatus,
  type LlmMetricRow,
  type LlmMetricSample,
} from "./repositories/llm-hub.repository";
export {
  LibraryRepository,
  type LibraryItemRow,
} from "./repositories/library.repository";
export {
  MessageReactionRepository,
  type MessageReactionRow,
  type ReactionSummaryRow,
} from "./repositories/message-reaction.repository";
export {
  SubscriptionRepository,
  BillingEventRepository,
  TrialLedgerRepository,
  BillingTombstoneRepository,
  BillingAlertRepository,
  WebhookHealthRepository,
  BillingTimelineRepository,
  AiUsageRepository,
  AccessCodeRepository,
  BillingConfigRepository,
  type BillingAlertRow,
  type WebhookHealthRow,
  type EventClaim,
  type TombstoneRow,
  type TombstoneStatus,
  type TrialIncarnation,
  type TrialLedgerRow,
} from "./repositories/billing.repository";
export {
  CalendarFeedRepository,
  CalendarSourceRepository,
  ExternalEventRepository,
  type CalendarSyncStamp,
} from "./repositories/calendar.repository";
export {
  IntegrationLinkRepository,
  type IntegrationLinkRow,
  type IntegrationLinkInput,
  type IntegrationLinkRequestRow,
  type IntegrationLinkRequestInput,
} from "./repositories/integration-link.repository";
export {
  FocusStateRepository,
  type LiveFocusPatch,
} from "./repositories/focus-state.repository";
export { canonicalizeEmail } from "./canonical-email";
