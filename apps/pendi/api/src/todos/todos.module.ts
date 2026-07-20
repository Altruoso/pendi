import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansModule } from '../plans/plans.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { TodosController } from './todos.controller';
import { RemindersService } from './reminders.service';
import { ExamsService } from './exams.service';

@Module({
  imports: [MailModule, NotificationsModule, PlansModule, PursuitsModule],
  controllers: [TodosController],
  providers: [RemindersService, ExamsService],
  exports: [ExamsService],
})
export class TodosModule {}
