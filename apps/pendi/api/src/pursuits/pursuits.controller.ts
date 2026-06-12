import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ClassifyGameRequest,
  CreatePursuitRequest,
  FinishPushRequest,
  LogPursuitProgressRequest,
  PromotePursuitRequest,
  UpdatePursuitRequest,
  type ClassifyGameResponse,
  type FinishPushResponse,
  type Pursuit,
  type PursuitSuggestionsResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { PursuitsService } from './pursuits.service';
import { GameClassifierService } from './game-classifier.service';

@Controller('pursuits')
@UseGuards(AuthGuard)
export class PursuitsController {
  constructor(
    private readonly pursuits: PursuitsService,
    private readonly classifier: GameClassifierService,
  ) {}

  @Get()
  async list(@CurrentUserId() userId: string): Promise<Pursuit[]> {
    const list = await this.pursuits.list(userId);
    // Active first, closest target date first; finished sink, newest first.
    return list.sort((a, b) => {
      if (a.status !== b.status) {
        const rank = (s: Pursuit['status']) =>
          s === 'active' ? 0 : s === 'shelved' ? 1 : 2;
        return rank(a.status) - rank(b.status);
      }
      if (a.status === 'done') {
        return (b.completedAt ?? '').localeCompare(a.completedAt ?? '');
      }
      return (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999');
    });
  }

  @Post()
  async create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = CreatePursuitRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.create(userId, parsed.data);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = UpdatePursuitRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.update(userId, id, parsed.data);
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.pursuits.remove(userId, id);
    return { ok: true };
  }

  /** Record progress — the explicit act (a delta or an absolute current). */
  @Post(':id/log')
  async log(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = LogPursuitProgressRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.logProgress(userId, id, parsed.data);
  }

  @Post('from-media')
  async fromMedia(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = PromotePursuitRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.promoteFromMedia(userId, parsed.data);
  }

  @Post('suggest')
  async suggest(
    @CurrentUserId() userId: string,
  ): Promise<PursuitSuggestionsResponse> {
    return this.pursuits.suggestions(userId, this.classifier.aiAvailable);
  }

  @Post(':id/finish-push')
  async finishPush(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<FinishPushResponse> {
    const parsed = FinishPushRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.planFinishPush(userId, id, parsed.data, 'user');
  }

  @Delete(':id/finish-push')
  async cancelPush(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.pursuits.cancelFinishPush(userId, id);
    return { ok: true };
  }

  /** Open-ended setup (amenity) or finishable story (pursuit)? */
  @Post('classify')
  async classify(@Body() body: unknown): Promise<ClassifyGameResponse> {
    const parsed = ClassifyGameRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.classifier.classify(parsed.data.title);
  }
}
