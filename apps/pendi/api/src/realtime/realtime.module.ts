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

/** The live-updates hub. Global so any domain service can emit after a mutation
 *  without importing this module. */
@Global()
@Module({
  controllers: [RealtimeController, RealtimeConsumerController],
  providers: [
    RealtimeService,
    {
      // For a cue another PROCESS also has to hear. With a broker it publishes
      // onto the bus and the consumer above hands it back to this process's
      // sockets; without one there is no second process to miss it.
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
