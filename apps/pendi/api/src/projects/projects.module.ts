import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/**
 * Projects (multi-step tracking) + the hosted group layer. Repositories come
 * from the global DbModule and RealtimeService from the global RealtimeModule;
 * NotificationsModule pushes step assignments to the assignee (circles style).
 */
@Module({
  imports: [NotificationsModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
