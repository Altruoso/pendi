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
 * That every declared job actually mounts. The failure it catches is two
 * decorators taking the same `name:`, which silently costs a sweep — `main.ts`
 * refuses to serve on that, but a boot is a late place to find out.
 *
 * **NOT the graph a deployment assembles.** The module SET here is a subset,
 * which is exactly why the assertion is anchored to the SOURCE TREE and not to
 * the list below.
 */
@Global()
@Module({
  providers: [{ provide: BETTER_AUTH, useValue: {} }],
  exports: [BETTER_AUTH],
})
class StubAuthModule {}

/** Hand-written, and it does not need to be trusted: a module missing here
 *  mounts no job while its decorators still count in the scan. The one hole is
 *  that a TOTAL lets two faults cancel. */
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

const SRC_ROOT = join(__dirname, '..');

/** The one decorator in the tree that is not a job — a probe reading back the
 *  metadata key. Its class is provided to no module, so nothing mounts it. */
const PROBE_FILE = join('scheduler', 'cron-registration.ts');

/** The half a running app cannot supply: `declaredCrons` only sees decorators
 *  on classes some module provided, so alone it would agree with itself. */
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
    // Bootstrap catch-up timers and every mounted cron arm real timers; without
    // fake ones the suite never exits.
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('mounts one job per @Cron written in the tree, losing none', async () => {
    const inSource = cronsDeclaredInSource();
    // A scan that walked the wrong directory finds nothing, and agrees with an
    // app that mounted nothing.
    expect(inSource).toBeGreaterThan(0);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ScheduleModule.forRoot(),
        // `url: null` makes the publishers no-op rather than dial a broker.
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
