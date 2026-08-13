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

import { TodoRepository } from '@pendi/data';
import { TodosController } from './todos.controller';
import { RemindersService } from './reminders.service';

/**
 * A reminder must never outlive the thing it points at.
 *
 * These target the REPOSITORY, not the controller, because that is where the
 * rule lives — and it lives there precisely because the HTTP form is only one
 * door. The AI chat tools (`update_todo` / `remove_todo`) write straight
 * through this repository, so a lifecycle enforced in the controller would be
 * bypassed by "Pendi, I paid that bill" and the reminder would buzz hours
 * later for finished work. One crossing point, one rule.
 */
describe('TodoRepository linked-reminder lifecycle', () => {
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
    const reminders = {
      listByUser: jest.fn(async () => existing),
      createFor: jest.fn(async (_u: string, r: Record<string, unknown>) => {
        created.push(r);
        return { id: 'r-new', ...r };
      }),
      removeByEntity: jest.fn(async (u: string, kind: string, id: string) => {
        removed.push([u, kind, id]);
      }),
    };
    // Every read of the todo row answers with the patch already applied, which
    // is what the real SELECT-after-MERGE returns.
    let patched: Record<string, unknown> = { ...TODO };
    const query = jest.fn(
      async (sql: string, vars: Record<string, unknown>) => {
        if (sql.includes('MERGE')) {
          patched = { ...patched, ...(vars.__data as object) };
          return [[]];
        }
        if (sql.startsWith('SELECT')) return [[patched]];
        return [[]];
      },
    );
    const repo = new TodoRepository(
      { getDb: () => ({ query }) } as never,
      reminders as never,
    );
    return { repo, created, removed, reminders };
  }

  it('rewrites the linked reminder when remindAt moves', async () => {
    const { repo, created, removed } = build();
    await repo.patch('u1', 't1', { remindAt: '2026-07-30T09:00:00.000Z' });
    // Old cue gone, one new cue at the new instant. Not two.
    expect(removed).toEqual([['u1', 'todo', 't1']]);
    expect(created).toHaveLength(1);
    expect(created[0].dueAt).toBe('2026-07-30T09:00:00.000Z');
    expect(created[0].entityRef).toEqual({ kind: 'todo', id: 't1' });
    expect(created[0].status).toBe('pending');
  });

  it('drops the pending reminder when the to-do is completed', async () => {
    // The AI path: "Pendi, I paid the bill" reaches exactly this call.
    const { repo, created, removed } = build();
    await repo.patch('u1', 't1', { status: 'done' });
    expect(removed).toEqual([['u1', 'todo', 't1']]);
    expect(created).toHaveLength(0);
  });

  it('drops the reminder when remindAt is explicitly CLEARED', async () => {
    // `null` is the whole point of widening the field: absent means unchanged,
    // so a cleared time used to be invisible on the wire and the cue survived.
    const { repo, created, removed } = build();
    await repo.patch('u1', 't1', { remindAt: null });
    expect(removed).toEqual([['u1', 'todo', 't1']]);
    expect(created).toHaveLength(0);
  });

  it('does not resurrect a reminder when a to-do is re-opened', async () => {
    // The chosen instant has passed. Inventing a new one would be us picking a
    // time the user never picked.
    const { repo, created } = build();
    await repo.patch('u1', 't1', { status: 'open' });
    expect(created).toHaveLength(0);
  });

  it('drops the reminder when the to-do is deleted', async () => {
    const { repo, removed } = build();
    await repo.remove('u1', 't1');
    expect(removed).toEqual([['u1', 'todo', 't1']]);
  });

  it('carries the email choice forward across a time change', async () => {
    // Moving a time is not a decision about how the reminder reaches you.
    const { repo, created } = build([
      { id: 'r-old', email: true, entityRef: { kind: 'todo', id: 't1' } },
    ]);
    await repo.patch('u1', 't1', { remindAt: '2026-07-30T09:00:00.000Z' });
    expect(created[0].email).toBe(true);
  });

  it('lets an explicit emailReminder win over the carried choice', async () => {
    const { repo, created } = build([
      { id: 'r-old', email: true, entityRef: { kind: 'todo', id: 't1' } },
    ]);
    await repo.patch(
      'u1',
      't1',
      { remindAt: '2026-07-30T09:00:00.000Z' },
      { emailReminder: false },
    );
    expect(created[0].email).toBe(false);
  });

  it('leaves reminders alone on an unrelated edit', async () => {
    const { repo, created, removed } = build();
    await repo.patch('u1', 't1', { title: 'Call the dentist back' });
    expect(created).toHaveLength(0);
    expect(removed).toHaveLength(0);
  });

  it('is inert when no reminder collaborator is wired', async () => {
    // A read-only construction must not explode on a write.
    const query = jest.fn(async (sql: string) =>
      sql.startsWith('SELECT') ? [[TODO]] : [[]],
    );
    const repo = new TodoRepository({ getDb: () => ({ query }) } as never);
    await expect(
      repo.patch('u1', 't1', { status: 'done' }),
    ).resolves.toBeTruthy();
    await expect(repo.remove('u1', 't1')).resolves.toBeUndefined();
  });
});

