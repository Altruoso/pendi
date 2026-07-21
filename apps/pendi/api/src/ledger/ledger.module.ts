import { Module } from '@nestjs/common';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';

/**
 * The one ledger behind both old log shapes (issue #180). Repositories come
 * from the global DbModule, and this module imports nothing — which is what
 * lets `PursuitsModule` and `ProjectsModule` depend on it for their mirrors and
 * their deletion cascades without a cycle.
 *
 * The WRITE door (`POST /ledger/progress`) is not here: recording against a
 * pursuit or a step has to go through the service that owns that subject's log,
 * or the number moves nothing the person can see. That lives one layer up, in
 * `ProgressModule`.
 */
@Module({
  controllers: [LedgerController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
