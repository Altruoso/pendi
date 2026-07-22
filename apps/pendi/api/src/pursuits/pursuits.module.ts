import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module';
import { MediaModule } from '../media/media.module';
import { PlansModule } from '../plans/plans.module';
import { LedgerModule } from '../ledger/ledger.module';
import { TimeSlicesModule } from '../time-slices/time-slices.module';
import { PursuitsController } from './pursuits.controller';
import { PursuitsService } from './pursuits.service';
import { GameClassifierService } from './game-classifier.service';

@Module({
  imports: [
    LibraryModule,
    MediaModule,
    PlansModule,
    // A pursuit is a ledger SUBJECT and a legal slice CONTAINER, so its
    // deletion cascades into both (issue #180).
    LedgerModule,
    TimeSlicesModule,
  ],
  controllers: [PursuitsController],
  providers: [PursuitsService, GameClassifierService],
  exports: [PursuitsService, GameClassifierService],
})
export class PursuitsModule {}
