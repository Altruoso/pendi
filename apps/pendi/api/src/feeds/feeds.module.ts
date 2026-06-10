import { Module } from '@nestjs/common';
import { FeedsController } from './feeds.controller';
import { FeedsService } from './feeds.service';
import { FeedsPoller } from './feeds.poller';

@Module({
  controllers: [FeedsController],
  providers: [FeedsService, FeedsPoller],
  exports: [FeedsService],
})
export class FeedsModule {}
