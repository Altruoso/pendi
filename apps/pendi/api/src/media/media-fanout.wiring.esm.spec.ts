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
 * Two facts about the assembled GRAPH, both invisible to `tsc`. Dropping
 * `MediaComparisonFanoutModule` from `MediaModule.imports` resolves
 * `TrackedMediaService`'s `@Optional()` parameter to `undefined` in silence and
 * kills live progress in production with this suite still green. And both
 * `TrackedMediaRepository` and `TrackedMediaService` satisfy `TrackedMediaPort`,
 * but only the service announces, so which one a chat turn binds has to be
 * asserted.
 */
@Global()
@Module({
  providers: [
    { provide: BETTER_AUTH, useValue: {} },
    // Four tokens that only have to RESOLVE: nothing here purges a file,
    // memoises a release, checks an entitlement or routes a turn. The last two
    // are `@Global()` in the running app, so the graph reaches them unimported.
    { provide: StorageService, useValue: {} },
    { provide: CacheService, useValue: {} },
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
    // `undefined` here is a feature that silently does nothing.
    expect(
      (svc as unknown as { comparisons?: MediaComparisonFanoutService })
        .comparisons,
    ).toBeInstanceOf(MediaComparisonFanoutService);
    await mod.close();
  });

  it('resolves it from the token, not from a copy declared beside it', async () => {
    // A local provider ADDED beside the import fails here. One that REPLACES it
    // does not: with a single consumer there is no second instance to differ
    // from, and the fan-out is stateless, so the escape is behaviourally empty.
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
    // The assembled port rather than the injected field, because the binding
    // site is what can go wrong: `mark_watched` and `untrack_media` write
    // through exactly this object.
    const ctx = chat.toolCtx.call(chat, 'u-1', {});
    expect(ctx.trackedMedia).toBe(mod.get(TrackedMediaService));
    await mod.close();
  });
});
