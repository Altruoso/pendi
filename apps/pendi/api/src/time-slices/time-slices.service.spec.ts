import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TimeSlicesService } from './time-slices.service';

/**
 * Time slices (#180). Repositories are mocked, so what is under test is the
 * three guarantees the service owns: the row carries `user` and its flat
 * `containerId`, a container and target must be the caller's own, and `days`
 * narrows a container rather than widening it.
 */
describe('TimeSlicesService', () => {
  const USER = 'u1';

  const commitment = {
    id: 'c1',
    label: 'Day job',
    type: 'work',
    days: ['MO', 'TU', 'WE'],
    start: '09:00',
    end: '18:00',
  };

  function build(over: { commitments?: unknown[] } = {}) {
    const created: Record<string, unknown>[] = [];
    const rows = new Map<string, Record<string, unknown>>();
    const slices = {
      // The real repository is what stamps `user` and `containerId`. This one
      // exists so the assertions can read what the SERVICE handed it: a
      // half-built row is what later fails `TimeSlice.parse`.
      createFor: jest.fn(
        async (userId: string, slice: Record<string, unknown>) => {
          const row = {
            id: `s${created.length + 1}`,
            ...slice,
            user: userId,
            containerId: (slice.container as { id: string }).id,
          };
          created.push(row);
          rows.set(row.id, row);
          return row;
        },
      ),
      get: jest.fn(async (_u: string, id: string) => rows.get(id) ?? null),
      patch: jest.fn(
        async (_u: string, id: string, data: Record<string, unknown>) => {
          const next = { ...rows.get(id), ...data };
          rows.set(id, next);
          return next;
        },
      ),
      remove: jest.fn(async () => undefined),
      listByUser: jest.fn(async () => [...rows.values()]),
      listByContainer: jest.fn(async () => []),
      removeByContainer: jest.fn(async () => undefined),
      removeByTarget: jest.fn(async () => undefined),
    };
    const profiles = {
      get: jest.fn(async () => ({
        commitments: over.commitments ?? [commitment],
      })),
    };
    const pursuits = { get: jest.fn(async () => null) };
    const projects = {
      get: jest.fn(async (_u: string, id: string) =>
        id === 'p1' ? { id: 'p1', title: 'Launch' } : null,
      ),
    };
    const todos = { listByUser: jest.fn(async () => [{ id: 't1' }]) };
    const svc = new TimeSlicesService(
      slices as never,
      profiles as never,
      pursuits as never,
      projects as never,
      todos as never,
    );
    return { svc, slices, created };
  }

  const req = (over: Record<string, unknown> = {}) => ({
    container: { kind: 'commitment' as const, id: 'c1' },
    target: { kind: 'project' as const, id: 'p1' },
    minutesPerDay: 120,
    ...over,
  });

  it('stamps the row with the owner and the flat containerId mirror', async () => {
    const { svc, created } = build();
    await svc.create(USER, req() as never);
    expect(created).toHaveLength(1);
    // `user` is what the purge deletes by; `containerId` is what
    // `time_slice_user_container` indexes.
    expect(created[0].user).toBe(USER);
    expect(created[0].containerId).toBe('c1');
    expect(created[0].archived).toBe(false);
    expect(typeof created[0].createdAt).toBe('string');
  });

  it('refuses a container the person does not have', async () => {
    const { svc } = build({ commitments: [] });
    await expect(svc.create(USER, req() as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses a target that is not theirs', async () => {
    const { svc } = build();
    await expect(
      svc.create(
        USER,
        req({ target: { kind: 'project', id: 'nope' } }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts an `open` target with no entity behind it', async () => {
    const { svc, created } = build();
    await svc.create(
      USER,
      req({ target: { kind: 'open', label: 'Marketing' } }) as never,
    );
    expect(created).toHaveLength(1);
  });

  it('narrows the container days, and refuses to widen them', async () => {
    const { svc, created } = build();
    await svc.create(USER, req({ days: ['MO', 'TU'] }) as never);
    expect(created).toHaveLength(1);
    await expect(
      svc.create(USER, req({ days: ['MO', 'SA'] }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates the RESULTING pair on a patch, not just the half that was sent', async () => {
    const { svc } = build();
    const slice = await svc.create(USER, req({ days: ['MO'] }) as never);
    // Only `days` moves; the STORED container still has to allow them.
    await expect(
      svc.update(USER, slice.id, { days: ['SA'] } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  /**
   * Three states on `days`, not two: absent leaves it, `null` erases it, an
   * array sets it. `null` is the only way back to "every day the container runs"
   * from a narrowed row, since `undefined` does not survive JSON.
   *
   * `patch.days ?? existing.days` folds `null` into "not sent" and so validates
   * days that are being erased against the new container — a dead end the edit
   * form's own controls cannot undo.
   */
  it('clears the day narrowing while moving container, rather than validating days that are being erased', async () => {
    const weekend = {
      ...commitment,
      id: 'c2',
      label: 'Shift',
      days: ['SA', 'SU'],
    };
    const { svc } = build({ commitments: [commitment, weekend] });
    const slice = await svc.create(USER, req({ days: ['MO'] }) as never);
    const moved = await svc.update(USER, slice.id, {
      container: { kind: 'commitment', id: 'c2' },
      days: null,
    } as never);
    // The stored Monday must not be held against a Sat/Sun container it is
    // being removed from in the same breath.
    expect(moved.days ?? null).toBeNull();
  });

  it('still refuses days that widen the container it is moving INTO', async () => {
    // The guard rail the test above must not have removed: `null` is exempt
    // because it erases; an explicit array is still checked.
    const weekend = { ...commitment, id: 'c2', days: ['SA', 'SU'] };
    const { svc } = build({ commitments: [commitment, weekend] });
    const slice = await svc.create(USER, req({ days: ['MO'] }) as never);
    await expect(
      svc.update(USER, slice.id, {
        container: { kind: 'commitment', id: 'c2' },
        days: ['MO'],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s a patch against a slice that is not theirs', async () => {
    const { svc } = build();
    await expect(
      svc.update(USER, 'ghost', { minutesPerDay: 30 } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
