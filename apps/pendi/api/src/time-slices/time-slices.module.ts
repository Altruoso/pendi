import { Module } from '@nestjs/common';
import { TimeSlicesController } from './time-slices.controller';
import { TimeSlicesService } from './time-slices.service';

/**
 * Time slices — the timeline's L2 layer (issue #180). Exported so every surface
 * owning a slice's CONTAINER or TARGET cascades its deletions through one place.
 */
@Module({
  controllers: [TimeSlicesController],
  providers: [TimeSlicesService],
  exports: [TimeSlicesService],
})
export class TimeSlicesModule {}
