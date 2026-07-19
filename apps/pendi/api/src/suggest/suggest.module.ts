import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import {
  AmenityEnrichController,
  SuggestController,
} from './suggest.controller';
import { SuggestService } from './suggest.service';

@Module({
  imports: [PlansModule],
  controllers: [SuggestController, AmenityEnrichController],
  providers: [SuggestService],
  exports: [SuggestService],
})
export class SuggestModule {}
