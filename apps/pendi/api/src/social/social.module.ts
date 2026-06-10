import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { SocialController } from './social.controller';
import { SocialService } from './social.service';

@Module({
  imports: [PlansModule],
  controllers: [SocialController],
  providers: [SocialService],
  exports: [SocialService],
})
export class SocialModule {}
