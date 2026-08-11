import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { UserRepository } from '@pendi/data';
import { EventsModule, EventsPublisher } from '@pendi/events';
import { BETTER_AUTH } from '../auth/better-auth';
import { RealtimeModule } from './realtime.module';
import { RealtimeService } from './realtime.service';
import { USER_CUE_SINK } from './user-cue.port';

/**
 * That the sink is actually WIRED, and to the right thing.
 *
 * `pickUserCueSink` is unit-tested next door, but a correct function bound to a
 * provider that cannot resolve is an API that dies at import — `RealtimeModule`
 * declares no import of its own and reaches `ConfigService` and
 * `EventsPublisher` through their global modules, which is a fact about the
 * assembled graph and not about any file `tsc` reads. Nothing else in this suite
 * compiles a module, so without this the first thing to notice would be a boot.
 *
 * It is an `.esm.spec.ts` because `RealtimeModule` carries the SSE controller,
 * whose guard imports better-auth; the stub module below stands in for the
 * AuthModule/DbModule that the real `AppModule` provides globally, so the only
 * thing under test is the binding.
 */
@Global()
@Module({
  providers: [
    { provide: BETTER_AUTH, useValue: {} },
    { provide: UserRepository, useValue: {} },
  ],
  exports: [BETTER_AUTH, UserRepository],
})
class StubAuthModule {}

const build = async () =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      // `url: null` — the publisher no-ops rather than dialling a broker. Which
      // object the token resolves to is the question; whether it can reach
      // RabbitMQ is not.
      EventsModule.forRoot({ url: null }),
      StubAuthModule,
      RealtimeModule,
    ],
  }).compile();

describe('USER_CUE_SINK wiring', () => {
  const before = process.env.RABBITMQ_URL;
  afterEach(() => {
    if (before === undefined) delete process.env.RABBITMQ_URL;
    else process.env.RABBITMQ_URL = before;
  });

  it('binds to the bus when a broker is configured', async () => {
    process.env.RABBITMQ_URL = 'amqp://pendi:pw@rabbitmq:5672';
    const mod = await build();
    // The bus, so a cue also reaches the chat adapter's own process.
    expect(mod.get(USER_CUE_SINK)).toBeInstanceOf(EventsPublisher);
    await mod.close();
  });

  it('binds to the local hub when one is not', async () => {
    delete process.env.RABBITMQ_URL;
    const mod = await build();
    expect(mod.get(USER_CUE_SINK)).toBeInstanceOf(RealtimeService);
    await mod.close();
  });
});
