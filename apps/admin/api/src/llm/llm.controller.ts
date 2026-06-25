import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Put,
  Query,
} from '@nestjs/common';
import type { LlmRouteOverride } from '@pendi/data';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { LlmService, type LlmOverview } from './llm.service';

/** Model-hub controls + metrics. Mounted at /admin/api/llm. */
@Controller('llm')
export class LlmController {
  constructor(private readonly llm: LlmService) {}

  /** Capabilities + current overrides + metrics, for the dashboard page. */
  @Get('overview')
  overview(@Query('days') days?: string): Promise<LlmOverview> {
    const d = Number(days);
    return this.llm.overview(
      Number.isFinite(d) && d > 0 ? Math.min(Math.trunc(d), 90) : 14,
    );
  }

  /**
   * Replace the per-feature routing overrides. Body:
   * `{ features: { <feature>: { provider, model } } }`. Only features present
   * become overrides; omit a feature to revert it to the env default.
   * Validated against the hub's published feature + provider lists.
   */
  @Put('routes')
  async setRoutes(
    @Body() body: { features?: unknown },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<unknown> {
    const raw = body?.features;
    if (raw === null || typeof raw !== 'object') {
      throw new BadRequestException('`features` must be an object.');
    }

    const {
      features: validFeatures,
      providers,
      featureProviders,
    } = await this.llm.capabilities();
    const featureSet = new Set(validFeatures);

    const features: Record<string, LlmRouteOverride> = {};
    for (const [feature, value] of Object.entries(
      raw as Record<string, unknown>,
    )) {
      if (!featureSet.has(feature)) {
        throw new BadRequestException(`Unknown feature: ${feature}`);
      }
      const v = value as { provider?: unknown; model?: unknown };
      const provider = typeof v?.provider === 'string' ? v.provider : '';
      const model = typeof v?.model === 'string' ? v.model.trim() : '';
      // A provider must be eligible for THIS feature (e.g. chat is
      // Anthropic-only), not merely a known provider.
      const allowed = featureProviders[feature] ?? providers;
      if (!allowed.includes(provider)) {
        throw new BadRequestException(
          `Provider "${provider}" can't serve "${feature}".`,
        );
      }
      if (!model) {
        throw new BadRequestException(`A model is required for "${feature}".`);
      }
      features[feature] = { provider, model };
    }

    return this.llm.setRoutes(features, admin);
  }
}
