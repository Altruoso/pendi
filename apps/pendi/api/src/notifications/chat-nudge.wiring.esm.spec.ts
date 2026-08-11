import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  DeviceTokenRepository,
  NotificationRepository,
  UserRepository,
} from '@pendi/data';
import { BETTER_AUTH } from '../auth/better-auth';
import {
  CHAT_NUDGE_SINK,
  NOOP_CHAT_NUDGE_SINK,
  type ChatNudgeSink,
} from './chat-nudge.port';
import { NotificationsModule } from './notifications.module';

/**
 * That the chat seam is actually WIRED, and to the no-op.
 *
 * A token nothing can resolve is an API that dies at import, and `tsc` sees
 * none of it: whether `CHAT_NUDGE_SINK` is bound is a fact about the assembled
 * graph, not about any file the compiler reads. The seam exists so a later
 * binding is a one-line swap, and that promise is worth exactly as much as this
 * module compiling today.
 *
 * It is an `.esm.spec.ts` because `NotificationsModule` carries a controller
 * guarded by `AuthGuard`, which imports better-auth; the stub module below
 * stands in for the AuthModule/DbModule the real `AppModule` provides globally,
 * so the only thing under test is the binding.
 */
@Global()
@Module({
  providers: [
    { provide: BETTER_AUTH, useValue: {} },
    { provide: UserRepository, useValue: {} },
    { provide: DeviceTokenRepository, useValue: {} },
    { provide: NotificationRepository, useValue: {} },
  ],
  exports: [
    BETTER_AUTH,
    UserRepository,
    DeviceTokenRepository,
    NotificationRepository,
  ],
})
class StubGlobalsModule {}

describe('CHAT_NUDGE_SINK wiring', () => {
  it('resolves from NotificationsModule, bound to the no-op', async () => {
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        StubGlobalsModule,
        NotificationsModule,
      ],
    }).compile();

    expect(mod.get<ChatNudgeSink>(CHAT_NUDGE_SINK)).toBe(NOOP_CHAT_NUDGE_SINK);
    await mod.close();
  });
});

describe('the no-op chat sink', () => {
  // It is the permanent answer for every deployment running no chat adapter, so
  // "reached nobody" has to be a plain result and never a thrown one.
  it('reports nobody reached, for any audience, without throwing', async () => {
    const payload = {
      title: 'Deep Work',
      body: 'starts in 10 minutes',
      data: { kind: 'planBlock' as const },
    };
    await expect(
      NOOP_CHAT_NUDGE_SINK.nudgeUsers(['a', 'b'], payload, 'planBlocks'),
    ).resolves.toBe(0);
    await expect(
      NOOP_CHAT_NUDGE_SINK.nudgeUsers([], payload, 'planBlocks'),
    ).resolves.toBe(0);
    // Including the category it must never carry — the no-op reaches nobody by
    // construction, so the exclusion is the real sink's job, not a hole here.
    await expect(
      NOOP_CHAT_NUDGE_SINK.nudgeUsers(['a'], payload, 'billing'),
    ).resolves.toBe(0);
  });
});
