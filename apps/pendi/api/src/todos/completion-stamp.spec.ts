// AuthGuard's import chain reaches better-auth's ESM-only build, and these
// tests call controller methods directly, so auth never runs anyway.
jest.mock('../auth/auth.guard', () => ({
  AuthGuard: class {
    canActivate() {
      return true;
    }
  },
  CurrentUserId: () => () => undefined,
}));

import { runLlmTool, type ToolCtx } from '@pendi/agent';
import { TodoRepository } from '@pendi/data';
import type { Todo } from '@pendi/types';
import { TodosController } from './todos.controller';

/**
 * Checking a to-do off must produce the SAME ROW through all three doors — the
 * HTTP form, the chat tool, the on-device call — so each drives the same fake
 * SurrealDB and the stored rows are compared to each other. The clock is frozen
 * because "the same row" is only checkable when "now" is one value.
 */

const NOW = '2026-08-09T12:00:00.000Z';
const LATER = '2026-08-09T18:30:00.000Z';

const OPEN_TODO = {
  id: 't1',
  title: 'Pay the electricity bill',
  status: 'open',
  createdAt: '2026-08-01T09:00:00.000Z',
  user: 'u1',
};

/**
 * Enough SurrealQL to be honest about these writes: a MERGE that cannot remove
 * a key, the set-once `??` stamp, the explicit `NONE` unset — and the fact that
 * **SurrealDB commits each statement of an unwrapped multi-statement query
 * SEPARATELY**, which is why an unwrapped batch of two writes is refused here
 * and why `failAfterWrites` can kill one halfway and leave something to assert
 * on. Modelled on `AvailabilityMarksRepository`'s own test fake.
 */
function fakeDb(
  initial: Record<string, unknown> = OPEN_TODO,
  opts: { failAfterWrites?: number } = {},
) {
  let stored: Record<string, unknown> = { ...initial };
  let budget = opts.failAfterWrites ?? Number.POSITIVE_INFINITY;
  const isWrite = (stmt: string) => /^(UPDATE|CREATE|DELETE)\b/.test(stmt);

  const query = async (sql: string, params: Record<string, unknown> = {}) => {
    const stmts = sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const wrapped =
      (stmts[0] ?? '').startsWith('BEGIN TRANSACTION') &&
      (stmts[stmts.length - 1] ?? '').startsWith('COMMIT TRANSACTION');
    if (stmts.filter(isWrite).length > 1 && !wrapped) {
      throw new Error(
        'unwrapped multi-statement write: SurrealDB commits these one at a ' +
          'time, so a failure between them leaves the row half-written.\n' +
          sql,
      );
    }
    // A wrapped batch works on a copy that replaces the row only at COMMIT; an
    // unwrapped one writes straight through. That difference is the subject.
    let work: Record<string, unknown> = wrapped ? { ...stored } : stored;
    let out: unknown[] = [];
    for (const stmt of stmts) {
      if (stmt.startsWith('SELECT')) {
        out = [{ ...work }];
        continue;
      }
      if (!isWrite(stmt)) continue; // BEGIN / COMMIT
      if (budget-- <= 0) throw new Error('connection lost mid-write');
      if (stmt.includes('MERGE')) {
        work = { ...work, ...(params.__data as Record<string, unknown>) };
      } else if (stmt.includes('completedAt = (completedAt ?? $now)')) {
        work = { ...work, completedAt: work.completedAt ?? params.now };
      } else if (stmt.includes('completedAt = NONE')) {
        const { completedAt: _gone, ...rest } = work;
        work = rest;
      }
      if (!wrapped) stored = work;
    }
    if (wrapped) stored = work; // COMMIT
    return [out];
  };
  return {
    handle: { getDb: () => ({ query }) } as never,
    read: () => ({ ...stored }),
  };
}

