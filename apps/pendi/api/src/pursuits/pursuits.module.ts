import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { PursuitsController } from './pursuits.controller';
import { PursuitsService } from './pursuits.service';
import { GameClassifierService } from './game-classifier.service';

@Module({
  imports: [PlansModule],
  controllers: [PursuitsController],
  providers: [PursuitsService, GameClassifierService],
  exports: [PursuitsService, GameClassifierService],
})
export class PursuitsModule {}
