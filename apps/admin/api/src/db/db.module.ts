import { Global, Module, type Provider } from '@nestjs/common';
import { ConfigRepository } from '@pendi/data';
import { DbService } from './db.service';

// The admin app mostly queries the DB directly, but app-config writes reuse the
// shared @pendi/data ConfigRepository so the main API reads the exact same shape.
// DbService implements the package's DbHandle (it has getDb()).
const configProvider: Provider = {
  provide: ConfigRepository,
  useFactory: (db: DbService) => new ConfigRepository(db),
  inject: [DbService],
};

@Global()
@Module({
  providers: [DbService, configProvider],
  exports: [DbService, ConfigRepository],
})
export class DbModule {}
