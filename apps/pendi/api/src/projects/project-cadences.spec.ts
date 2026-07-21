import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import type { Project } from '@pendi/types';

/**
 * Project cadences (issue #180) — recurring work that is deliberately NOT a
 * step, because `capacityFill` terminates on remaining effort reaching zero,
 * `chainCompletePct` divides by a total, the CCPM buffer sums per-step safety
 * and CPM float is meaningless without a finish. An unbounded step poisons all
 * four; a standing charge on capacity poisons none of them.
 *
 * What is under test is the part a schema cannot hold:
 *
 * - `cadenceWindowOk` must be CALLED. It cannot be a `.refine()` on the entity,
 *   because that makes the `.omit()`/`.partial()` derivations in @pendi/types
 *   throw at module evaluation, taking the API down at import time, invisibly
 *   to `tsc`. So the only thing standing between a backwards window and the
 *   database is this call — on create AND on the merged result of a patch.
 * - Every row carries `user`, passed by hand. A cadence without one survives
 *   `DELETE project_cadence WHERE user = $uid` forever.
 * - Deleting a project takes its cadences with it.
 */
describe('ProjectsService cadences', () => {
  const OWNER = 'owner-1';
  const PID = 'proj-1';

  const project = {
    id: PID,
    title: 'Launch',
    status: 'active',
    nature: ['obligation'],
    log: [],
    createdAt: '2026-01-01T00:00:00Z',
  } as unknown as Project;

  function build() {
    const created: { userId: string; projectId: string; body: unknown }[] = [];
    const store = new Map<string, Record<string, unknown>>();
    const cadences = {
      createFor: jest.fn(
        async (
          userId: string,
          projectId: string,
          body: Record<string, unknown>,
        ) => {
          created.push({ userId, projectId, body });
          const row = { id: `cad${store.size + 1}`, projectId, ...body };
          store.set(row.id, row);
          return row;
        },
      ),
      get: jest.fn(async (_u: string, id: string) => store.get(id) ?? null),
      patch: jest.fn(
        async (_u: string, id: string, data: Record<string, unknown>) => {
          const next = { ...store.get(id), ...data };
          store.set(id, next);
          return next;
        },
      ),
      remove: jest.fn(async (_u: string, id: string) => {
        store.delete(id);
      }),
      listByProject: jest.fn(async () => [...store.values()]),
      removeByProject: jest.fn(async () => undefined),
    };
    const projects = {
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
      remove: jest.fn(async () => undefined),
    };
    const steps = {
      listByProject: jest.fn(async () => []),
      removeByProject: jest.fn(async () => undefined),
    };
    const members = {
      get: jest.fn(async () => null),
      listByProject: jest.fn(async () => []),
      removeByProject: jest.fn(async () => undefined),
    };
    const svc = new ProjectsService(
      projects as never,
      steps as never,
      members as never,
      {} as never, // profiles
      {} as never, // friendships
      {} as never, // userResolver
      cadences as never,
      undefined, // ledger
      undefined, // timeSlices
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, cadences, created };
  }

  const VOLUME = {
    kind: 'volume' as const,
    minutesPerPeriod: 480,
    periodDays: 14,
  };

  it('passes `user` by hand on every cadence row', async () => {
    const { svc, created } = build();
    await svc.addCadence(OWNER, PID, {
      projectId: PID,
      title: 'Weekly changelog',
      recurrence: VOLUME,
    } as never);
    // The repository writes exactly what it is handed — nothing stamps
    // ownership — so the owner has to arrive as an argument.
    expect(created[0].userId).toBe(OWNER);
    expect(created[0].projectId).toBe(PID);
  });

  it('rejects a window that ends before it starts', async () => {
    const { svc } = build();
    await expect(
      svc.addCadence(OWNER, PID, {
        projectId: PID,
        title: 'Invites',
        recurrence: VOLUME,
        from: '2026-08-01',
        to: '2026-07-01',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('checks the MERGED window on a patch, not just the field that moved', async () => {
    const { svc } = build();
    const cadence = await svc.addCadence(OWNER, PID, {
      projectId: PID,
      title: 'Invites',
      recurrence: VOLUME,
      from: '2026-08-01',
    } as never);
    // Only `to` is sent; `from` is already stored and still has to be honoured.
    await expect(
      svc.updateCadence(OWNER, PID, cadence.id, { to: '2026-07-01' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    // An honest window still lands.
    const ok = await svc.updateCadence(OWNER, PID, cadence.id, {
      to: '2026-09-01',
    } as never);
    expect(ok.to).toBe('2026-09-01');
  });

  it('refuses a body that names a different project than the path', async () => {
    const { svc } = build();
    await expect(
      svc.addCadence(OWNER, PID, {
        projectId: 'some-other-project',
        title: 'Weekly changelog',
        recurrence: VOLUME,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s a cadence belonging to another project', async () => {
    const { svc, cadences } = build();
    cadences.get.mockResolvedValueOnce({ id: 'cadX', projectId: 'elsewhere' });
    await expect(
      svc.updateCadence(OWNER, PID, 'cadX', { title: 'Nope' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deleting the project takes its cadences with it', async () => {
    const { svc, cadences } = build();
    await svc.remove(OWNER, PID);
    expect(cadences.removeByProject).toHaveBeenCalledWith(OWNER, PID);
  });
});
