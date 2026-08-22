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
  SetCoverRequest,
  ReorderPursuitsRequest,
  UpdatePursuitRequest,
  type ClassifyGameResponse,
  type CoverOptionsResponse,
  type FinishPushResponse,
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
    return sortPursuits(await this.pursuits.list(userId));
  }

  /** Position in `ids` BECOMES `sortOrder`. */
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

  @Get(':id/covers')
  async coverOptions(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<CoverOptionsResponse> {
    return { options: await this.pursuits.coverOptions(userId, id) };
  }

  @Post(':id/cover')
  async setCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Pursuit> {
    const parsed = SetCoverRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.pursuits.setCover(userId, id, parsed.data);
  }

  /** UNLINKS only: the image stays in the user's library. */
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

  /** Deliberately NOT AiEntitled/RateLimit-guarded: the heuristic is the open
   *  floor every user keeps, and the service gates only the AI refinement, so an
   *  unentitled user gets an answer rather than a 402. */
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
