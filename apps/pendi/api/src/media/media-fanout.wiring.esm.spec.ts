import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { EventsModule } from '@pendi/events';
import { BETTER_AUTH } from '../auth/better-auth';
import { DbModule } from '../db/db.module';
import { DbService } from '../db/db.service';
import { MediaComparisonFanoutService } from '../media-comparisons/media-comparison-fanout.service';
import { CacheService } from '../cache/cache.service';
import { StorageService } from '../storage/storage.service';
import { MediaController } from './media.controller';
import { MediaModule } from './media.module';

/**
 * That the fan-out is actually WIRED into the module that marks episodes.
 *
 * `MediaController` takes it `@Optional()`, for the good reason its own comment
 * gives — a test that only cares about the mark should not have to stand up a
 * socket. The cost of that decorator is this file: drop
 * `MediaComparisonFanoutModule` from `MediaModule.imports` and Nest resolves the
 * parameter to `undefined` in silence, the optional-chained call at the write
 * path becomes a no-op, and the entire live-progress feature is dead in
 * production with `tsc`, biome and every other test in this suite still green.
 *
 * So the binding is a fact about the assembled graph, not about any file the
 * compiler reads, and it is checked the way `user-cue.wiring.esm.spec.ts` checks
 * its own: by compiling the module and asking what came out.
 *
 * `DbService` is the single override that makes this cheap. Every repository in
 * the graph is built from it by a factory in `DbModule`, so one stub stands in
 * for all of them — none is touched during DI, and nothing here dials a
 * database. It is an `.esm.spec.ts` because the controllers in the graph carry
 * guards that import better-auth.
 */
@Global()
@Module({
  providers: [
    { provide: BETTER_AUTH, useValue: {} },
    // `PurgeService` (a `DbModule` provider) reaches object storage to drop a
    // deleted account's files. Nothing here purges anything; the token only has
    // to resolve.
    { provide: StorageService, useValue: {} },
    // Likewise `CacheService`, which the release notifier memoises through.
    { provide: CacheService, useValue: {} },
  ],
  exports: [BETTER_AUTH, StorageService, CacheService],
})
class StubGlobalsModule {}

const build = async () =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      // `url: null` — the publisher no-ops rather than dialling a broker.
      EventsModule.forRoot({ url: null }),
      StubGlobalsModule,
      DbModule,
      MediaModule,
    ],
  })
    .overrideProvider(DbService)
    .useValue({})
    .compile();

describe('the media write path can reach the comparisons fan-out', () => {
  it('resolves the fan-out into the controller that marks episodes', async () => {
    const mod = await build();
    const ctrl = mod.get(MediaController);
    // The `@Optional()` parameter is the whole question: `undefined` here is a
    // feature that silently does nothing.
    expect(
      (ctrl as unknown as { comparisons?: MediaComparisonFanoutService })
        .comparisons,
    ).toBeInstanceOf(MediaComparisonFanoutService);
    await mod.close();
  });

  it('resolves it from the token, not from a copy declared beside it', async () => {
    // What this pins: the object the controller holds IS what the injector
    // gives for the token, so a second local declaration ADDED to
    // `MediaModule.providers` beside the import fails here instead of quietly
    // shadowing it for this one consumer.
    //
    // What it does NOT pin: the import REPLACED by a local provider. This graph
    // has a single consumer and never imports `MediaComparisonsModule`, so
    // there is no second instance for the assertion to differ from. That escape
    // is behaviourally empty anyway — the fan-out carries no state and announces
    // through the global `RealtimeService` either way — so the graph is left
    // small rather than grown to close it.
    const mod = await build();
    const ctrl = mod.get(MediaController) as unknown as {
      comparisons?: MediaComparisonFanoutService;
    };
    expect(ctrl.comparisons).toBe(mod.get(MediaComparisonFanoutService));
    await mod.close();
  });
});
