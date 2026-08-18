import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  DeviceTokenRepository,
  IntegrationLinkRepository,
  NotificationRepository,
  ProfileRepository,
  UserRepository,
} from '@pendi/data';
import { CommandsPublisher } from '@pendi/events';
import { BETTER_AUTH } from '../auth/better-auth';
import {
  CHAT_NUDGE_SINK,
  NOOP_CHAT_NUDGE_SINK,
  type ChatNudgeSink,
} from './chat-nudge.port';
import { BusChatNudgeSink } from './chat-nudge.sink';
import { NotificationsModule } from './notifications.module';

/**
 * WHICH chat sink a deployment assembles, and that both are reachable.
 *
 * None of this is visible to `tsc`: whether `CHAT_NUDGE_SINK` resolves, and to
 * which of the two, is a fact about the assembled graph and the environment it
 * booted in. A token nothing can resolve is an API that dies at import, and a
 * broker-less deployment silently paying for three database reads per broadcast
 * is a regression no type ever catches.
 *
 * It is an `.esm.spec.ts` because `NotificationsModule` carries a controller
 * guarded by `AuthGuard`, which imports better-auth; the stub module below
 * stands in for the AuthModule/DbModule/EventsModule the real `AppModule`
 * provides globally, so the only thing under test is the binding.
 */
@Global()
@Module({
  providers: [
    { provide: BETTER_AUTH, useValue: {} },
    { provide: UserRepository, useValue: {} },
    { provide: DeviceTokenRepository, useValue: {} },
    { provide: NotificationRepository, useValue: {} },
    { provide: IntegrationLinkRepository, useValue: {} },
    { provide: ProfileRepository, useValue: {} },
    { provide: CommandsPublisher, useValue: {} },
  ],
  exports: [
    BETTER_AUTH,
    UserRepository,
    DeviceTokenRepository,
    NotificationRepository,
    IntegrationLinkRepository,
    ProfileRepository,
    CommandsPublisher,
  ],
})
class StubGlobalsModule {}

const assemble = (env: Record<string, string> = {}) =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => env],
      }),
      StubGlobalsModule,
      NotificationsModule,
    ],
  }).compile();

describe('CHAT_NUDGE_SINK wiring', () => {
  it('binds the no-op when no broker is configured', async () => {
    // The permanent answer for any deployment running no chat adapter. With no
    // broker every publish would no-op anyway, so binding the real sink would
    // buy nothing and cost a prefs read on every broadcast.
    const mod = await assemble();
    expect(mod.get<ChatNudgeSink>(CHAT_NUDGE_SINK)).toBe(NOOP_CHAT_NUDGE_SINK);
    await mod.close();
  });

  it('binds the no-op for a blank RABBITMQ_URL, not just a missing one', async () => {
    // Compose interpolates an unset variable to the empty string, so "the key
    // is present" was never the question worth asking.
    const mod = await assemble({ RABBITMQ_URL: '   ' });
    expect(mod.get<ChatNudgeSink>(CHAT_NUDGE_SINK)).toBe(NOOP_CHAT_NUDGE_SINK);
    await mod.close();
  });

  it('binds the real sink when a broker is configured', async () => {
    const mod = await assemble({ RABBITMQ_URL: 'amqp://localhost:5672' });
    expect(mod.get<ChatNudgeSink>(CHAT_NUDGE_SINK)).toBeInstanceOf(
      BusChatNudgeSink,
    );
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
