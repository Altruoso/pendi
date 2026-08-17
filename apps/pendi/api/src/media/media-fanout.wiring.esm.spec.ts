import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { EventsModule } from '@pendi/events';
import { BETTER_AUTH } from '../auth/better-auth';
import { EntitlementService } from '@pendi/billing';
import { ChatModule } from '../chat/chat.module';
import { ChatService } from '../chat/chat.service';
import { DbModule } from '../db/db.module';
import { DbService } from '../db/db.service';
import { ModelHubService } from '../llm/model-hub.service';
import { MediaComparisonFanoutService } from '../media-comparisons/media-comparison-fanout.service';
import { CacheService } from '../cache/cache.service';
import { StorageService } from '../storage/storage.service';
import { MediaModule } from './media.module';
import { TrackedMediaService } from './tracked-media.service';

/**
 * That the fan-out is actually WIRED into the writes that mark episodes, and
 * that the chat door is wired to the same object.
 *
 * `TrackedMediaService` takes the fan-out `@Optional()`, for the good reason its
 * own comment gives — a test that only cares about the mark should not have to
 * stand up a socket. The cost of that decorator is this file: drop
 * `MediaComparisonFanoutModule` from `MediaModule.imports` and Nest resolves the
 * parameter to `undefined` in silence, the optional-chained call at the write
 * path becomes a no-op, and the entire live-progress feature is dead in
 * production with `tsc`, biome and every other test in this suite still green.
 *
 * The second describe pins the half this branch found broken. A chat turn's
 * `trackedMedia` port was the raw `TrackedMediaRepository`, which writes without
 * announcing, so a title marked or dropped in chat moved nobody else's view —
 * while the tracker port bound two lines away was already the announcing
 * SERVICE. Both objects satisfy `TrackedMediaPort`, so nothing in `tsc` can tell
 * them apart and the binding has to be asserted.
 *
 * So both are facts about the assembled graph, not about any file the compiler
 * reads, and they are checked the way `user-cue.wiring.esm.spec.ts` checks its
 * own: by compiling the module and asking what came out.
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
    // `BillingModule` and `LlmModule` are `@Global()` in the running app, so the
    // graph below reaches these two without importing either. Nothing here
    // checks an entitlement or routes a turn; the tokens only have to resolve.
    { provide: EntitlementService, useValue: {} },
    { provide: ModelHubService, useValue: {} },
  ],
  exports: [
    BETTER_AUTH,
    StorageService,
    CacheService,
    EntitlementService,
    ModelHubService,
  ],
})
class StubGlobalsModule {}

const build = async (extra: Parameters<typeof Test.createTestingModule>[0]) =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      // `url: null` — the publisher no-ops rather than dialling a broker.
      EventsModule.forRoot({ url: null }),
      StubGlobalsModule,
      DbModule,
      ...(extra.imports ?? []),
    ],
  })
    .overrideProvider(DbService)
    .useValue({})
    .compile();

describe('the media write path can reach the comparisons fan-out', () => {
  it('resolves the fan-out into the service that marks episodes', async () => {
    const mod = await build({ imports: [MediaModule] });
    const svc = mod.get(TrackedMediaService);
    // The `@Optional()` parameter is the whole question: `undefined` here is a
    // feature that silently does nothing.
    expect(
      (svc as unknown as { comparisons?: MediaComparisonFanoutService })
        .comparisons,
    ).toBeInstanceOf(MediaComparisonFanoutService);
    await mod.close();
  });

  it('resolves it from the token, not from a copy declared beside it', async () => {
    // What this pins: the object the service holds IS what the injector gives
    // for the token, so a second local declaration ADDED to
    // `MediaModule.providers` beside the import fails here instead of quietly
    // shadowing it for this one consumer.
    //
    // What it does NOT pin: the import REPLACED by a local provider. This graph
    // has a single consumer and never imports `MediaComparisonsModule`, so
    // there is no second instance for the assertion to differ from. That escape
    // is behaviourally empty anyway — the fan-out carries no state and announces
    // through the global `RealtimeService` either way — so the graph is left
    // small rather than grown to close it.
    const mod = await build({ imports: [MediaModule] });
    const svc = mod.get(TrackedMediaService) as unknown as {
      comparisons?: MediaComparisonFanoutService;
    };
    expect(svc.comparisons).toBe(mod.get(MediaComparisonFanoutService));
    await mod.close();
  });
});

describe('a chat turn writes media through the announcing door', () => {
  it('binds the tool port to the service and not to the repository', async () => {
    const mod = await build({ imports: [ChatModule] });
    const chat = mod.get(ChatService) as unknown as {
      toolCtx: (userId: string, profile: unknown) => { trackedMedia: unknown };
    };
    // The assembled port, not the injected field: the binding site is where the
    // repository used to be handed to the tools, so that is what has to be
    // asked. `mark_watched` and `untrack_media` write through exactly this
    // object.
    const ctx = chat.toolCtx.call(chat, 'u-1', {});
    expect(ctx.trackedMedia).toBe(mod.get(TrackedMediaService));
    await mod.close();
  });
});
