import type { DbHandle } from "./db-handle";
import {
  AvatarRepository,
  ProfileRepository,
} from "./repositories/profile.repository";
import { DashboardRepository } from "./repositories/dashboard.repository";
import {
  OverrideRepository,
  PlanConflictDecisionRepository,
  ScheduleRepository,
} from "./repositories/plans.repository";
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from "./repositories/media.repository";
import {
  ExamPlanRepository,
  FocusSessionRepository,
  ReminderRepository,
  TodoRepository,
} from "./repositories/todos.repository";
import {
  FriendshipRepository,
  MeetupRepository,
} from "./repositories/social.repository";
import {
  AvailabilityGrantRepository,
  AvailabilityWindowRepository,
  CircleMembershipRepository,
  CircleRepository,
  HangoutRepository,
  InviteRepository,
} from "./repositories/circles.repository";
import { ChatMessageRepository } from "./repositories/chat.repository";
import {
  ConversationReadRepository,
  MessageRepository,
} from "./repositories/messages.repository";
import { HealthSnapshotRepository } from "./repositories/health.repository";
import { AvailabilityMarksRepository } from "./repositories/availability-marks.repository";
import { PursuitRepository } from "./repositories/pursuits.repository";
import {
  ProjectMemberRepository,
  ProjectRepository,
  ProjectStepRepository,
} from "./repositories/projects.repository";
import {
  ProgressEventRepository,
  ProjectCadenceRepository,
  TimeSliceRepository,
} from "./repositories/cohesion.repository";
import { RhythmRepository } from "./repositories/rhythms.repository";
import { CycleLogRepository } from "./repositories/cycle-log.repository";
import { JournalRepository } from "./repositories/journal.repository";
import { TrackerRepository } from "./repositories/tracker.repository";
import { TrackerGroupRepository } from "./repositories/tracker-group.repository";
import {
  ComparisonMemberRepository,
  TrackerComparisonRepository,
} from "./repositories/tracker-comparison.repository";
import {
  MediaComparisonMemberRepository,
  MediaComparisonRepository,
} from "./repositories/media-comparison.repository";
import { ActivityCounterRepository } from "./repositories/activity-counter.repository";
import { DayCopyRepository } from "./repositories/day-copy.repository";
import { UserRepository } from "./repositories/user.repository";
import { DeletedUserRepository } from "./repositories/deleted-user.repository";
import {
  UserBlockRepository,
  ContentReportRepository,
} from "./repositories/moderation.repository";
import {
  FeedRepository,
  FeedItemRepository,
  FeedSubscriptionRepository,
  ItemReadRepository,
  ReaderFolderRepository,
} from "./repositories/feeds.repository";
import {
  StoryRepository,
  StoryViewRepository,
} from "./repositories/stories.repository";
import {
  DeviceTokenRepository,
  NotificationRepository,
} from "./repositories/notifications.repository";
import { ConfigRepository } from "./repositories/config.repository";
import { LlmHubRepository } from "./repositories/llm-hub.repository";
import { LibraryRepository } from "./repositories/library.repository";
import { MessageReactionRepository } from "./repositories/message-reaction.repository";
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
} from "./repositories/billing.repository";
import {
  CalendarFeedRepository,
  CalendarSourceRepository,
  ExternalEventRepository,
} from "./repositories/calendar.repository";
import { IntegrationLinkRepository } from "./repositories/integration-link.repository";
import { FocusStateRepository } from "./repositories/focus-state.repository";

