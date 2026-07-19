import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { z } from 'zod';
import {
  AssessPlanRequest,
  GenerateMotivationRequest,
  OnboardingProfile,
  SuggestExamRequest,
  SuggestKind,
  type AssessPlanResponse,
  type EnrichAmenityResponse,
  type ExamSuggestion,
  type GenerateMotivationResponse,
  type SuggestResponse,
  SuggestProjectPlanRequest,
  SuggestProjectPlanResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { BETTER_AUTH, type AuthInstance } from '../auth/better-auth';
import { AiEntitledGuard } from '../billing/guards/ai-entitled.guard';
import { AiRateLimitGuard } from '../billing/guards/rate-limit.guard';
import { ProfileRepository } from '../profile/profile.repository';
import { PlansService } from '../plans/plans.service';
import { SuggestService } from './suggest.service';

// `profile` lets the client pass the in-progress onboarding form (before any
// profile row is saved) so "More ideas" works mid-onboarding; the saved profile
// is the fallback. Prefer the passed one — it's the freshest client state.
const SuggestRequest = z.object({
  kind: SuggestKind,
  profile: OnboardingProfile.optional(),
});
const EnrichRequest = z.object({ label: z.string().min(1).max(120) });

@Controller()
@UseGuards(AuthGuard)
export class SuggestController {
  constructor(
    private readonly suggest: SuggestService,
    private readonly profiles: ProfileRepository,
    private readonly plans: PlansService,
  ) {}

  /** Post-edit judge: should we offer an AI re-tune for this day? Cheap. */
  @Post('plans/assess')
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async assess(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<AssessPlanResponse> {
    const parsed = AssessPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const plan = await this.plans.generateForDate(userId, parsed.data.date);
    return this.suggest.assessPlan(plan, parsed.data.change);
  }

  /** AI "more ideas" for goals / amenities / feeds, personalized to the profile. */
  @Post('suggest')
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async suggestMore(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<SuggestResponse> {
    const parsed = SuggestRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    // Onboarding sends its in-progress form; an established user relies on the
    // saved profile. Either is enough — only 404 when we have neither.
    const profile = parsed.data.profile ?? (await this.profiles.get(userId));
    if (!profile) throw new NotFoundException('No profile yet');
    return this.suggest.suggest(parsed.data.kind, profile, userId);
  }

  /** Prefill the exam-prep form from an exam name (the "✨ Autofill" button).
   *  Optional accelerator — the manual form & presets work without a key. */
  @Post('exams/suggest')
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async suggestExam(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ExamSuggestion> {
    const parsed = SuggestExamRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    return this.suggest.suggestExam(parsed.data.label, profile);
  }

  /** Tag a free-text amenity with capabilities (heuristics + AI when keyed). */
  @Post('projects/suggest-plan')
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async suggestProjectPlan(
    @Body() body: unknown,
  ): Promise<SuggestProjectPlanResponse> {
    const parsed = SuggestProjectPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.suggest.suggestProjectPlan(parsed.data);
  }

  /** One warm line for the Motivator widget, sized to the tile (`maxWords`). An
   *  accelerator only — no key → `text: null` and the widget uses its warm lines. */
  @Post('motivation')
  @UseGuards(AiEntitledGuard, AiRateLimitGuard)
  async motivation(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<GenerateMotivationResponse> {
    const parsed = GenerateMotivationRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.suggest.motivate(parsed.data, userId);
  }
}

/**
 * Amenity enrichment with OPTIONAL auth — build-first onboarding means a GUEST
 * types "PS5" into the amenities act before any account exists, and the keyword
 * heuristic floor (category + capability tags) is every user's right (AI.md).
 * A signed-in session may additionally get the metered AI polish; anonymous
 * traffic is pinned to the heuristic so the model hub never runs unmetered.
 */
@Controller()
export class AmenityEnrichController {
  constructor(
    private readonly suggest: SuggestService,
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
  ) {}

  @Post('amenities/enrich')
  async enrich(
    @Req() req: Request,
    @Body() body: unknown,
  ): Promise<EnrichAmenityResponse> {
    const parsed = EnrichRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const userId = await this.auth.api
      .getSession({ headers: fromNodeHeaders(req.headers) })
      .then((s) => s?.user?.id)
      .catch(() => undefined);
    return this.suggest.enrichAmenity(parsed.data.label, userId, {
      allowAi: !!userId,
    });
  }
}
