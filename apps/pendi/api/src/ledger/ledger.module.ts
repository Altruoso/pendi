import { Module } from '@nestjs/common';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';

/**
 * The one ledger behind both old log shapes (#180). This module imports
 * NOTHING, which is what lets `PursuitsModule` and `ProjectsModule` depend on
 * it for their mirrors and deletion cascades without a cycle. The write door
 * lives one layer up in `ProgressModule`.
 */
@Module({
  controllers: [LedgerController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
