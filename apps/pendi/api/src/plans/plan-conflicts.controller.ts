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
 * even reads a plan. A decision is a statement about a PAIR OF BLOCKS — "those
 * two really are the same meeting", "I know they overlap and it's fine" — and
 * `accepted` and `distinct` change no day; `merged` folds a pair the user says is one meeting, which alters no time. Pendi never
 * moves what it does not own; a clash between two imported events is reported so
 * the person can answer it, and the answer only stops the question being asked
 * again. "Hide it just today" is an ordinary `exclude` override and lives on
 * `/plans/override`; keeping it out of here is what stops this from becoming a
 * second, parallel way to edit a day.
 *
 * Decisions are PERMANENT and not date-scoped, which is the whole point: a
 * standing 09:00 clash between a work calendar and a family calendar would
 * otherwise ask again every single morning.
 */
@Controller('plans/conflicts')
@UseGuards(AuthGuard)
export class PlanConflictsController {
  constructor(private readonly decisions: PlanConflictDecisionRepository) {}

  /** Every clash this user has already answered. Tiny (one row per answered
   *  clash) and the resolver needs the whole set to filter a day, so there is
   *  nothing to page. */
  @Get('decisions')
  async list(@CurrentUserId() userId: string): Promise<PlanConflictDecision[]> {
    return this.decisions.byUser(userId);
  }

  /**
   * Record a decision about one clash. Idempotent — answering twice replaces,
   * because `key` IS the identity (`PlanConflict.id`), not a surrogate.
   *
   * Validated against `SavePlanConflictDecisionRequest` and nothing else. That
   * DTO is the shared contract between this route's manual resolution sheet and
   * any future LLM tool for the same job: "AI is a feature, never a gate"
   * (CLAUDE.md) only holds if both doors send exactly the same shape, and they
   * can only drift if one of them invents a second one.
   */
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
      // Server-assigned, like every other createdAt in the API: a client clock
      // decides nothing about when a record came into being.
      createdAt: new Date().toISOString(),
    };
    await this.decisions.upsert(userId, decision);
    return decision;
  }

  /**
   * Undo a decision — the clash starts being surfaced again.
   *
   * Deleting a key that was never answered is a no-op that still succeeds: the
   * caller's intent ("stop suppressing this") is satisfied either way, and the
   * client treats a 404 as success for exactly that reason. The `key` arrives
   * percent-encoded (it contains `:` and may contain the `|` separator), and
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
