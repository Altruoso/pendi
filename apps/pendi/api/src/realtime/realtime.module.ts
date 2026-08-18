import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventsPublisher } from '@pendi/events';
import { RealtimeConsumerController } from './realtime-consumer.controller';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';
import {
  pickUserCueSink,
  USER_CUE_SINK,
  type UserCueSink,
} from './user-cue.port';

/**
 * The aggregate live-updates hub. Global so any domain service (circles,
 * social, …) can inject RealtimeService and emit after a mutation, without
 * each module importing this one. RealtimeConsumerController receives
 * cross-process cues off the RabbitMQ bus (a no-op message handler when no
 * broker is connected).
 */
@Global()
@Module({
  controllers: [RealtimeController, RealtimeConsumerController],
  providers: [
    RealtimeService,
    {
      // The sink for a cue another PROCESS also has to hear (see
      // `user-cue.port.ts`). With a broker it publishes onto the bus, and the
      // consumer above hands it back to this process's sockets; without one it
      // is the local hub and there is no second process to miss it.
      provide: USER_CUE_SINK,
      inject: [ConfigService, EventsPublisher, RealtimeService],
      useFactory: (
        config: ConfigService,
        events: EventsPublisher,
        realtime: RealtimeService,
      ): UserCueSink =>
        pickUserCueSink(config.get<string>('RABBITMQ_URL'), events, realtime),
    },
  ],
  exports: [RealtimeService, USER_CUE_SINK],
})
export class RealtimeModule {}
