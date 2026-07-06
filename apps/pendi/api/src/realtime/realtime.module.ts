import { Global, Module } from '@nestjs/common';
import { RealtimeConsumerController } from './realtime-consumer.controller';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';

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
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
