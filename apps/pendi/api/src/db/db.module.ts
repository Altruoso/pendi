import { Global, Module, type Provider } from '@nestjs/common';
import {
  AvailabilityGrantRepository,
  AvailabilityWindowRepository,
  AvatarRepository,
  ChatMessageRepository,
  CircleMembershipRepository,
  CircleRepository,
  ConversationReadRepository,
  AvailabilityMarksRepository,
  CycleLogRepository,
  JournalRepository,
  TrackerRepository,
  TrackerGroupRepository,
  TrackerComparisonRepository,
  ComparisonMemberRepository,
  MediaComparisonRepository,
  MediaComparisonMemberRepository,
  CardImageRepository,
  ActivityCounterRepository,
  DashboardRepository,
  DayCopyRepository,
  FeedItemRepository,
  FeedRepository,
  FeedSubscriptionRepository,
  HangoutRepository,
  InviteRepository,
  ItemReadRepository,
  ReaderFolderRepository,
  ExamPlanRepository,
  FocusSessionRepository,
  FriendshipRepository,
  HealthSnapshotRepository,
  MediaReleaseRepository,
  ReleaseNoticeRepository,
  PlanBlockNoticeRepository,
  MeetupRepository,
  MessageRepository,
  OverrideRepository,
  ProfileRepository,
  ProjectMemberRepository,
  ProjectRepository,
  ProjectStepRepository,
  TimeSliceRepository,
  ProjectCadenceRepository,
  ProgressEventRepository,
  PursuitRepository,
  RhythmRepository,
  ReminderRepository,
  ScheduleRepository,
  TodoRepository,
  TrackedMediaRepository,
  UserRepository,
  DeletedUserRepository,
  UserBlockRepository,
  ContentReportRepository,
  StoryRepository,
  StoryViewRepository,
  DeviceTokenRepository,
  NotificationRepository,
  ConfigRepository,
  LlmHubRepository,
  LibraryRepository,
  MessageReactionRepository,
  SubscriptionRepository,
  BillingEventRepository,
  BillingTimelineRepository,
  TrialLedgerRepository,
  BillingTombstoneRepository,
  BillingAlertRepository,
  WebhookHealthRepository,
  AiUsageRepository,
  AccessCodeRepository,
  BillingConfigRepository,
  CalendarFeedRepository,
  CalendarSourceRepository,
  ExternalEventRepository,
  PlanConflictDecisionRepository,
  IntegrationLinkRepository,
  FocusStateRepository,
} from '@pendi/data';
import { DbService } from './db.service';
import { PurgeService } from './purge.service';
import { UserResolver } from './user-resolver.service';

/** Every repository whose constructor is just (handle: DbHandle). */
const simpleRepos = [
  DashboardRepository,
  AvatarRepository,
  DayCopyRepository,
  ScheduleRepository,
  OverrideRepository,
  TrackedMediaRepository,
  ReleaseNoticeRepository,
  PlanBlockNoticeRepository,
  CycleLogRepository,
  JournalRepository,
  TrackerRepository,
  TrackerGroupRepository,
  TrackerComparisonRepository,
  ComparisonMemberRepository,
  MediaComparisonRepository,
  MediaComparisonMemberRepository,
  CardImageRepository,
  ActivityCounterRepository,
  ReminderRepository,
  FocusSessionRepository,
  ExamPlanRepository,
  PursuitRepository,
  ProjectRepository,
  ProjectStepRepository,
  ProjectMemberRepository,
  TimeSliceRepository,
  ProjectCadenceRepository,
  ProgressEventRepository,
  RhythmRepository,
  FriendshipRepository,
  HealthSnapshotRepository,
  MeetupRepository,
  CircleRepository,
  CircleMembershipRepository,
  InviteRepository,
  AvailabilityWindowRepository,
  AvailabilityGrantRepository,
  HangoutRepository,
  ChatMessageRepository,
  MessageRepository,
  ConversationReadRepository,
  AvailabilityMarksRepository,
  UserRepository,
  DeletedUserRepository,
  FeedRepository,
  FeedItemRepository,
  FeedSubscriptionRepository,
  ReaderFolderRepository,
  ItemReadRepository,
  UserBlockRepository,
  ContentReportRepository,
  StoryRepository,
  StoryViewRepository,
  DeviceTokenRepository,
  NotificationRepository,
  ConfigRepository,
  LlmHubRepository,
  LibraryRepository,
  MessageReactionRepository,
  SubscriptionRepository,
  BillingEventRepository,
  BillingTimelineRepository,
  TrialLedgerRepository,
  BillingTombstoneRepository,
  BillingAlertRepository,
  WebhookHealthRepository,
  AiUsageRepository,
  AccessCodeRepository,
  BillingConfigRepository,
  CalendarFeedRepository,
  CalendarSourceRepository,
  ExternalEventRepository,
  PlanConflictDecisionRepository,
  IntegrationLinkRepository,
  FocusStateRepository,
] as const;

/**
 * @pendi/data repositories carry no Nest metadata, so they are provided via
 * factories keyed by the class itself — injection sites keep injecting by
 * type, unchanged. DbService implements the package's DbHandle.
 */
const repositoryProviders: Provider[] = [
  ...simpleRepos.map((Repo) => ({
    provide: Repo,
    useFactory: (db: DbService) => new Repo(db),
    inject: [DbService],
  })),
  {
    // A commitment leaving the profile takes the time slices carved out of it
    // (issue #180). It is composed here rather than enforced in the controller
    // because `save` is the one crossing point every door shares — the HTTP
    // route, the on-device path, and the `remove_commitment` chat tool.
    provide: ProfileRepository,
    useFactory: (db: DbService, timeSlices: TimeSliceRepository) =>
      new ProfileRepository(db, {
        removeSlicesByContainer: (userId, containerId) =>
          timeSlices.removeByContainer(userId, containerId),
      }),
    inject: [DbService, TimeSliceRepository],
  },
  {
    provide: MediaReleaseRepository,
    useFactory: (db: DbService, tracked: TrackedMediaRepository) =>
      new MediaReleaseRepository(db, tracked),
    inject: [DbService, TrackedMediaRepository],
  },
  {
    // Todos own their linked reminder's lifecycle (complete/clear/move the cue
    // with the todo), so this one is composed rather than simple. It also
    // cascades the rows that hang off a todo from outside it — a time slice
    // targeting it, and its ledger (issue #180) — because the chat tool
    // `remove_todo` writes straight through the repository.
    provide: TodoRepository,
    useFactory: (
      db: DbService,
      reminders: ReminderRepository,
      timeSlices: TimeSliceRepository,
      progressEvents: ProgressEventRepository,
    ) =>
      new TodoRepository(db, reminders, {
        removeSlicesByTarget: (userId, targetId) =>
          timeSlices.removeByTarget(userId, targetId),
        removeLedgerBySubject: (userId, subjectId) =>
          progressEvents.removeBySubject(userId, subjectId),
      }),
    inject: [
      DbService,
      ReminderRepository,
      TimeSliceRepository,
      ProgressEventRepository,
    ],
  },
];

/** The syren db pattern: one connection service + thin per-table repositories. */
@Global()
@Module({
  providers: [DbService, PurgeService, UserResolver, ...repositoryProviders],
  exports: [
    DbService,
    PurgeService,
    UserResolver,
    ...simpleRepos,
    ProfileRepository,
    MediaReleaseRepository,
    TodoRepository,
  ],
})
export class DbModule {}
