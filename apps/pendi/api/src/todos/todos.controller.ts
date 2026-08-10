import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  UpdateExamPlanRequest,
  CreateReminderRequest,
  CreateTodoRequest,
  RecordFocusRequest,
  UpdateTodoRequest,
  type ExamPlan,
  type FocusSession,
  type Reminder,
  type Todo,
} from '@pendi/types';
import { randomUUID } from 'node:crypto';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import {
  ExamPlanRepository,
  FocusSessionRepository,
  ReminderRepository,
  TodoRepository,
  type TodoPatch,
} from './todos.repository';
import { ExamsService } from './exams.service';

const today = () => new Date().toISOString().slice(0, 10);

@Controller()
@UseGuards(AuthGuard)
export class TodosController {
  constructor(
    private readonly todosRepo: TodoRepository,
    private readonly remindersRepo: ReminderRepository,
    private readonly focus: FocusSessionRepository,
    private readonly examPlansRepo: ExamPlanRepository,
    private readonly exams: ExamsService,
  ) {}

  // ── Todos ────────────────────────────────────────────────────────────────

  @Get('todos')
  async todos(@CurrentUserId() userId: string): Promise<Todo[]> {
    const list = await this.todosRepo.listByUser(userId);
    // Open first; then nearest deadline; done items sink, newest first.
    return list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
      if (a.status === 'open') {
        return (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999');
      }
      return (b.completedAt ?? '').localeCompare(a.completedAt ?? '');
    });
  }

  @Post('todos')
  async createTodo(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Todo> {
    const parsed = CreateTodoRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { emailReminder, subtasks, ...fields } = parsed.data;
    const todo = await this.todosRepo.createFor(userId, {
      ...fields,
      // Subtask rows need stable ids (the entity requires them); mint any the
      // client didn't send so reads stay schema-valid.
      subtasks: subtasks?.map((s) => ({ ...s, id: s.id ?? randomUUID() })),
      status: 'open',
      createdAt: new Date().toISOString(),
    });
    if (fields.remindAt) {
      // A reminder speaks the full if-then sentence when one exists: the
      // mechanism is cue detection, and a bare goal nudge does roughly
      // nothing for the users this scaffold serves (docs/ATTENTION_STYLE.md).
      await this.remindersRepo.createFor(userId, {
        message:
          fields.ifThen ??
          (fields.deadline
            ? `${fields.title}, due ${fields.deadline}.`
            : fields.title),
        dueAt: fields.remindAt,
        email: emailReminder,
        status: 'pending',
        priority: fields.priority,
        notBefore: fields.notBefore,
        entityRef: { kind: 'todo', id: todo.id },
        createdAt: new Date().toISOString(),
      });
    }
    return todo;
  }

  @Patch('todos/:id')
  async updateTodo(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Todo> {
    const parsed = UpdateTodoRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { emailReminder, status, subtasks, ...rest } = parsed.data;
    // `TodoPatch`, not `Partial<Todo>`: `remindAt: null` is a real value here
    // (the user cleared the time) and must survive to the data layer.
    const patch: TodoPatch = { ...rest };
    if (subtasks) {
      patch.subtasks = subtasks.map((s) => ({
        ...s,
        id: s.id ?? randomUUID(),
      }));
    }
    // Status only. The completion instant is the repository's, not this
    // door's: stamping it here is what made "Pendi, I did that one" produce a
    // done to-do with no `completedAt` at all, because the chat tool and the
    // on-device path write straight through the repository and never saw this
    // line. It also could not UNSTAMP — `completedAt: undefined` never leaves a
    // MERGE, so re-opening left the old instant sitting on an open to-do.
    if (status) patch.status = status;
    // `emailReminder` carries a schema default, so it is ALWAYS present after
    // parsing — `?? existing` would never fire. Only a key the caller actually
    // sent counts as a decision about how the reminder reaches them.
    const emailChoice =
      body && typeof body === 'object' && 'emailReminder' in body
        ? emailReminder
        : undefined;
    // The linked reminder's lifecycle (complete/clear/move the cue) lives in
    // the repository, so the AI chat tools that write straight through it get
    // the same behaviour as this form.
    const updated = await this.todosRepo.patch(userId, id, patch, {
      emailReminder: emailChoice,
    });
    if (!updated) throw new NotFoundException('No such todo');
    return updated;
  }

  @Delete('todos/:id')
  async deleteTodo(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    // Drops the linked reminder too (repository-owned lifecycle).
    await this.todosRepo.remove(userId, id);
    return { ok: true };
  }

  // ── Reminders (the bell) ─────────────────────────────────────────────────

  @Get('reminders')
  async reminders(@CurrentUserId() userId: string): Promise<Reminder[]> {
    const all = await this.remindersRepo.listByUser(userId);
    // The bell shows delivered-but-unacknowledged + upcoming; dismissed hide.
    return all.filter((r) => r.status !== 'dismissed');
  }

  @Post('reminders')
  async createReminder(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Reminder> {
    const parsed = CreateReminderRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.remindersRepo.createFor(userId, {
      ...parsed.data,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
  }

  @Patch('reminders/:id/dismiss')
  async dismissReminder(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.remindersRepo.setStatus(userId, id, 'dismissed');
    return { ok: true };
  }

  // ── Focus sessions (Pomodoro) ────────────────────────────────────────────

  @Post('focus')
  async recordFocus(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<FocusSession> {
    const parsed = RecordFocusRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.record(userId, parsed.data);
  }

  @Get('focus')
  focusForDay(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
  ): Promise<FocusSession[]> {
    const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today();
    return this.focus.forDay(userId, d);
  }

  // ── Exam plans ───────────────────────────────────────────────────────────

  @Get('exams/plans')
  examPlans(@CurrentUserId() userId: string): Promise<ExamPlan[]> {
    return this.examPlansRepo.listByUser(userId);
  }

  @Post('exams/plans')
  async createExamPlan(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ExamPlan> {
    const parsed = CreateExamPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.exams.create(userId, parsed.data);
  }

  /** Everything stays editable after creation (presets only seed). */
  @Patch('exams/plans/:id')
  async updateExamPlan(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ExamPlan> {
    const parsed = UpdateExamPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.exams.update(userId, id, parsed.data);
  }

  @Post('exams/plans/:id/confirm')
  async confirmExamPlan(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ExamPlan> {
    const parsed = ConfirmExamPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.exams.confirm(userId, id, parsed.data);
  }

  /** Remove an exam plan and everything it created (pursuit, standing
   *  practice/coaching blocks, reminders). */
  @Delete('exams/plans/:id')
  async deleteExamPlan(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.exams.remove(userId, id);
    return { ok: true };
  }
}
