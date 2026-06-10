import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';

@Module({
  controllers: [MediaController],
  providers: [MediaService, IgdbProvider, HltbProvider],
  exports: [MediaService],
})
export class MediaModule {}
