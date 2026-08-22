import { Global, Module } from '@nestjs/common';
import { AnthropicProvider } from './anthropic.provider';
import { SarvamProvider } from './sarvam.provider';
import { OpenRouterProvider } from './openrouter.provider';
import { ModelHubService } from './model-hub.service';

/** Provider adapters behind one seam, with per-feature routing in
 *  `ModelHubService`. @Global so a feature can inject it without wiring. */
@Global()
@Module({
  providers: [
    AnthropicProvider,
    SarvamProvider,
    OpenRouterProvider,
    ModelHubService,
  ],
  exports: [ModelHubService],
})
export class LlmModule {}
