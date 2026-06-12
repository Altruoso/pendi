import type { DbHandle } from "./db-handle";
import {
  AvatarRepository,
  ProfileRepository,
} from "./repositories/profile.repository";
import {
  OverrideRepository,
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
import { ChatMessageRepository } from "./repositories/chat.repository";
import { HealthSnapshotRepository } from "./repositories/health.repository";
import { PursuitRepository } from "./repositories/pursuits.repository";
import { CycleLogRepository } from "./repositories/cycle-log.repository";
import { DayCopyRepository } from "./repositories/day-copy.repository";
import { UserRepository } from "./repositories/user.repository";
import {
  FeedRepository,
  FeedItemRepository,
  FeedSubscriptionRepository,
  ItemReadRepository,
  ReaderFolderRepository,
} from "./repositories/feeds.repository";

/** The full repository set over one connection. */
export interface PendiRepositories {
  profiles: ProfileRepository;
  avatars: AvatarRepository;
  schedules: ScheduleRepository;
  overrides: OverrideRepository;
  trackedMedia: TrackedMediaRepository;
  mediaReleases: MediaReleaseRepository;
  todos: TodoRepository;
  reminders: ReminderRepository;
  focusSessions: FocusSessionRepository;
  examPlans: ExamPlanRepository;
  pursuits: PursuitRepository;
  cycleLogs: CycleLogRepository;
  friendships: FriendshipRepository;
  meetups: MeetupRepository;
  chatMessages: ChatMessageRepository;
  healthSnapshots: HealthSnapshotRepository;
  dayCopies: DayCopyRepository;
  users: UserRepository;
  feeds: FeedRepository;
  feedItems: FeedItemRepository;
  feedSubs: FeedSubscriptionRepository;
  readerFolders: ReaderFolderRepository;
  itemReads: ItemReadRepository;
}

export function createRepositories(handle: DbHandle): PendiRepositories {
  const trackedMedia = new TrackedMediaRepository(handle);
  return {
    profiles: new ProfileRepository(handle),
    avatars: new AvatarRepository(handle),
    schedules: new ScheduleRepository(handle),
    overrides: new OverrideRepository(handle),
    trackedMedia,
    mediaReleases: new MediaReleaseRepository(handle, trackedMedia),
    todos: new TodoRepository(handle),
    reminders: new ReminderRepository(handle),
    focusSessions: new FocusSessionRepository(handle),
    examPlans: new ExamPlanRepository(handle),
    pursuits: new PursuitRepository(handle),
    cycleLogs: new CycleLogRepository(handle),
    friendships: new FriendshipRepository(handle),
    meetups: new MeetupRepository(handle),
    chatMessages: new ChatMessageRepository(handle),
    healthSnapshots: new HealthSnapshotRepository(handle),
    dayCopies: new DayCopyRepository(handle),
    users: new UserRepository(handle),
    feeds: new FeedRepository(handle),
    feedItems: new FeedItemRepository(handle),
    feedSubs: new FeedSubscriptionRepository(handle),
    readerFolders: new ReaderFolderRepository(handle),
    itemReads: new ItemReadRepository(handle),
  };
}
