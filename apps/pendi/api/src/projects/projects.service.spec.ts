import { ForbiddenException } from '@nestjs/common';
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
      undefined,
      undefined,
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
