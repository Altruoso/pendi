import { ProjectsService } from './projects.service';
import type { Project, ProjectStep } from '@pendi/types';

/** What a captured `notifyUsers` call looks like, so assertions on the data
 *  bag stay typed rather than sinking to `never`. */
type PushCall = {
  ids: string[];
  payload: {
    title: string;
    body: string;
    data: Record<string, string | undefined>;
  };
  category: string;
};
/**
 * Project notices. The debt this replaces was real: these rode the `messages`
 * category with the `message` kind and no `projectId`, so muting DMs silently
 * killed project hand-offs and a tap dead-ended on the app shell.
 */
describe('ProjectsService project notices', () => {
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

  function build(currentStep = step()) {
    const calls: PushCall[] = [];
    const notifications = {
      notifyUsers: jest.fn(async (ids, payload, category) => {
        calls.push({ ids, payload, category });
      }),
    };
    const projects = {
      get: jest.fn(async (userId: string, id: string) =>
        userId === OWNER && id === PID ? project : null,
      ),
      update: jest.fn(async () => project),
    };
    const steps = {
      get: jest.fn(async () => currentStep),
      listByProject: jest.fn(async () => [currentStep]),
      patch: jest.fn(async (_u: string, _sid: string, data: object) => ({
        ...currentStep,
        ...data,
      })),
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
      upsert: jest.fn(async () => undefined),
    };
    const userResolver = {
      resolve: jest.fn(
        async (ids: string[]) =>
          new Map(ids.map((id) => [id, { id, name: 'Priya' }])),
      ),
    };
    const svc = new ProjectsService(
      projects as never,
      steps as never,
      members as never,
      { get: jest.fn(async () => null) } as never, // profiles
      { between: jest.fn(async () => ({ status: 'accepted' })) } as never,
      userResolver as never,
      { removeByProject: jest.fn(async () => undefined) } as never, // cadences
      {
        removeForSubject: jest.fn(async () => undefined),
        releaseSubject: jest.fn(async () => undefined),
        mirror: jest.fn(async () => undefined),
      } as never, // ledger
      { removeForTarget: jest.fn(async () => undefined) } as never, // timeSlices
      undefined, // realtime
      notifications as never,
    );
    return { svc, calls, members, steps };
  }

  /** Wait out the fire-and-forget `void this.push...` on the send paths. */
  const settle = () => new Promise((r) => setImmediate(r));

  it('sends a hand-off under the projects category with a projectId', async () => {
    const { svc, calls } = build();
    await svc.assignStep(OWNER, PID, 'step-1', { assignee: MEMBER } as never);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual([MEMBER]);
    expect(calls[0].category).toBe('projects');
    expect(calls[0].payload.data.kind).toBe('project');
    // Without this the tap had nowhere to land.
    expect(calls[0].payload.data.projectId).toBe(PID);
    expect(calls[0].payload.data.collapseKey).toBe(`project-${PID}`);
  });

  it('tells the owner when someone picks a step up themselves', async () => {
    const { svc, calls } = build();
    await svc.assignStep(MEMBER, PID, 'step-1', { assignee: MEMBER } as never);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual([OWNER]);
    expect(calls[0].category).toBe('projects');
  });

  it('does not notify the owner about the owner picking up their own step', async () => {
    // Otherwise the owner pages themselves every time they take a task.
    const { svc, calls } = build();
    await svc.assignStep(OWNER, PID, 'step-1', { assignee: OWNER } as never);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('sends nothing when a step is unassigned', async () => {
    const { svc, calls } = build();
    await svc.assignStep(OWNER, PID, 'step-1', { assignee: null } as never);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('records who did the handing, so the answer can reach them', async () => {
    // Assignment is collaborative: without this the proposer is unknowable and
    // every answer defaults to the owner.
    // MEMBER hands the step to the OWNER: the proposer is MEMBER, not the owner.
    const { svc, steps } = build();
    await svc.assignStep(MEMBER, PID, 'step-1', { assignee: OWNER } as never);
    expect(steps.patch.mock.calls[0][2]).toMatchObject({ assignedBy: MEMBER });
  });

  it('records nobody as the proposer on self-pickup', async () => {
    const { svc, steps } = build();
    await svc.assignStep(MEMBER, PID, 'step-1', { assignee: MEMBER } as never);
    expect(steps.patch.mock.calls[0][2]).toMatchObject({ assignedBy: null });
  });

  it('tells the PROPOSER a hand-off was accepted, not just the owner', async () => {
    // Member B hands a step to member C: B is the one waiting on the answer.
    const { svc, calls } = build(
      step({
        assignee: MEMBER,
        assigneeStatus: 'proposed',
        assignedBy: 'proposer-1',
      }),
    );
    await svc.acceptHandoff(MEMBER, PID, 'step-1');
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual(['proposer-1']);
    expect(calls[0].payload.data.kind).toBe('project');
  });

  it('falls back to the owner on a legacy step with no proposer', async () => {
    const { svc, calls } = build(
      step({ assignee: MEMBER, assigneeStatus: 'proposed' }),
    );
    await svc.acceptHandoff(MEMBER, PID, 'step-1');
    await settle();
    expect(calls[0].ids).toEqual([OWNER]);
  });

  it('tells the owner a hand-off was declined, warmly', async () => {
    const { svc, calls } = build(
      step({ assignee: MEMBER, assigneeStatus: 'proposed' }),
    );
    await svc.declineHandoff(MEMBER, PID, 'step-1');
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual([OWNER]);
    // No blame, no chasing: the step simply returns to the pool.
    expect(String(calls[0].payload.body)).toContain('back in the pool');
  });

  it('pushes only the freshly invited on addMembers', async () => {
    const { svc, calls, members } = build();
    // MEMBER already has a row; only the new person is invited.
    await svc.addMembers(OWNER, PID, {
      userIds: [MEMBER, 'newbie'],
    } as never);
    await settle();
    expect(members.upsert).toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual(['newbie']);
    expect(calls[0].category).toBe('projects');
    expect(calls[0].payload.data.projectId).toBe(PID);
  });
});
