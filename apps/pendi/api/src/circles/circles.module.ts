import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { CirclesController } from './circles.controller';
import { CirclesService } from './circles.service';
import { HangoutsPoller } from './hangouts.poller';
import { NotificationsModule } from '../notifications/notifications.module';

/** Circles, invites, open-hours sharing and hangouts. */
@Module({
  imports: [PlansModule, NotificationsModule],
  controllers: [CirclesController],
  providers: [CirclesService, HangoutsPoller],
  exports: [CirclesService],
})
export class CirclesModule {}
