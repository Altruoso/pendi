import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
 * That every `@Cron` this API declares actually becomes a job.
 *
 * `cron-registration.spec.ts` next door proves the check itself on fixtures it
 * builds. What no unit test sees is the app's OWN decorators meeting one
 * scheduler: two of them taking the same `name:` costs one sweep, silently, at
 * boot. `main.ts` refuses to serve when that happens, but a boot is a late
 * place to find out — and a late place that a container restarts into — so the
 * same assertion runs here.
 *
 * This is NOT the graph a deployment assembles. `AppModule` imports every
 * module in the app, with a real `AuthModule` and a real `DbService` that each
 * dial SurrealDB before a cron is mounted, and a `ConfigModule` reading the
 * environment. So this builds only the modules the cron-bearing classes need,
 * stubs `BETTER_AUTH`, replaces `DbService`, ignores the env file, gives
 * `EventsModule` no broker and fakes timers. None of those five substitutions
 * touches a `@Cron` — the decorators under test are read off the real provider
 * classes — but the module SET is a subset, which is exactly why the assertion
 * below is anchored to the source tree rather than to the list.
 *
 * It is an `.esm.spec.ts` because several of these modules carry controllers
 * whose guard imports better-auth.
 */
@Global()
@Module({
  providers: [{ provide: BETTER_AUTH, useValue: {} }],
  exports: [BETTER_AUTH],
})
class StubAuthModule {}

/**
 * Every module that provides a class declaring at least one `@Cron`. Written by
 * hand, and mostly not trusted: a module missing from here contributes no job
 * to the boot below while its decorators still count in the source scan, so the
 * count comes up short and the assertion turns red.
 *
 * "Mostly", because the count is a total and two faults can cancel. Dropping a
 * module here (−1 mounted) while some class is provided by a second module (+1
 * mounted) lands back on the same total and passes, with one site missing and
 * another listed twice. Each fault alone is caught; only the coincidence is
 * not, and the cost is narrower coverage HERE — production boots `AppModule`,
 * not this list, so it still mounts every job. Re-adding a per-site assertion
 * is what would close that, and that gap is the whole of what it would buy:
 * anti-vacuity is already covered by the scan's own `toBeGreaterThan(0)`.
 */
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

/** `apps/pendi/api/src` — everything this API compiles into `dist`. */
const SRC_ROOT = join(__dirname, '..');

/**
 * The only `@Cron` in the tree that is not a job: `cron-registration.ts`
 * decorates a probe method to read back the metadata key the decorator writes
 * under. Its class is never provided to a module, so nothing mounts it.
 */
const PROBE_FILE = join('scheduler', 'cron-registration.ts');

/**
 * How many `@Cron` decorators the source contains, counted from the files
 * themselves. This is the half of the comparison that a running app cannot
 * supply: `declaredCrons` can only see decorators on classes some module
 * actually provided, so on its own it would agree with itself about a `@Cron`
 * written in a module nobody imported here.
 *
 * A decorator this counts and the boot does not mount fails this spec, which is
 * the point — whether it went missing because a module is absent from
 * `CRON_MODULES`, because no module provides the class at all, or because it
 * sits on a request-scoped provider the library declines to mount.
 */
function cronsDeclaredInSource(): number {
  let found = 0;
  for (const entry of readdirSync(SRC_ROOT, { recursive: true })) {
    const relative = String(entry);
    if (!relative.endsWith('.ts') || relative.endsWith('.spec.ts')) continue;
    if (relative === PROBE_FILE) continue;
    const source = readFileSync(join(SRC_ROOT, relative), 'utf8');
    found += source.match(/@Cron\(/g)?.length ?? 0;
  }
  return found;
}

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

  it('mounts one job per @Cron written in the tree, losing none', async () => {
    const inSource = cronsDeclaredInSource();
    // A scan that walked the wrong directory would find nothing and agree with
    // an app that mounted nothing.
    expect(inSource).toBeGreaterThan(0);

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
      const declared = declaredCrons(app);
      expect(declared).not.toBeNull();
      expect(declared ?? []).toHaveLength(inSource);

      expect(() => assertEveryCronRegistered(app)).not.toThrow();
    } finally {
      await app.close();
    }
  });
});
