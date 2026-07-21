import { BadRequestException } from '@nestjs/common';
import { LedgerService } from './ledger.service';

/**
 * The ledger (issue #180). Two things matter here beyond plain CRUD, and both
 * are promises the product makes elsewhere:
 *
 * - **Provenance is stamped, never accepted.** `CreateAchievementRequest` and
 *   `RecordProgressRequest` omit `source`; docs/GOALS.md promises auto-detected
 *   progress is offered and only recorded on confirmation, and `source` is what
 *   makes that auditable. A payload that could set it turns the audit into a
 *   fiction — so a payload carrying one must not reach the row.
 * - **Rows carry `user` and the flat `subjectId` mirror.** Without the first
 *   they survive account deletion; without the second every per-subject read
 *   scans the user's whole history on the one table that has no cap.
 */
describe('LedgerService', () => {
  const USER = 'u1';

  function build() {
    const achievementRows: Record<string, unknown>[] = [];
    const progressRows: Record<string, unknown>[] = [];
    const achievements = {
      createFor: jest.fn(async (userId: string, a: Record<string, unknown>) => {
        const row = {
          id: `a${achievementRows.length + 1}`,
          ...a,
          user: userId,
          subjectId: (a.subject as { id: string }).id,
        };
        achievementRows.push(row);
        return row;
      }),
      patch: jest.fn(
        async (_u: string, id: string, data: Record<string, unknown>) => ({
          id,
          ...data,
        }),
      ),
      remove: jest.fn(async () => undefined),
      listByUser: jest.fn(async () => achievementRows),
      listBySubject: jest.fn(async () => achievementRows),
      removeBySubject: jest.fn(async () => undefined),
    };
    const progress = {
      appendFor: jest.fn(async (userId: string, e: Record<string, unknown>) => {
        const row = {
          id: `e${progressRows.length + 1}`,
          ...e,
          user: userId,
          subjectId: (e.subject as { id: string }).id,
        };
        progressRows.push(row);
        return row;
      }),
      listBySubject: jest.fn(async () => progressRows),
      listByUser: jest.fn(async () => progressRows),
      removeBySubject: jest.fn(async () => undefined),
    };
    const pursuits = {
      get: jest.fn(async (_u: string, id: string) =>
        id === 'pu1' ? { id: 'pu1' } : null,
      ),
    };
    const projects = { get: jest.fn(async () => null) };
    const steps = { get: jest.fn(async () => null) };
    const todos = { listByUser: jest.fn(async () => []) };
    const svc = new LedgerService(
      achievements as never,
      progress as never,
      pursuits as never,
      projects as never,
      steps as never,
      todos as never,
    );
    return { svc, achievementRows, progressRows, progress };
  }

  const SUBJECT = { kind: 'pursuit' as const, id: 'pu1' };

  it('stamps an achievement as the user’s own, whatever the caller sent', async () => {
    const { svc, achievementRows } = build();
    await svc.createAchievement(USER, {
      subject: SUBJECT,
      title: 'Finished the second movement',
      completedAt: '2026-07-20T10:00:00.000Z',
      // A caller trying to forge provenance. The DTO drops it; the service
      // overwrites it either way.
      source: 'llm',
    } as never);
    expect(achievementRows[0].source).toBe('user');
    expect(achievementRows[0].user).toBe(USER);
    expect(achievementRows[0].subjectId).toBe('pu1');
  });

  it('stamps progress as the user’s from the REST door, and only the internal call can say otherwise', async () => {
    const { svc, progressRows } = build();
    await svc.recordProgress(USER, {
      subject: SUBJECT,
      delta: 30,
      unit: 'minutes',
      source: 'user',
    } as never);
    expect(progressRows[0].source).toBe('user');
    // The mirroring call sites are the only place a non-user source comes from.
    await svc.recordProgress(
      USER,
      { subject: SUBJECT, delta: 1, unit: 'episodes' } as never,
      'media-sync',
    );
    expect(progressRows[1].source).toBe('media-sync');
  });

  it('defaults `at` to now when the caller only says "I did this"', async () => {
    const { svc, progressRows } = build();
    await svc.recordProgress(USER, {
      subject: SUBJECT,
      delta: 2,
      unit: 'hours',
    } as never);
    expect(typeof progressRows[0].at).toBe('string');
  });

  it('refuses a subject that is not theirs', async () => {
    const { svc } = build();
    await expect(
      svc.recordProgress(USER, {
        subject: { kind: 'project', id: 'someone-elses' },
        delta: 10,
        unit: 'minutes',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('mirroring never throws — a ledger row records a change, it never gates one', async () => {
    const { svc, progress } = build();
    progress.appendFor.mockRejectedValueOnce(
      new Error('surreal is having a day'),
    );
    await expect(
      svc.mirror(USER, {
        at: '2026-07-20T10:00:00.000Z',
        subject: SUBJECT,
        delta: 5,
        unit: 'minutes',
        source: 'user',
      } as never),
    ).resolves.toBeUndefined();
  });
});
