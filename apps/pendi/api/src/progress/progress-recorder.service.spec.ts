import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProgressRecorderService } from './progress-recorder.service';

/**
 * `POST /ledger/progress` must MOVE something the person can see.
 *
 * A row that only lands in `progress_event` leaves goal distance, quotas, the
 * finish push, the pace line and the day plan untouched — and because the
 * ledger's rule is "read one store, never sum both", every existing pursuit
 * surface reads `pursuit.log` and would not see it at all. Someone records
 * forty minutes and Pendi reports zero, which is a silent failure of the one
 * mechanism docs/WELLBEING_EVIDENCE.md §4.8 calls the strongest experimental
 * finding in the review (d⁺ = 0.40, 138 randomised experiments).
 *
 * So these tests are about WHO WRITES, not about the row that comes back.
 */
describe('ProgressRecorderService', () => {
  const USER = 'u1';

  function build(over: { pursuitUnit?: string } = {}) {
    const appended: Record<string, unknown>[] = [];
    const ledger = {
      // Stands in for the direct append — the path that must NOT be taken for a
      // subject whose log someone else owns.
      recordProgress: jest.fn(
        async (_u: string, req: Record<string, unknown>) => {
          const row = { id: `e${appended.length + 1}`, ...req, source: 'user' };
          appended.push(row);
          return row;
        },
      ),
      listProgress: jest.fn(async () => mirrored),
    };
    // What the owning service's own mirror leaves behind.
    let mirrored: Record<string, unknown>[] = [];
    const pursuitsSvc = {
      logProgress: jest.fn(async () => {
        mirrored = [
          {
            id: 'mirrored-1',
            at: new Date(Date.now() + 1000).toISOString(),
            subject: { kind: 'pursuit', id: 'pu1' },
            delta: 30,
            unit: 'minutes',
            source: 'user',
          },
        ];
        return {};
      }),
    };
    const projectsSvc = {
      logStep: jest.fn(async () => {
        mirrored = [
          {
            id: 'mirrored-2',
            at: new Date(Date.now() + 1000).toISOString(),
            subject: { kind: 'project-step', id: 's1' },
            delta: 45,
            unit: 'minutes',
            source: 'user',
          },
        ];
        return {};
      }),
    };
    const pursuits = {
      get: jest.fn(async (_u: string, id: string) =>
        id === 'pu1'
          ? { id: 'pu1', progress: { unit: over.pursuitUnit ?? 'minutes' } }
          : null,
      ),
    };
    const steps = {
      get: jest.fn(async (_u: string, id: string) =>
        id === 's1' ? { id: 's1', projectId: 'p1' } : null,
      ),
    };
    const svc = new ProgressRecorderService(
      ledger as never,
      pursuitsSvc as never,
      projectsSvc as never,
      pursuits as never,
      steps as never,
    );
    return { svc, ledger, pursuitsSvc, projectsSvc, appended };
  }

  it('routes a pursuit recording through the service that owns its log', async () => {
    const { svc, pursuitsSvc, ledger } = build();
    const out = await svc.record(USER, {
      subject: { kind: 'pursuit', id: 'pu1' },
      delta: 30,
      unit: 'minutes',
    } as never);
    expect(pursuitsSvc.logProgress).toHaveBeenCalledWith(
      USER,
      'pu1',
      { delta: 30 },
      'user',
    );
    // And exactly once — the owning service's mirror wrote the ledger row, so a
    // direct append here would double-count the same thirty minutes.
    expect(ledger.recordProgress).not.toHaveBeenCalled();
    expect(out.id).toBe('mirrored-1');
  });

  it('routes a step recording through the project service, resolving its project', async () => {
    const { svc, projectsSvc, ledger } = build();
    await svc.record(USER, {
      subject: { kind: 'project-step', id: 's1' },
      delta: 45,
      unit: 'minutes',
    } as never);
    expect(projectsSvc.logStep).toHaveBeenCalledWith(
      USER,
      'p1',
      's1',
      { deltaMin: 45 },
      'user',
    );
    expect(ledger.recordProgress).not.toHaveBeenCalled();
  });

  it('refuses a unit the pursuit does not count in, rather than converting', async () => {
    // `minPerUnit` is optional, so a conversion is not always possible — and a
    // silent one lands 30 "minutes" as 30 episodes.
    const { svc, pursuitsSvc } = build({ pursuitUnit: 'episodes' });
    await expect(
      svc.record(USER, {
        subject: { kind: 'pursuit', id: 'pu1' },
        delta: 30,
        unit: 'minutes',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(pursuitsSvc.logProgress).not.toHaveBeenCalled();
  });

  it('appends directly for the two subjects that have no owning log', async () => {
    const { svc, ledger } = build();
    // A project-level note: project minutes have never moved `remainingMin` —
    // only steps carry effort — so the ledger is the record, not a duplicate.
    await svc.record(USER, {
      subject: { kind: 'project', id: 'p1' },
      delta: 15,
      unit: 'minutes',
    } as never);
    await svc.record(USER, {
      subject: { kind: 'todo', id: 't1' },
      delta: 1,
      unit: 'minutes',
    } as never);
    expect(ledger.recordProgress).toHaveBeenCalledTimes(2);
  });

  it('404s a subject that is not theirs before writing anything', async () => {
    const { svc, pursuitsSvc } = build();
    await expect(
      svc.record(USER, {
        subject: { kind: 'pursuit', id: 'someone-elses' },
        delta: 5,
        unit: 'minutes',
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(pursuitsSvc.logProgress).not.toHaveBeenCalled();
  });
});
