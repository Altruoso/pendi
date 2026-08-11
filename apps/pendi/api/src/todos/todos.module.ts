import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansModule } from '../plans/plans.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { TodosController } from './todos.controller';
import { FocusController } from './focus.controller';
import { FocusService } from './focus.service';
import { RemindersService } from './reminders.service';
import { ExamsService } from './exams.service';

// The live timer lives here rather than in a module of its own: stopping it is
// what writes the `focus_session` rows this module already owns, so the run in
// progress and the runs it leaves behind stay one story. FocusService is
// exported for the chat tools, which start and stop the same timer.
@Module({
  imports: [MailModule, NotificationsModule, PlansModule, PursuitsModule],
  controllers: [TodosController, FocusController],
  providers: [RemindersService, ExamsService, FocusService],
  exports: [ExamsService, FocusService],
})
export class TodosModule {}
