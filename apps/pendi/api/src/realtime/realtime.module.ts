import { Global, Module } from '@nestjs/common';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';

/**
 * The aggregate live-updates hub. Global so any domain service (circles,
 * social, …) can inject RealtimeService and emit after a mutation, without
 * each module importing this one.
 */
@Global()
@Module({
  controllers: [RealtimeController],
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
