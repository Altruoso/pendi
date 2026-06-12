import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/** Device-health snapshot sync (repo provided by the global DbModule). */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
