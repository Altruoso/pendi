import { Module } from '@nestjs/common';
import { ClipsController } from './clips.controller';
import { ClipsService } from './clips.service';
import { KlipyProvider } from './providers/klipy.provider';

/**
 * Klipy-backed GIF/sticker/clip/meme picker. Exports ClipsService so the
 * messages module can fire Klipy share-tracking + validate media URLs when a
 * picked clip is sent. Add a second provider (Giphy/Tenor) here behind the same
 * ClipFeedResponse contract if ever needed — mirrors the media module.
 */
@Module({
  controllers: [ClipsController],
  providers: [ClipsService, KlipyProvider],
  exports: [ClipsService],
})
export class ClipsModule {}
