import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { EventsModule } from '@pendi/events';
import { BETTER_AUTH } from '../auth/better-auth';
import { BillingModule } from '../billing/billing.module';
import { CacheModule } from '../cache/cache.module';
import { CalendarSourcesModule } from '../calendar-sources/calendar-sources.module';
import { CardsModule } from '../cards/cards.module';
import { CirclesModule } from '../circles/circles.module';
import { DbModule } from '../db/db.module';
import { DbService } from '../db/db.service';
import { FeedsModule } from '../feeds/feeds.module';
import { LlmModule } from '../llm/llm.module';
import { MediaModule } from '../media/media.module';
import { PlansModule } from '../plans/plans.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { RhythmsModule } from '../rhythms/rhythms.module';
import { StorageModule } from '../storage/storage.module';
import { StoriesModule } from '../stories/stories.module';
import { TodosModule } from '../todos/todos.module';
import { assertEveryCronRegistered, declaredCrons } from './cron-registration';

/**
 * That every `@Cron` this API declares actually becomes a job, assembled the
 * way a deployment assembles it.
 *
 * `cron-registration.spec.ts` next door proves the check itself on fixtures it
 * builds. What no unit test sees is the app's OWN eighteen decorators meeting
 * one scheduler: two of them taking the same `name:` costs one sweep, silently,
 * at boot. `main.ts` refuses to serve when that happens, but a boot is a late
 * place to find out, so the same assertion runs here over the real modules.
 *
 * It is an `.esm.spec.ts` because several of these modules carry controllers
 * whose guard imports better-auth; the stub module below stands in for the
 * AuthModule the real `AppModule` provides globally, and `DbService` is
 * replaced so nothing dials SurrealDB. Neither substitution touches a `@Cron`:
 * the decorators under test are read off the real provider classes.
 */
@Global()
@Module({
  providers: [{ provide: BETTER_AUTH, useValue: {} }],
  exports: [BETTER_AUTH],
})
class StubAuthModule {}

/** Every module that provides a class declaring at least one `@Cron`. */
const CRON_MODULES = [
  BillingModule,
  CalendarSourcesModule,
  CardsModule,
  CirclesModule,
  DbModule,
  FeedsModule,
  MediaModule,
  PlansModule,
  RhythmsModule,
  StoriesModule,
  TodosModule,
];

describe('the API’s own cron declarations, assembled', () => {
  beforeEach(() => {
    // `CalendarPollerService` and `ReleaseSyncService` each arm an 8s catch-up
    // timer in `onApplicationBootstrap`, and mounting a cron arms one too. Fake
    // timers keep all of them off the real event loop, so the suite exits.
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('loses no job when the cron-bearing modules boot together', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ScheduleModule.forRoot(),
        // `url: null` — the publishers no-op rather than dialling a broker.
        EventsModule.forRoot({ url: null }),
        StubAuthModule,
        CacheModule,
        LlmModule,
        StorageModule,
        RealtimeModule,
        ...CRON_MODULES,
      ],
    })
      .overrideProvider(DbService)
      .useValue({ getDb: () => ({}) })
      .compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    try {
      // One job from each module above. Without this the assertion below could
      // pass over a graph that had quietly stopped contributing any cron at
      // all, proving nothing about the eighteen it exists to protect.
      expect(declaredCrons(app)?.map((cron) => cron.site)).toEqual(
        expect.arrayContaining([
          'BillingCronService.reconcileExpiries',
          'CalendarPollerService.tick',
          'CardImageSweeper.sweepExpired',
          'FeedsPoller.tick',
          'HangoutsPoller.tick',
          'PlanBlockNotificationsService.sweep',
          'PurgeService.sweepOrphanedUploads',
          'ReleaseSyncService.sync',
          'RemindersService.deliverDue',
          'RhythmNotificationsService.sweep',
          'StoriesPoller.sweep',
        ]),
      );

      expect(() => assertEveryCronRegistered(app)).not.toThrow();
    } finally {
      await app.close();
    }
  });
});
