import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { CirclesController } from './circles.controller';
import { CirclesService } from './circles.service';
import { HangoutsPoller } from './hangouts.poller';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Circles, invites (email + accept-later), open-hours sharing, and hangouts.
 * Repositories + MAIL_SENDER come from the global DbModule / MailModule;
 * PlansModule supplies PlansService + the shared AvailabilityService;
 * NotificationsModule pushes circle invites to existing users.
 */
@Module({
  imports: [PlansModule, NotificationsModule],
  controllers: [CirclesController],
  providers: [CirclesService, HangoutsPoller],
  exports: [CirclesService],
})
export class CirclesModule {}
