import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { LedgerModule } from '../ledger/ledger.module';
import { TimeSlicesModule } from '../time-slices/time-slices.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/**
 * LedgerModule and TimeSlicesModule are the two things that hang off a project
 * from OUTSIDE it — the mirrored progress ledger, and slices pointed at it — so
 * deleting a project can take them with it (#180).
 */
@Module({
  imports: [NotificationsModule, LedgerModule, TimeSlicesModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
