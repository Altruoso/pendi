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

@Controller('llm')
export class LlmController {
  constructor(private readonly llm: LlmService) {}

  @Get('overview')
  overview(@Query('days') days?: string): Promise<LlmOverview> {
    const d = Number(days);
    return this.llm.overview(
      Number.isFinite(d) && d > 0 ? Math.min(Math.trunc(d), 90) : 14,
    );
  }

  /**
   * REPLACES the overrides: a feature omitted from `features` reverts to the
   * default rather than keeping its old override. A null or absent
   * `defaultRoute` restores the env defaults.
   */
  @Put('routes')
  async setRoutes(
    @Body() body: { features?: unknown; defaultRoute?: unknown },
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

    const parseRoute = (
      value: unknown,
      label: string,
      allowed: string[],
    ): LlmRouteOverride => {
      const v = value as { provider?: unknown; model?: unknown };
      const provider = typeof v?.provider === 'string' ? v.provider : '';
      const model = typeof v?.model === 'string' ? v.model.trim() : '';
      if (!allowed.includes(provider)) {
        throw new BadRequestException(
          `Provider "${provider}" can't serve ${label}.`,
        );
      }
      if (!model) {
        throw new BadRequestException(`A model is required for ${label}.`);
      }
      return { provider, model };
    };

    const features: Record<string, LlmRouteOverride> = {};
    for (const [feature, value] of Object.entries(
      raw as Record<string, unknown>,
    )) {
      if (!featureSet.has(feature)) {
        throw new BadRequestException(`Unknown feature: ${feature}`);
      }
      // Eligible for THIS feature, not merely a known provider.
      features[feature] = parseRoute(
        value,
        `"${feature}"`,
        featureProviders[feature] ?? providers,
      );
    }

    // Any known provider: the hub applies it only where that provider is
    // eligible.
    const defaultRoute =
      body?.defaultRoute == null
        ? null
        : parseRoute(body.defaultRoute, 'the default route', providers);

    return this.llm.setRoutes(features, admin, defaultRoute);
  }
}
