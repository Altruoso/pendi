import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { ProjectsModule } from '../projects/projects.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { ProgressController } from './progress.controller';
import { ProgressRecorderService } from './progress-recorder.service';

/**
 * `POST /ledger/progress` (issue #180), one layer ABOVE the three modules it
 * uses, so every edge points one way. Inside `LedgerModule` it would have to
 * import back the two modules that already import the ledger to mirror their
 * writes, and the graph would need `forwardRef`s for a cycle that need not
 * exist. Sharing `LedgerController`'s route prefix is deliberate: the split is
 * wiring, not an API seam.
 */
@Module({
  imports: [LedgerModule, ProjectsModule, PursuitsModule],
  controllers: [ProgressController],
  providers: [ProgressRecorderService],
})
export class ProgressModule {}
