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
  FinalizeUploadRequest,
  FinishPushRequest,
  LogPursuitProgressRequest,
  PresignUploadRequest,
  PromotePursuitRequest,
  ReorderPursuitsRequest,
  UpdatePursuitRequest,
  type ClassifyGameResponse,
  type FinishPushResponse,
  type PresignedUpload,
  type Pursuit,
  type PursuitSuggestionsResponse,
} from '@pendi/types';
import { sortPursuits } from '@pendi/engine';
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
    // Canonical shelf order — the user's drag order wins (@pendi/engine).
    return sortPursuits(await this.pursuits.list(userId));
  }

  /** Drag-to-reorder: positions in `ids` become each pursuit's sortOrder. */
  @Post('reorder')
  async reorder(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit[]> {
    const parsed = ReorderPursuitsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return sortPursuits(await this.pursuits.reorder(userId, parsed.data.ids));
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

  // ── Custom cover art: presign → direct PUT → finalize; DELETE reverts to
  //    any provider art. Mirrors the circle-photo lifecycle. ───────────────

  @Post(':id/cover/presign')
  async presignCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<PresignedUpload> {
    const parsed = PresignUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.presignCover(userId, id, parsed.data);
  }

  @Post(':id/cover/finalize')
  async finalizeCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = FinalizeUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.finalizeCover(userId, id, parsed.data.key);
  }

  @Delete(':id/cover')
  async removeCover(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    return this.pursuits.removeCover(userId, id);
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

  /** Open-ended setup (amenity) or finishable story (pursuit)?
   *  NOT AiEntitled/RateLimit-guarded: classifyGameHeuristic is the open floor
   *  every user keeps (AI.md); the service gates the AI refinement on entitlement
   *  + budget internally, so an unentitled user gets the heuristic, not a 402. */
  @Post('classify')
  async classify(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ClassifyGameResponse> {
    const parsed = ClassifyGameRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.classifier.classify(parsed.data.title, userId);
  }
}
