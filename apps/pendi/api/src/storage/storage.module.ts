import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { CoverArtService } from './cover-art.service';

/**
 * Object storage (S3 / MinIO / SeaweedFS) for all user-uploaded media.
 * Global so any feature module (profile avatars, stories) can inject
 * {@link StorageService} without re-importing. {@link CoverArtService} rides
 * along — the shared cover-art lifecycle both pursuits and tracked media use.
 */
@Global()
@Module({
  providers: [StorageService, CoverArtService],
  exports: [StorageService, CoverArtService],
})
export class StorageModule {}
