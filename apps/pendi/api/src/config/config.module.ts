import { Module } from '@nestjs/common';
import { ConfigController } from './config.controller';

/** Public, read-only app config. Named `AppConfigModule` so it does not collide
 *  with `@nestjs/config`'s own `ConfigModule`. */
@Module({
  controllers: [ConfigController],
})
export class AppConfigModule {}
