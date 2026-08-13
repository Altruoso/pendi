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

import { runLlmTool, type ToolCtx } from '@pendi/agent';
import { TodoRepository } from '@pendi/data';
import type { Todo } from '@pendi/types';
import { TodosController } from './todos.controller';

/**
 * Checking a to-do off must produce the SAME ROW whichever door you walk
 * through.
 *
 * There are three, and only one of them used to stamp `completedAt`: the HTTP
 * form (`TodosController.updateTodo`), the chat tool `update_todo`, and the
 * on-device `updateTodo`, which is `repo.patch(LOCAL_USER, id, patch)` with
 * nothing in between. So "Pendi, I did that one" completed a to-do with no
 * completion time, and it sorted last in "Done lately" — both this controller's
 * own sort and the plate's read fall back to `completedAt ?? ''` — which puts
 * the thing you just finished at the bottom of the list of things you finished.
 *
 * These tests drive all three doors against the same fake SurrealDB and compare
 * the stored rows, rather than driving one door twice. The clock is frozen
 * because "the same row" is only a checkable claim when "now" is one value.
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
 * Enough SurrealQL to be honest about the writes this file cares about: a
 * MERGE that cannot remove a key, the set-once `??` stamp, the explicit `NONE`
 * unset — and, the part that is not decoration, the fact that **SurrealDB
 * commits each statement of an unwrapped multi-statement query SEPARATELY**.
 * So this fake refuses an unwrapped batch that writes more than once, and
 * applies a wrapped one to a COPY that only replaces the row at COMMIT. That
 * is what lets `failAfterWrites` kill a write halfway and have the test check
 * what survived, instead of a comment claiming nothing would be lost. The
 * model is `AvailabilityMarksRepository`'s own test fake.
 *
 * Shared by every door — a fake tuned to one of them would prove nothing about
 * the other two.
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
    // A wrapped batch works on a copy that replaces the row only once COMMIT is
    // reached. An unwrapped one writes straight through, statement by
    // statement — which is exactly the difference being tested.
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
    /** The row as it now sits in the table. */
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
    // The two doors that never stamped anything. If either regresses, this is
    // the line that says so.
    expect(chat.stored.completedAt).toBe(NOW);
    expect(device.stored.completedAt).toBe(NOW);
    // Not "both stamped something" — the same row, field for field.
    expect(chat.stored).toEqual(form.stored);
    expect(device.stored).toEqual(form.stored);
  });

  it('hands the stamp back on the response, not only on the next fetch', async () => {
    // The plate re-renders from what the PATCH returned; a stamp that only
    // appears on reload is a row that sorts wrong until something refetches.
    const form = await viaForm({ status: 'done' });
    const device = await viaDevice({ status: 'done' });
    expect(form.returned.completedAt).toBe(NOW);
    expect(device.returned?.completedAt).toBe(NOW);
  });

  it('clears the stamp through every door when a to-do is re-opened', async () => {
    // A completion time on an OPEN to-do is its own wrong row, and the form
    // could not remove one: `completedAt: undefined` never leaves a MERGE.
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
    // And the response says so too, rather than echoing a value the row no
    // longer holds.
    expect(form.returned.completedAt).toBeUndefined();
  });

  it('keeps the original instant when an already-done to-do is completed again', async () => {
    // Re-asserting done is a restatement, not a second finishing: a retry, an
    // offline replay, or a second Confirm on the same chat card must not walk
    // the item back to the top of "Done lately".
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
    // Set-once is per completion, not per row: the user genuinely finished it
    // again, and the first instant was cleared when they re-opened it.
    const db = fakeDb();
    const repo = new TodoRepository(db.handle);
    await repo.patch('u1', 't1', { status: 'done' });
    await repo.patch('u1', 't1', { status: 'open' });
    jest.setSystemTime(new Date(LATER));
    await repo.patch('u1', 't1', { status: 'done' });
    expect(db.read().completedAt).toBe(LATER);
  });

  it('leaves the row untouched when the write is interrupted mid-way', async () => {
    // The status and its stamp are one fact about the row, so they are one
    // transaction. Two round trips would commit `status: 'open'` and then die
    // before the unset, leaving an OPEN to-do carrying a completion instant —
    // and set-once could never heal that, because `??` fills a MISSING value
    // and never corrects a wrong one. That state would outlive every later
    // completion. This door is the one the reviewer's regression is about: the
    // controller's old single MERGE was atomic, and it has to stay that way.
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
    // Not "open with a stale stamp", and not "done with none". Untouched.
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
 * The rows the old chat door already left behind: `status: 'done'` with no
 * `completedAt`. Nothing migrates them — this states what the readers do with
 * them, and what the first write that touches them does.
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
    // `completedAt` is optional on `Todo`, so nothing throws; the sort's
    // `?? ''` simply ranks it below every stamped row. That is the visible
    // symptom this fix stops CREATING — it does not rewrite the past.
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
    // `completedAt = (completedAt ?? $now)` fills a blank as readily as it
    // preserves a value, so a legacy row stops being blank the moment someone
    // re-checks it — no migration, no backfill inventing a time.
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
