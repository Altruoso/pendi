import { Module } from '@nestjs/common';
import { ClipsController } from './clips.controller';
import { ClipsService } from './clips.service';
import { KlipyProvider } from './providers/klipy.provider';

/**
 * The gif and meme picker. Exported so the messages module can validate a picked
 * clip's media url on send; a second provider belongs here, behind the same
 * `ClipFeedResponse` contract.
 */
@Module({
  controllers: [ClipsController],
  providers: [ClipsService, KlipyProvider],
  exports: [ClipsService],
})
export class ClipsModule {}
