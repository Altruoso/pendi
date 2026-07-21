import { Module } from '@nestjs/common';
import { TimeSlicesModule } from '../time-slices/time-slices.module';
import { ProfileController } from './profile.controller';

/** TimeSlicesModule rides along so a commitment leaving the profile takes the
 *  slices carved out of it with it (issue #180) — the container's disappearance
 *  is the only signal those rows will ever get. */
@Module({
  imports: [TimeSlicesModule],
  controllers: [ProfileController],
})
export class ProfileModule {}
