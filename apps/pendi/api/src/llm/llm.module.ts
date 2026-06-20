import { Global, Module } from '@nestjs/common';
import { AnthropicProvider } from './anthropic.provider';
import { SarvamProvider } from './sarvam.provider';
import { ModelHubService } from './model-hub.service';

/**
 * The model hub: provider adapters (Anthropic, Sarvam) behind one seam, with
 * per-feature routing in ModelHubService. Global so any feature service can
 * inject ModelHubService without wiring imports (mirrors CacheModule).
 */
@Global()
@Module({
  providers: [AnthropicProvider, SarvamProvider, ModelHubService],
  exports: [ModelHubService],
})
export class LlmModule {}
