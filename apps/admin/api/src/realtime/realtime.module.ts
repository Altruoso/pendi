import { Global, Module } from '@nestjs/common';
import { AdminRealtimeConsumerController } from './realtime-consumer.controller';
import { AdminRealtimeController } from './realtime.controller';
import { AdminRealtimeService } from './realtime.service';

/**
 * The dashboard's live-updates hub: an RMQ consumer that no-ops with no broker
 * connected, and the bearer-gated SSE last mile it feeds.
 */
@Global()
@Module({
  controllers: [AdminRealtimeController, AdminRealtimeConsumerController],
  providers: [AdminRealtimeService],
  exports: [AdminRealtimeService],
})
export class AdminRealtimeModule {}
