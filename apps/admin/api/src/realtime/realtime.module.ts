import { Global, Module } from '@nestjs/common';
import { AdminRealtimeConsumerController } from './realtime-consumer.controller';
import { AdminRealtimeController } from './realtime.controller';
import { AdminRealtimeService } from './realtime.service';

/**
 * The admin dashboard's live-updates hub. Global so any admin service could
 * inject AdminRealtimeService directly if it ever needs to push without going
 * through the bus. AdminRealtimeConsumerController is the RMQ consumer (a no-op
 * message handler when no broker is connected); AdminRealtimeController is the
 * bearer-gated SSE last-mile the dashboard subscribes to.
 */
@Global()
@Module({
  controllers: [AdminRealtimeController, AdminRealtimeConsumerController],
  providers: [AdminRealtimeService],
  exports: [AdminRealtimeService],
})
export class AdminRealtimeModule {}
