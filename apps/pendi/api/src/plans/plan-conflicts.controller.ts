import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  SavePlanConflictDecisionRequest,
  type PlanConflictDecision,
} from '@pendi/types';
import { PlanConflictDecisionRepository } from '@pendi/data';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';

/**
 * The user's standing answers to clashes their day could not settle on its own.
 *
 * SEPARATE FROM `PlansController` on purpose: nothing here generates, mutates or
 * even reads a plan. A decision is a statement about a PAIR OF BLOCKS and it
 * moves no time — "hide it just today" is an ordinary `exclude` override on
 * `/plans/override`, and keeping that out of here is what stops this becoming a
 * second, parallel way to edit a day.
 *
 * Decisions are PERMANENT and not date-scoped: a standing 09:00 clash between a
 * work calendar and a family calendar would otherwise ask again every morning.
 */
@Controller('plans/conflicts')
@UseGuards(AuthGuard)
export class PlanConflictsController {
  constructor(private readonly decisions: PlanConflictDecisionRepository) {}

  /** Tiny — one row per answered clash — and the resolver needs the whole set
   *  to filter a day, so there is nothing to page. */
  @Get('decisions')
  async list(@CurrentUserId() userId: string): Promise<PlanConflictDecision[]> {
    return this.decisions.byUser(userId);
  }

  /** Idempotent — answering twice replaces, because `key` IS the identity
   *  (`PlanConflict.id`), not a surrogate. */
  @Post('decisions')
  async save(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<PlanConflictDecision> {
    const parsed = SavePlanConflictDecisionRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const decision: PlanConflictDecision = {
      key: parsed.data.key,
      resolution: parsed.data.resolution,
      // Server-assigned: a client clock decides nothing about when a record
      // came into being.
      createdAt: new Date().toISOString(),
    };
    await this.decisions.upsert(userId, decision);
    return decision;
  }

  /**
   * Deleting a key that was never answered is a no-op that still succeeds, and
   * the client treats a 404 as success for the same reason. The `key` arrives
   * percent-encoded — it contains `:`, and may contain the `|` separator — and
   * Express hands it back decoded.
   */
  @Delete('decisions/:key')
  async remove(
    @Param('key') key: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    if (!key.trim()) throw new BadRequestException('key is required');
    await this.decisions.remove(userId, key);
    return { ok: true };
  }
}
