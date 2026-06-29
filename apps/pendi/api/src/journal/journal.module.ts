import { Module } from '@nestjs/common';
import { JournalController } from './journal.controller';
import { JournalService } from './journal.service';

// JournalRepository is provided globally by DbModule (@Global), so the service
// injects it directly — no extra providers needed.
@Module({
  controllers: [JournalController],
  providers: [JournalService],
})
export class JournalModule {}
