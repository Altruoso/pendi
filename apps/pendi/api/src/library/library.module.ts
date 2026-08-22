import { Module } from '@nestjs/common';
import { ClipsModule } from '../clips/clips.module';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';

/**
 * Personal and global media library. ClipsModule is imported for the url
 * allowlist a picked gif is saved through.
 */
@Module({
  imports: [ClipsModule],
  controllers: [LibraryController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
