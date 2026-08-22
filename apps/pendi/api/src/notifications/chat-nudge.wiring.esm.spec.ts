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
 * WHICH chat sink a deployment assembles, which is a fact about the graph and
 * the environment it booted in and so invisible to `tsc`. An unresolvable token
 * is an API that dies at import; a broker-less deployment paying three database
 * reads per broadcast is a regression no type catches.
 *
 * `.esm.spec.ts` because `NotificationsModule` carries an `AuthGuard`-decorated
 * controller, and the stub module stands in for the globals `AppModule` supplies
 * so the binding is the only thing under test.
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
    // With no broker every publish no-ops anyway, so the real sink would buy
    // nothing and cost a prefs read per broadcast.
    const mod = await assemble();
    expect(mod.get<ChatNudgeSink>(CHAT_NUDGE_SINK)).toBe(NOOP_CHAT_NUDGE_SINK);
    await mod.close();
  });

  it('binds the no-op for a blank RABBITMQ_URL, not just a missing one', async () => {
    // Compose interpolates an unset variable to the empty string, so "is the
    // key present" is never the question worth asking.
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
  // The permanent answer wherever no chat adapter runs, so "reached nobody" has
  // to be a plain result and never a thrown one.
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
    // Including the category the real sink refuses: reaching nobody by
    // construction is not a hole, so the exclusion stays that sink's job.
    await expect(
      NOOP_CHAT_NUDGE_SINK.nudgeUsers(['a'], payload, 'billing'),
    ).resolves.toBe(0);
  });
});
