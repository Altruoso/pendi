import { Module } from '@nestjs/common';
import { ConfigController } from './config.controller';

/** Public, read-only app config (ConfigRepository comes from the global DbModule).
 *  Named AppConfigModule to avoid colliding with @nestjs/config's ConfigModule. */
@Module({
  controllers: [ConfigController],
})
export class AppConfigModule {}