/** The full repository set over one connection. */
export interface PendiRepositories {
  profiles: ProfileRepository;
  dashboards: DashboardRepository;
  avatars: AvatarRepository;
  schedules: ScheduleRepository;
  overrides: OverrideRepository;
  planConflictDecisions: PlanConflictDecisionRepository;
  trackedMedia: TrackedMediaRepository;
  mediaReleases: MediaReleaseRepository;
  todos: TodoRepository;
  reminders: ReminderRepository;
  focusSessions: FocusSessionRepository;
  examPlans: ExamPlanRepository;
  pursuits: PursuitRepository;
  projects: ProjectRepository;
  projectSteps: ProjectStepRepository;
  projectMembers: ProjectMemberRepository;
  /** Project cohesion (#180): the declared split of committed time, recurring
   *  project work, and the one ledger both logs collapse into. */
  timeSlices: TimeSliceRepository;
  projectCadences: ProjectCadenceRepository;
  progressEvents: ProgressEventRepository;
  rhythms: RhythmRepository;
  cycleLogs: CycleLogRepository;
  journals: JournalRepository;
  trackers: TrackerRepository;
  trackerGroups: TrackerGroupRepository;
  /** One metric watched side by side with friends or a circle, plus the row
   *  per participant recording which of their own trackers feeds it. */
  trackerComparisons: TrackerComparisonRepository;
  comparisonMembers: ComparisonMemberRepository;
  /** One TITLE watched together, plus the row per member recording which of
   *  their own playlist rows is bound to it. Same consent machinery as the
   *  tracker comparison above; different subject. */
  mediaComparisons: MediaComparisonRepository;
  mediaComparisonMembers: MediaComparisonMemberRepository;
  activityCounters: ActivityCounterRepository;
  friendships: FriendshipRepository;
  meetups: MeetupRepository;
  circles: CircleRepository;
  circleMembers: CircleMembershipRepository;
  invites: InviteRepository;
  availabilityWindows: AvailabilityWindowRepository;
  availabilityGrants: AvailabilityGrantRepository;
  hangouts: HangoutRepository;
  chatMessages: ChatMessageRepository;
  messages: MessageRepository;
  conversationReads: ConversationReadRepository;
  availabilityMarks: AvailabilityMarksRepository;
  healthSnapshots: HealthSnapshotRepository;
  dayCopies: DayCopyRepository;
  users: UserRepository;
  deletedUsers: DeletedUserRepository;
  feeds: FeedRepository;
  feedItems: FeedItemRepository;
  feedSubs: FeedSubscriptionRepository;
  readerFolders: ReaderFolderRepository;
  itemReads: ItemReadRepository;
  userBlocks: UserBlockRepository;
  contentReports: ContentReportRepository;
  stories: StoryRepository;
  storyViews: StoryViewRepository;
  deviceTokens: DeviceTokenRepository;
  notifications: NotificationRepository;
  config: ConfigRepository;
  llmHub: LlmHubRepository;
  library: LibraryRepository;
  messageReactions: MessageReactionRepository;
  subscriptions: SubscriptionRepository;
  billingEvents: BillingEventRepository;
  trialLedger: TrialLedgerRepository;
  billingTombstones: BillingTombstoneRepository;
  aiUsage: AiUsageRepository;
  accessCodes: AccessCodeRepository;
  billingConfig: BillingConfigRepository;
  calendarFeeds: CalendarFeedRepository;
  calendarSources: CalendarSourceRepository;
  externalEvents: ExternalEventRepository;
  /** Chat-platform accounts a person has connected, and the pending approvals
   *  that become them. */
  integrationLinks: IntegrationLinkRepository;
  /** The ONE live pomodoro a person is inside right now — the finished runs it
   *  leaves behind live in `focusSessions`. */
  focusState: FocusStateRepository;
}

