import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/**
 * Object storage (S3 / MinIO / SeaweedFS) for all user-uploaded media.
 * Global so any feature module (profile avatars, stories) can inject
 * {@link StorageService} without re-importing.
 */
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
