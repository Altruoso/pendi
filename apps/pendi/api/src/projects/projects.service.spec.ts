import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import type { Project, ProjectStep } from '@pendi/types';

/**
 * The board-move permission carve-out: the owner edits structure; an ASSIGNEE
 * may patch only their own step's STATUS (kanban drag). Repositories are
 * mocked; only updateStep's access logic is under test.
 */
describe('ProjectsService.updateStep permissions', () => {
  const OWNER = 'owner-1';
  const MEMBER = 'member-1';
  const PID = 'proj-1';

  const project: Project = {
    id: PID,
    title: 'Group build',
    status: 'active',
    nature: ['obligation'],
    log: [],
    createdAt: '2026-01-01T00:00:00Z',
  } as unknown as Project;

  const step = (over: Partial<ProjectStep> = {}): ProjectStep =>
    ({
      id: 'step-1',
      projectId: PID,
      title: 'Wire the API',
      status: 'todo',
      dependsOn: [],
      loggedMin: 0,
      order: 0,
      createdAt: '2026-01-01T00:00:00Z',
      ...over,
    }) as unknown as ProjectStep;

  function build(currentStep: ProjectStep) {
    const patched: Record<string, unknown>[] = [];
    const projects = {
      // Owner lookup succeeds only for the owner id (requireMemberOrOwner).
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
      update: jest.fn(async () => project),
    };
    const steps = {
      get: jest.fn(async () => currentStep),
      listByProject: jest.fn(async () => [currentStep]),
      patch: jest.fn(async (_u: string, _sid: string, data: unknown) => {
        patched.push(data as Record<string, unknown>);
        return { ...currentStep, ...(data as object) };
      }),
      clearCompletion: jest.fn(async () => undefined),
    };
    const members = {
      get: jest.fn(async (_pid: string, userId: string) =>
        userId === MEMBER ? { user: MEMBER, role: 'member' } : null,
      ),
      listByProject: jest.fn(async () => [
        { user: OWNER, role: 'owner' },
        { user: MEMBER, role: 'member' },
      ]),
    };
    const svc = new ProjectsService(
      projects as never,
      steps as never,
      members as never,
      {} as never, // profiles
      {} as never, // friendships
      {} as never, // userResolver
      { removeByProject: jest.fn(async () => undefined) } as never, // cadences
      {
        removeForSubject: jest.fn(async () => undefined),
        releaseSubject: jest.fn(async () => undefined),
        mirror: jest.fn(async () => undefined),
      } as never, // ledger
      { removeForTarget: jest.fn(async () => undefined) } as never, // timeSlices
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, patched, steps };
  }

  it('an assignee may move their own step status', async () => {
    const { svc, patched } = build(step({ assignee: MEMBER }));
    const out = await svc.updateStep(MEMBER, PID, 'step-1', {
      status: 'in-progress',
    });
    expect(out.status).toBe('in-progress');
    // The write lands under the OWNER's scope, never the member's.
    expect(patched).toHaveLength(1);
  });

  it('an assignee may NOT touch anything beyond status', async () => {
    const { svc } = build(step({ assignee: MEMBER }));
    await expect(
      svc.updateStep(MEMBER, PID, 'step-1', {
        status: 'in-progress',
        title: 'Renamed',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a member who is not the assignee may not move the step', async () => {
    const { svc } = build(step({ assignee: OWNER }));
    await expect(
      svc.updateStep(MEMBER, PID, 'step-1', { status: 'in-progress' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the owner keeps full structural edits, and done stamps completedAt', async () => {
    const { svc, patched } = build(step());
    await svc.updateStep(OWNER, PID, 'step-1', {
      status: 'done',
      title: 'Wire the API v2',
    });
    expect(patched[0].completedAt).toBeTruthy();
    expect(patched[0].title).toBe('Wire the API v2');
  });
});

/**
 * The invite boundary: an added person is INVITED, not enrolled — no access
 * until they accept, decline always available, allocation never divides work
 * onto a pending row.
 */
describe('ProjectsService invites', () => {
  const OWNER = 'owner-1';
  const INVITEE = 'invitee-1';
  const PID = 'proj-1';
  const project = {
    id: PID,
    title: 'Group build',
    status: 'active',
    nature: ['obligation'],
    log: [],
    createdAt: '2026-01-01T00:00:00Z',
  } as never;

  function build(rows: Record<string, unknown>[]) {
    const upserts: Record<string, unknown>[] = [];
    const removed: string[] = [];
    const members = {
      get: jest.fn(
        async (_pid: string, uid: string) =>
          rows.find((r) => r.user === uid) ?? null,
      ),
      listByProject: jest.fn(async () => rows),
      listByUser: jest.fn(async (uid: string) =>
        rows.filter((r) => r.user === uid),
      ),
      upsert: jest.fn(async (row: Record<string, unknown>) => {
        upserts.push(row);
      }),
      remove: jest.fn(async (_pid: string, uid: string) => {
        removed.push(uid);
      }),
    };
    const projects = {
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
    };
    const friendships = {
      between: jest.fn(async () => ({ status: 'accepted' })),
    };
    const svc = new ProjectsService(
      projects as never,
      { listByProject: jest.fn(async () => []) } as never,
      members as never,
      {} as never,
      friendships as never,
      {} as never,
      { removeByProject: jest.fn(async () => undefined) } as never, // cadences
      {
        removeForSubject: jest.fn(async () => undefined),
        releaseSubject: jest.fn(async () => undefined),
        mirror: jest.fn(async () => undefined),
      } as never, // ledger
      { removeForTarget: jest.fn(async () => undefined) } as never, // timeSlices
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, upserts, removed };
  }

  it('addMembers creates INVITED rows, never instant members', async () => {
    const { svc, upserts } = build([
      {
        project: PID,
        user: OWNER,
        role: 'owner',
        joinedAt: '2026-01-01T00:00:00Z',
      },
    ]);
    // buildMembersDetail needs the user resolver — stub it.
    (svc as never as { userResolver: unknown }).userResolver = {
      resolve: async () => new Map(),
    };
    await svc.addMembers(OWNER, PID, { userIds: [INVITEE] });
    const row = upserts.find((u) => u.user === INVITEE);
    expect(row?.status).toBe('invited');
  });

  it('a pending invitee has NO project access', async () => {
    const { svc } = build([
      {
        project: PID,
        user: OWNER,
        role: 'owner',
        joinedAt: '2026-01-01T00:00:00Z',
      },
      {
        project: PID,
        user: INVITEE,
        role: 'member',
        status: 'invited',
        joinedAt: '2026-01-02T00:00:00Z',
      },
    ]);
    await expect(svc.detail(INVITEE, PID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('accept flips the row to member; decline removes it', async () => {
    const invitedRow = {
      project: PID,
      user: INVITEE,
      role: 'member',
      status: 'invited',
      dailyCapacityMin: 60,
      timeOff: [],
      skills: [],
      joinedAt: '2026-01-02T00:00:00Z',
    };
    const a = build([invitedRow]);
    await a.svc.acceptInvite(INVITEE, PID);
    expect(a.upserts[0].status).toBe('member');

    const b = build([{ ...invitedRow }]);
    await b.svc.declineInvite(INVITEE, PID);
    expect(b.removed).toEqual([INVITEE]);

    // Nothing to answer → NotFound (a member can't "decline" retroactively).
    const c = build([{ ...invitedRow, status: 'member' }]);
    await expect(c.svc.declineInvite(INVITEE, PID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

/**
 * Delegation consent: anyone on the roster can propose an assignment, but the
 * step is nobody's work until the delegate accepts; declining returns it to
 * the pool; a proposed assignee cannot move the card.
 */
describe('ProjectsService hand-offs', () => {
  const OWNER = 'owner-1';
  const MEMBER = 'member-1';
  const PID = 'proj-1';
  const project = {
    id: PID,
    title: 'Group build',
    status: 'active',
    nature: ['obligation'],
    log: [],
    createdAt: '2026-01-01T00:00:00Z',
  } as never;

  function build(step: Record<string, unknown>) {
    const patches: Record<string, unknown>[] = [];
    const members = {
      get: jest.fn(async (_pid: string, uid: string) =>
        uid === MEMBER
          ? { project: PID, user: MEMBER, role: 'member', joinedAt: 'x' }
          : null,
      ),
      listByProject: jest.fn(async () => [
        { project: PID, user: OWNER, role: 'owner', joinedAt: 'x' },
        { project: PID, user: MEMBER, role: 'member', joinedAt: 'x' },
      ]),
      listByUser: jest.fn(async () => []),
    };
    const steps = {
      get: jest.fn(async () => step),
      listByProject: jest.fn(async () => [step]),
      patch: jest.fn(async (_u: string, _sid: string, data: unknown) => {
        patches.push(data as Record<string, unknown>);
        return { ...step, ...(data as object) };
      }),
      clearCompletion: jest.fn(async () => undefined),
    };
    const projects = {
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
    };
    const svc = new ProjectsService(
      projects as never,
      steps as never,
      members as never,
      { get: async () => null } as never,
      {} as never,
      { resolve: async () => new Map() } as never,
      { removeByProject: jest.fn(async () => undefined) } as never, // cadences
      {
        removeForSubject: jest.fn(async () => undefined),
        releaseSubject: jest.fn(async () => undefined),
        mirror: jest.fn(async () => undefined),
      } as never, // ledger
      { removeForTarget: jest.fn(async () => undefined) } as never, // timeSlices
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, patches };
  }

  const baseStep = {
    id: 'step-1',
    projectId: PID,
    title: 'Wire it',
    status: 'todo',
    dependsOn: [],
    loggedMin: 0,
    order: 0,
    createdAt: 'x',
  };

  it('a MEMBER may assign; handing to someone else starts proposed, self-pickup is accepted', async () => {
    const other = build({ ...baseStep });
    await other.svc.assignStep(MEMBER, PID, 'step-1', { assignee: OWNER });
    expect(other.patches[0]).toMatchObject({
      assignee: OWNER,
      assigneeStatus: 'proposed',
    });
    const self = build({ ...baseStep });
    await self.svc.assignStep(MEMBER, PID, 'step-1', { assignee: MEMBER });
    expect(self.patches[0]).toMatchObject({
      assignee: MEMBER,
      assigneeStatus: 'accepted',
    });
  });

  it('accept flips to accepted; decline returns the step to the pool', async () => {
    const a = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'proposed',
    });
    await a.svc.acceptHandoff(MEMBER, PID, 'step-1');
    expect(a.patches[0]).toMatchObject({ assigneeStatus: 'accepted' });

    const d = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'proposed',
    });
    await d.svc.declineHandoff(MEMBER, PID, 'step-1');
    expect(d.patches[0]).toMatchObject({
      assignee: null,
      assigneeStatus: null,
    });
  });

  it('an ACCEPTED assignee may resize their own effort; a proposed one may not', async () => {
    const accepted = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'accepted',
    });
    await accepted.svc.updateStep(MEMBER, PID, 'step-1', { estimateMin: 120 });
    expect(accepted.patches[0]).toMatchObject({ estimateMin: 120 });

    const proposed = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'proposed',
    });
    await expect(
      proposed.svc.updateStep(MEMBER, PID, 'step-1', { estimateMin: 120 }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Structure stays the owner's: title on an accepted step is still walled.
    const structural = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'accepted',
    });
    await expect(
      structural.svc.updateStep(MEMBER, PID, 'step-1', {
        estimateMin: 120,
        title: 'Renamed',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a proposed assignee cannot move the card; accepted can', async () => {
    const proposed = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'proposed',
    });
    await expect(
      proposed.svc.updateStep(MEMBER, PID, 'step-1', { status: 'in-progress' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const accepted = build({
      ...baseStep,
      assignee: MEMBER,
      assigneeStatus: 'accepted',
    });
    const out = await accepted.svc.updateStep(MEMBER, PID, 'step-1', {
      status: 'in-progress',
    });
    expect(out.status).toBe('in-progress');
  });
});

/**
 * Pairing a project to a commitment is a door-checked write: the id must name
 * one of the USER'S OWN commitments. An unknown id has to be rejected rather
 * than stored and quietly degraded to "unpaired" by the engine later — a
 * project that silently schedules somewhere the user never asked for is worse
 * than an error at the point of the mistake.
 */
describe('ProjectsService commitment pairing validation', () => {
  const OWNER = 'owner-1';
  const PID = 'proj-1';

  const project: Project = {
    id: PID,
    title: 'Q3 report',
    status: 'active',
    nature: ['obligation'],
    log: [],
    createdAt: '2026-01-01T00:00:00Z',
  } as unknown as Project;

  function build(commitments: { id: string }[]) {
    const created: Record<string, unknown>[] = [];
    const patched: Record<string, unknown>[] = [];
    const projects = {
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
      createFor: jest.fn(async (_u: string, data: Record<string, unknown>) => {
        created.push(data);
        return { ...project, ...data };
      }),
      patch: jest.fn(async (_u: string, _id: string, data: unknown) => {
        patched.push(data as Record<string, unknown>);
        return { ...project, ...(data as object) };
      }),
      clearCompletion: jest.fn(async () => undefined),
    };
    const steps = {
      createFor: jest.fn(async () => undefined),
      listByProject: jest.fn(async () => []),
    };
    const profiles = { get: jest.fn(async () => ({ commitments })) };
    const svc = new ProjectsService(
      projects as never,
      steps as never,
      { listByProject: jest.fn(async () => []) } as never,
      profiles as never,
      {} as never, // friendships
      {} as never, // userResolver
      { removeByProject: jest.fn(async () => undefined) } as never, // cadences
      {
        removeForSubject: jest.fn(async () => undefined),
        releaseSubject: jest.fn(async () => undefined),
        mirror: jest.fn(async () => undefined),
      } as never, // ledger
      { removeForTarget: jest.fn(async () => undefined) } as never, // timeSlices
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, created, patched };
  }

  it('accepts a pairing that names one of the user’s own commitments', async () => {
    const { svc, created } = build([{ id: 'c-work' }]);
    await svc.create(OWNER, {
      title: 'Q3 report',
      commitment: { id: 'c-work', timing: 'during' },
      steps: [],
    } as never);
    expect(created[0].commitment).toEqual({ id: 'c-work', timing: 'during' });
  });

  it('rejects a pairing to a commitment the user does not have', async () => {
    const { svc } = build([{ id: 'c-work' }]);
    await expect(
      svc.create(OWNER, {
        title: 'Q3 report',
        commitment: { id: 'c-someone-elses' },
        steps: [],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects pairing an EXISTING project to an unknown commitment', async () => {
    const { svc } = build([{ id: 'c-work' }]);
    await expect(
      svc.update(OWNER, PID, { commitment: { id: 'nope' } } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets null through to unpair (there is nothing to validate)', async () => {
    const { svc, patched } = build([{ id: 'c-work' }]);
    await svc.update(OWNER, PID, { commitment: null } as never);
    expect(patched[0].commitment).toBeNull();
  });
});
