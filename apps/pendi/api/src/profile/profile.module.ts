import { Module } from '@nestjs/common';
import { ProfileController } from './profile.controller';

/** The commitment → time-slice cascade (issue #180) is NOT here: it lives in
 *  `ProfileRepository.save`, the one crossing point the HTTP route, the
 *  on-device path and the `remove_commitment` chat tool all share. */
@Module({
  controllers: [ProfileController],
})
export class ProfileModule {}