/** The HTTP form: `PATCH /todos/:id`. */
async function viaForm(
  patch: Record<string, unknown>,
  initial?: Record<string, unknown>,
) {
  const db = fakeDb(initial);
  const repo = new TodoRepository(db.handle);
  const ctrl = new TodosController(
    repo,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const returned = await ctrl.updateTodo('t1', patch, 'u1');
  return { stored: db.read(), returned };
}

/** The chat door: the real registry entry the streaming loop invokes. */
async function viaChat(
  patch: Record<string, unknown>,
  initial?: Record<string, unknown>,
) {
  const db = fakeDb(initial);
  const repo = new TodoRepository(db.handle);
  const ctx = { userId: 'u1', todos: repo } as unknown as ToolCtx;
  await runLlmTool('update_todo', ctx, {
    todoId: 't1',
    patch,
    confirm: true,
  });
  return { stored: db.read() };
}

/** The on-device door: `local-api.updateTodo` is this call, verbatim. */
async function viaDevice(
  patch: Record<string, unknown>,
  initial?: Record<string, unknown>,
) {
  const db = fakeDb(initial);
  const repo = new TodoRepository(db.handle);
  const returned = await repo.patch('u1', 't1', patch as never);
  return { stored: db.read(), returned };
}

describe('completing a to-do — every door writes the same row', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('stamps completedAt through the form, the chat and the device alike', async () => {
    const done = { status: 'done' };
    const form = await viaForm(done);
    const chat = await viaChat(done);
    const device = await viaDevice(done);

    expect(form.stored.completedAt).toBe(NOW);
    expect(chat.stored.completedAt).toBe(NOW);
    expect(device.stored.completedAt).toBe(NOW);
    expect(chat.stored).toEqual(form.stored);
    expect(device.stored).toEqual(form.stored);
  });

  it('hands the stamp back on the response, not only on the next fetch', async () => {
    const form = await viaForm({ status: 'done' });
    const device = await viaDevice({ status: 'done' });
    expect(form.returned.completedAt).toBe(NOW);
    expect(device.returned?.completedAt).toBe(NOW);
  });

  it('clears the stamp through every door when a to-do is re-opened', async () => {
    // `completedAt: undefined` never leaves a MERGE, so clearing it takes the
    // explicit `NONE` unset rather than an absent key.
    const wasDone = { ...OPEN_TODO, status: 'done', completedAt: NOW };
    const reopen = { status: 'open' };
    const form = await viaForm(reopen, wasDone);
    const chat = await viaChat(reopen, wasDone);
    const device = await viaDevice(reopen, wasDone);

    expect(form.stored).not.toHaveProperty('completedAt');
    expect(chat.stored).not.toHaveProperty('completedAt');
    expect(device.stored).not.toHaveProperty('completedAt');
    expect(chat.stored).toEqual(form.stored);
    expect(device.stored).toEqual(form.stored);
    expect(form.returned.completedAt).toBeUndefined();
  });

  it('keeps the original instant when an already-done to-do is completed again', async () => {
    // A retry, an offline replay and a second Confirm on the same chat card are
    // all restatements, and must not walk the item back up "Done lately".
    const alreadyDone = { ...OPEN_TODO, status: 'done', completedAt: NOW };
    jest.setSystemTime(new Date(LATER));
    const form = await viaForm({ status: 'done' }, alreadyDone);
    const chat = await viaChat({ status: 'done' }, alreadyDone);
    const device = await viaDevice({ status: 'done' }, alreadyDone);

    expect(form.stored.completedAt).toBe(NOW);
    expect(chat.stored.completedAt).toBe(NOW);
    expect(device.stored.completedAt).toBe(NOW);
  });

  it('re-completing after a re-open takes the NEW instant', async () => {
    // Set-once is per completion, not per row.
    const db = fakeDb();
    const repo = new TodoRepository(db.handle);
    await repo.patch('u1', 't1', { status: 'done' });
    await repo.patch('u1', 't1', { status: 'open' });
    jest.setSystemTime(new Date(LATER));
    await repo.patch('u1', 't1', { status: 'done' });
    expect(db.read().completedAt).toBe(LATER);
  });

  it('leaves the row untouched when the write is interrupted mid-way', async () => {
    // The status and its stamp are one fact, so they are one transaction. Two
    // round trips could commit `status: 'open'` and die before the unset,
    // leaving an OPEN to-do carrying a completion instant that outlives every
    // later completion — `??` fills a MISSING value, it never corrects a wrong
    // one.
    const wasDone = { ...OPEN_TODO, status: 'done', completedAt: NOW };
    const db = fakeDb(wasDone, { failAfterWrites: 1 });
    const repo = new TodoRepository(db.handle);
    const ctrl = new TodosController(
      repo,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      ctrl.updateTodo('t1', { status: 'open' }, 'u1'),
    ).rejects.toThrow();
    expect(db.read()).toEqual(wasDone);
  });

  it('leaves an existing stamp alone on an edit that is not about status', async () => {
    const alreadyDone = { ...OPEN_TODO, status: 'done', completedAt: NOW };
    jest.setSystemTime(new Date(LATER));
    const form = await viaForm({ title: 'Pay the bill' }, alreadyDone);
    const chat = await viaChat({ title: 'Pay the bill' }, alreadyDone);
    expect(form.stored.completedAt).toBe(NOW);
    expect(chat.stored).toEqual(form.stored);
  });
});

/**
 * Rows that are `status: 'done'` with no `completedAt`. Nothing migrates them,
 * so this pins what the readers do with one and what the next write does to it.
 */
describe('to-dos completed before the stamp existed', () => {
  const stamped = (id: string, at: string): Todo => ({
    id,
    title: id,
    status: 'done',
    createdAt: '2026-08-01T09:00:00.000Z',
    completedAt: at,
  });
  const unstamped: Todo = {
    id: 'legacy',
    title: 'legacy',
    status: 'done',
    createdAt: '2026-08-01T09:00:00.000Z',
  };

  it('sorts an unstamped done to-do last, and parses fine', async () => {
    // `completedAt` is optional on `Todo`, so nothing throws and the sort's
    // `?? ''` ranks the row below every stamped one.
    const repo = {
      listByUser: async () => [
        unstamped,
        stamped('older', '2026-08-02T10:00:00.000Z'),
        stamped('newest', '2026-08-08T10:00:00.000Z'),
      ],
    };
    const ctrl = new TodosController(
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const list = await ctrl.todos('u1');
    expect(list.map((t) => t.id)).toEqual(['newest', 'older', 'legacy']);
  });

  it('heals one the next time anything writes it done', async () => {
    // `completedAt ?? $now` fills a blank as readily as it preserves a value,
    // so no migration is needed and no backfill invents a time.
    jest.useFakeTimers();
    jest.setSystemTime(new Date(NOW));
    try {
      const done = { status: 'done' };
      const legacyRow = { ...OPEN_TODO, status: 'done' };
      const form = await viaForm(done, legacyRow);
      const chat = await viaChat(done, legacyRow);
      expect(form.stored.completedAt).toBe(NOW);
      expect(chat.stored).toEqual(form.stored);
    } finally {
      jest.useRealTimers();
    }
  });
});
