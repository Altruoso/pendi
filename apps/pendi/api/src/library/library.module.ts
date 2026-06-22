import { Module } from '@nestjs/common';
import { ClipsModule } from '../clips/clips.module';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';

/**
 * Personal + global media library (custom emoji / stickers / saved gifs). The
 * LibraryRepository and the global StorageService are provided by their @Global
 * modules; ClipsModule is imported for the Klipy url allowlist used when saving
 * a picked gif. Exports LibraryService for potential reuse (account-deletion
 * cleanup, etc.).
 */
@Module({
  imports: [ClipsModule],
  controllers: [LibraryController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
