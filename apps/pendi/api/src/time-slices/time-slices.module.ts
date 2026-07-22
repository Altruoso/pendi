import { Module } from '@nestjs/common';
import { TimeSlicesController } from './time-slices.controller';
import { TimeSlicesService } from './time-slices.service';

/**
 * Time slices — the L2 layer of the timeline (issue #180). Every repository it
 * touches comes from the global DbModule. Exported so the surfaces that own a
 * slice's CONTAINER or TARGET (pursuits, projects, the profile's commitments)
 * can cascade their own deletions through one place.
 */
@Module({
  controllers: [TimeSlicesController],
  providers: [TimeSlicesService],
  exports: [TimeSlicesService],
})
export class TimeSlicesModule {}
