import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { CirclesController } from './circles.controller';
import { CirclesService } from './circles.service';
import { HangoutsPoller } from './hangouts.poller';

/**
 * Circles, invites (email + accept-later), open-hours sharing, and hangouts.
 * Repositories + MAIL_SENDER come from the global DbModule / MailModule;
 * PlansModule supplies PlansService + the shared AvailabilityService.
 */
@Module({
  imports: [PlansModule],
  controllers: [CirclesController],
  providers: [CirclesService, HangoutsPoller],
  exports: [CirclesService],
})
export class CirclesModule {}
