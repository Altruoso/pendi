// The controller decorates with AuthGuard, whose import chain reaches
// better-auth's ESM-only build. These tests call controller methods directly,
// so auth never runs — stub the boundary rather than teach jest to transform
// the dependency.
jest.mock('../auth/auth.guard', () => ({
  AuthGuard: class {
    canActivate() {
      return true;
    }
  },
  CurrentUserId: () => () => undefined,
}));

import { TodosController } from './todos.controller';
import { RemindersService } from './reminders.service';

/**
 * A reminder must never outlive the thing it points at. Both of these used to
 * drift, and both turn a cue the user asked for into a nag: an edited time left
 * the old reminder standing, and finishing a to-do left its reminder pending,
 * so it fired for work already done.
 */
describe('todo → reminder lifecycle', () => {
  const TODO = {
    id: 't1',
    title: 'Call the dentist',
    status: 'open' as const,
    deadline: '2026-08-01',
    createdAt: '2026-07-01T00:00:00Z',
  };

  function build(existing: Record<string, unknown>[] = []) {
    const created: Record<string, unknown>[] = [];
    const removed: [string, string, string][] = [];
    const remindersRepo = {
      listByUser: jest.fn(async () => existing),
      createFor: jest.fn(async (_u: string, r: Record<string, unknown>) => {
        created.push(r);
        return { id: 'r-new', ...r };
      }),
      removeByEntity: jest.fn(async (u: string, kind: string, id: string) => {
        removed.push([u, kind, id]);
      }),
      setStatus: jest.fn(async () => undefined),
    };
    const todosRepo = {
      patch: jest.fn(async (_u: string, _id: string, p: object) => ({
        ...TODO,
        ...p,
      })),
      remove: jest.fn(async () => undefined),
    };
    const ctrl = new TodosController(
      todosRepo as never,
      remindersRepo as never,
      {} as never, // focus
      {} as never, // examPlans
      {} as never, // exams
    );
    return { ctrl, created, removed, remindersRepo, todosRepo };
  }

  it('rewrites the linked reminder when remindAt moves', async () => {
    const { ctrl, created, removed } = build();
    await ctrl.updateTodo('t1', { remindAt: '2026-07-30T09:00:00.000Z' }, 'u1');
    // Old cue gone, one new cue at the new instant. Not two.
    expect(removed).toEqual([['u1', 'todo', 't1']]);
    expect(created).toHaveLength(1);
    expect(created[0].dueAt).toBe('2026-07-30T09:00:00.000Z');
    expect(created[0].entityRef).toEqual({ kind: 'todo', id: 't1' });
    expect(created[0].status).toBe('pending');
  });

  it('drops the pending reminder when the to-do is completed', async () => {
    const { ctrl, created, removed } = build();
    await ctrl.updateTodo('t1', { status: 'done' }, 'u1');
    expect(removed).toEqual([['u1', 'todo', 't1']]);
    // Nothing re-created: the work is finished, so there is nothing to cue.
    expect(created).toHaveLength(0);
  });

  it('does not resurrect a reminder when a to-do is re-opened', async () => {
    // The chosen instant has passed. Inventing a new one would be us picking a
    // time the user never picked.
    const { ctrl, created } = build();
    await ctrl.updateTodo('t1', { status: 'open' }, 'u1');
    expect(created).toHaveLength(0);
  });

  it('drops the reminder when the to-do is deleted', async () => {
    const { ctrl, removed, todosRepo } = build();
    await ctrl.deleteTodo('t1', 'u1');
    expect(todosRepo.remove).toHaveBeenCalled();
    expect(removed).toEqual([['u1', 'todo', 't1']]);
  });

  it('carries the email choice forward across a time change', async () => {
    // Moving a time is not a decision about how the reminder reaches you.
    const { ctrl, created } = build([
      { id: 'r-old', email: true, entityRef: { kind: 'todo', id: 't1' } },
    ]);
    await ctrl.updateTodo('t1', { remindAt: '2026-07-30T09:00:00.000Z' }, 'u1');
    expect(created[0].email).toBe(true);
  });

  it('lets an explicit emailReminder on the patch win', async () => {
    const { ctrl, created } = build([
      { id: 'r-old', email: true, entityRef: { kind: 'todo', id: 't1' } },
    ]);
    await ctrl.updateTodo(
      't1',
      { remindAt: '2026-07-30T09:00:00.000Z', emailReminder: false },
      'u1',
    );
    expect(created[0].email).toBe(false);
  });

  it('leaves reminders alone on an unrelated edit', async () => {
    const { ctrl, created, removed } = build();
    await ctrl.updateTodo('t1', { title: 'Call the dentist back' }, 'u1');
    expect(created).toHaveLength(0);
    expect(removed).toHaveLength(0);
  });
});