/**
 * The controller keeps no lifecycle of its own; it forwards the two things the
 * repository cannot infer from the row: the cleared-vs-unchanged distinction,
 * and whether this request restated the email choice.
 */
describe('TodosController delegates the lifecycle', () => {
  function build() {
    const patch = jest.fn(
      async (
        _u: string,
        _id: string,
        _p: Record<string, unknown>,
        _opts?: { emailReminder?: boolean },
      ) => ({
        id: 't1',
        title: 'X',
        status: 'open',
        createdAt: '2026-07-01T00:00:00Z',
      }),
    );
    const remove = jest.fn(async () => undefined);
    const ctrl = new TodosController(
      { patch, remove } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { ctrl, patch, remove };
  }

  it('passes an explicit null through so a cleared time clears the cue', async () => {
    const { ctrl, patch } = build();
    await ctrl.updateTodo('t1', { remindAt: null }, 'u1');
    expect(patch.mock.calls[0][2]).toMatchObject({ remindAt: null });
  });

  it('carries EVERY clear through to the repository, not just the reminder', async () => {
    // The controller destructures the parsed request and rebuilds the patch,
    // which is exactly where a `null` goes missing without anything failing:
    // the write still succeeds, the response still says "Updated", and the
    // value the person deleted is still on the row. The plate's "Unlink" item
    // is the one that was visibly broken; the rest are the same shape.
    const { ctrl, patch } = build();
    await ctrl.updateTodo(
      't1',
      {
        deadline: null,
        notBefore: null,
        notes: null,
        estimatedMin: null,
        goalLabel: null,
        firstStep: null,
        ifThen: null,
        appeal: null,
      },
      'u1',
    );
    expect(patch.mock.calls[0][2]).toMatchObject({
      deadline: null,
      notBefore: null,
      notes: null,
      estimatedMin: null,
      goalLabel: null,
      firstStep: null,
      ifThen: null,
      appeal: null,
    });
  });

  it('rejects a priority of null rather than pretending it clears something', async () => {
    // An absent priority IS P2, so there is no removed state to reach — and a
    // request shape that accepted the word would owe the person a behaviour it
    // cannot deliver.
    const { ctrl, patch } = build();
    await expect(
      ctrl.updateTodo('t1', { priority: null }, 'u1'),
    ).rejects.toThrow();
    expect(patch).not.toHaveBeenCalled();
  });

  it('reports no email decision when the request did not mention it', async () => {
    // `emailReminder` has a schema default, so it is never absent after parsing
    // — only the raw body can say whether the user actually restated it.
    const { ctrl, patch } = build();
    await ctrl.updateTodo('t1', { remindAt: '2026-07-30T09:00:00.000Z' }, 'u1');
    expect(patch.mock.calls[0][3]).toEqual({ emailReminder: undefined });
  });

  it('forwards an email decision the request did make', async () => {
    const { ctrl, patch } = build();
    await ctrl.updateTodo(
      't1',
      { remindAt: '2026-07-30T09:00:00.000Z', emailReminder: true },
      'u1',
    );
    expect(patch.mock.calls[0][3]).toEqual({ emailReminder: true });
  });

  it('deletes through the repository, which drops the cue', async () => {
    const { ctrl, remove } = build();
    await ctrl.deleteTodo('t1', 'u1');
    expect(remove).toHaveBeenCalledWith('u1', 't1');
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
