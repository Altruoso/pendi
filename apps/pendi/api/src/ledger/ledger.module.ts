import { Module } from '@nestjs/common';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';

/**
 * The one ledger behind both old log shapes (issue #180). Repositories come
 * from the global DbModule. Exported so the services that already own a log —
 * pursuits and projects — can mirror their writes through one place, and so the
 * surfaces that delete a subject can cascade it.
 */
@Module({
  controllers: [LedgerController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