/**
 * Delivery: the reminder's own words, once, under its own category.
 */
describe('RemindersService delivery', () => {
  function build(opts: { lockWon?: boolean } = {}) {
    const due = [
      {
        userId: 'u1',
        reminder: {
          id: 'r1',
          message: 'Stretch your legs',
          email: false,
          status: 'pending',
        },
      },
    ];
    const statuses: string[] = [];
    const reminders = {
      dueAcrossUsers: jest.fn(async () => due),
      setStatus: jest.fn(async (_u: string, _id: string, s: string) => {
        statuses.push(s);
      }),
    };
    const cache = { setNx: jest.fn(async () => opts.lockWon ?? true) };
    const sends: {
      payload: {
        title: string;
        body: string;
        data: Record<string, string | undefined>;
      };
      category: string;
    }[] = [];
    const notifications = {
      notifyUser: jest.fn(async (_u, payload, category) => {
        sends.push({ payload, category });
      }),
    };
    const svc = new RemindersService(
      reminders as never,
      { emailById: jest.fn(async () => null) } as never,
      cache as never,
      notifications as never,
      undefined,
    );
    return { svc, sends, statuses, cache, reminders };
  }

  it('pushes the reminder text under the reminders category', async () => {
    const { svc, sends } = build();
    await svc.deliverDue();
    expect(sends).toHaveLength(1);
    expect(sends[0].category).toBe('reminders');
    expect(sends[0].payload.data.kind).toBe('reminder');
    // The body is the user's own sentence, verbatim — nothing added, no urgency.
    expect(sends[0].payload.body).toBe('Stretch your legs');
  });

  it('marks the reminder sent, which is the durable dedupe', async () => {
    const { svc, statuses } = build();
    await svc.deliverDue();
    expect(statuses).toEqual(['sent']);
  });

  it('skips a reminder another replica already claimed', async () => {
    // The Valkey lock only covers the window between two replicas reading the
    // same due row; losing it means someone else is delivering this one.
    const { svc, sends, statuses } = build({ lockWon: false });
    await svc.deliverDue();
    expect(sends).toHaveLength(0);
    expect(statuses).toEqual([]);
  });

  it('still delivers when the cache is unavailable', async () => {
    // A cache outage must not silence every reminder in the system.
    const { svc, sends } = build();
    (svc as never as { cache: { setNx: jest.Mock } }).cache.setNx = jest.fn(
      async () => {
        throw new Error('valkey down');
      },
    );
    await svc.deliverDue();
    expect(sends).toHaveLength(1);
  });

  it('marks sent even when push is not configured', async () => {
    const reminders = {
      dueAcrossUsers: jest.fn(async () => [
        { userId: 'u1', reminder: { id: 'r1', message: 'Hi', email: false } },
      ]),
      setStatus: jest.fn(async () => undefined),
    };
    const svc = new RemindersService(
      reminders as never,
      {} as never,
      { setNx: jest.fn(async () => true) } as never,
      undefined,
      undefined,
    );
    await expect(svc.deliverDue()).resolves.toBeUndefined();
    expect(reminders.setStatus).toHaveBeenCalled();
  });
});
