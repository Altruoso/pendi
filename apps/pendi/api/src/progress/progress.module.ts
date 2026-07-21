import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { ProjectsModule } from '../projects/projects.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { ProgressController } from './progress.controller';
import { ProgressRecorderService } from './progress-recorder.service';

/**
 * `POST /ledger/progress` — the recording door (issue #180).
 *
 * Deliberately its OWN module, one layer above the three it uses. Projects and
 * pursuits import `LedgerModule` to mirror their writes; if the recorder lived
 * inside `LedgerModule` it would have to import them back, and the graph would
 * need a pair of `forwardRef`s to describe a cycle that does not have to exist.
 * Here every edge points one way: progress → {ledger, projects, pursuits}.
 *
 * It shares the `/ledger` route prefix with `LedgerController` on purpose — the
 * split is a wiring detail, not an API seam.
 */
@Module({
  imports: [LedgerModule, ProjectsModule, PursuitsModule],
  controllers: [ProgressController],
  providers: [ProgressRecorderService],
})
export class ProgressModule {}