export function createRepositories(handle: DbHandle): PendiRepositories {
  const trackedMedia = new TrackedMediaRepository(handle);
  // Todos own their linked reminder's lifecycle, so the repository needs the
  // reminder repository to complete/clear/move the cue alongside the todo.
  const reminders = new ReminderRepository(handle);
  // …and, since a todo is a legal slice TARGET and ledger SUBJECT (#180), the
  // three cohesion repositories its deletion has to cascade into. Composed
  // here rather than in `remove`'s caller because the chat tools write through
  // the repository directly on both runtimes.
  const timeSlices = new TimeSliceRepository(handle);
  const progressEvents = new ProgressEventRepository(handle);
  const todoDependents = {
    removeSlicesByTarget: (userId: string, targetId: string) =>
      timeSlices.removeByTarget(userId, targetId),
    removeLedgerBySubject: async (userId: string, subjectId: string) => {
      await progressEvents.removeBySubject(userId, subjectId);
    },
  };
  return {
    // A commitment leaving the profile takes its time slices with it (#180);
    // `save` is the one crossing point the controller, the on-device path and
    // the `remove_commitment` tool all share.
    profiles: new ProfileRepository(handle, {
      removeSlicesByContainer: (userId, containerId) =>
        timeSlices.removeByContainer(userId, containerId),
    }),
    dashboards: new DashboardRepository(handle),
    avatars: new AvatarRepository(handle),
    schedules: new ScheduleRepository(handle),
    overrides: new OverrideRepository(handle),
    planConflictDecisions: new PlanConflictDecisionRepository(handle),
    trackedMedia,
    mediaReleases: new MediaReleaseRepository(handle, trackedMedia),
    todos: new TodoRepository(handle, reminders, todoDependents),
    reminders,
    focusSessions: new FocusSessionRepository(handle),
    examPlans: new ExamPlanRepository(handle),
    pursuits: new PursuitRepository(handle),
    projects: new ProjectRepository(handle),
    projectSteps: new ProjectStepRepository(handle),
    projectMembers: new ProjectMemberRepository(handle),
    timeSlices,
    projectCadences: new ProjectCadenceRepository(handle),
    progressEvents,
    rhythms: new RhythmRepository(handle),
    cycleLogs: new CycleLogRepository(handle),
    journals: new JournalRepository(handle),
    trackers: new TrackerRepository(handle),
    trackerGroups: new TrackerGroupRepository(handle),
    trackerComparisons: new TrackerComparisonRepository(handle),
    comparisonMembers: new ComparisonMemberRepository(handle),
    mediaComparisons: new MediaComparisonRepository(handle),
    mediaComparisonMembers: new MediaComparisonMemberRepository(handle),
    activityCounters: new ActivityCounterRepository(handle),
    friendships: new FriendshipRepository(handle),
    meetups: new MeetupRepository(handle),
    circles: new CircleRepository(handle),
    circleMembers: new CircleMembershipRepository(handle),
    invites: new InviteRepository(handle),
    availabilityWindows: new AvailabilityWindowRepository(handle),
    availabilityGrants: new AvailabilityGrantRepository(handle),
    hangouts: new HangoutRepository(handle),
    chatMessages: new ChatMessageRepository(handle),
    messages: new MessageRepository(handle),
    conversationReads: new ConversationReadRepository(handle),
    availabilityMarks: new AvailabilityMarksRepository(handle),
    healthSnapshots: new HealthSnapshotRepository(handle),
    dayCopies: new DayCopyRepository(handle),
    users: new UserRepository(handle),
    deletedUsers: new DeletedUserRepository(handle),
    feeds: new FeedRepository(handle),
    feedItems: new FeedItemRepository(handle),
    feedSubs: new FeedSubscriptionRepository(handle),
    readerFolders: new ReaderFolderRepository(handle),
    itemReads: new ItemReadRepository(handle),
    userBlocks: new UserBlockRepository(handle),
    contentReports: new ContentReportRepository(handle),
    stories: new StoryRepository(handle),
    storyViews: new StoryViewRepository(handle),
    deviceTokens: new DeviceTokenRepository(handle),
    notifications: new NotificationRepository(handle),
    config: new ConfigRepository(handle),
    llmHub: new LlmHubRepository(handle),
    library: new LibraryRepository(handle),
    messageReactions: new MessageReactionRepository(handle),
    subscriptions: new SubscriptionRepository(handle),
    billingEvents: new BillingEventRepository(handle),
    trialLedger: new TrialLedgerRepository(handle),
    billingTombstones: new BillingTombstoneRepository(handle),
    aiUsage: new AiUsageRepository(handle),
    accessCodes: new AccessCodeRepository(handle),
    billingConfig: new BillingConfigRepository(handle),
    calendarFeeds: new CalendarFeedRepository(handle),
    calendarSources: new CalendarSourceRepository(handle),
    externalEvents: new ExternalEventRepository(handle),
    integrationLinks: new IntegrationLinkRepository(handle),
    focusState: new FocusStateRepository(handle),
  };
}
