import { type INestApplication, Injectable, Scope } from '@nestjs/common';
import {
  Cron,
  CronExpression,
  ScheduleModule,
  SchedulerRegistry,
} from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { assertEveryCronRegistered, declaredCrons } from './cron-registration';

/** Two cron jobs and one ordinary method, none of them named. */
@Injectable()
class UnnamedSweeps {
  @Cron(CronExpression.EVERY_HOUR)
  hourly(): void {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  nightly(): void {}

  notAJob(): void {}
}

/** One cron job, named. */
@Injectable()
class NamedSweep {
  @Cron(CronExpression.EVERY_HOUR, { name: 'sweep' })
  hourly(): void {}
}

/** A second job that reaches for the same obvious name. */
@Injectable()
class RivalSweep {
  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'sweep' })
  nightly(): void {}
}

/**
 * A `@Cron` the library will NOT mount. `ScheduleExplorer` warns and registers
 * nothing for a provider whose dependency tree is not static, so this class
 * declares a decorator that never becomes a job.
 */
@Injectable({ scope: Scope.REQUEST })
class RequestScopedSweep {
  @Cron(CronExpression.EVERY_HOUR)
  hourly(): void {}
}

async function boot(
  ...providers: Array<new (...args: never[]) => object>
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ScheduleModule.forRoot()],
    providers,
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('cron registration', () => {
  it('sees a @Cron on every decorated method and nothing else', async () => {
    const app = await boot(UnnamedSweeps, NamedSweep);
    try {
      expect(
        declaredCrons(app)
          ?.map((cron) => cron.site)
          .sort(),
      ).toEqual([
        'NamedSweep.hourly',
        'UnnamedSweeps.hourly',
        'UnnamedSweeps.nightly',
      ]);
    } finally {
      await app.close();
    }
  });

  it('passes when every declared job reached the scheduler', async () => {
    const app = await boot(UnnamedSweeps, NamedSweep);
    try {
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(3);
      expect(() => assertEveryCronRegistered(app)).not.toThrow();
    } finally {
      await app.close();
    }
  });

  it('ignores a @Cron the library declines to mount, and still boots', async () => {
    // A request-scoped provider is not a lost job — the explorer never offered
    // it to the scheduler. Counting it would make this check refuse a boot that
    // is correct, with a message pointing at nothing.
    const app = await boot(UnnamedSweeps, RequestScopedSweep);
    try {
      expect(
        declaredCrons(app)
          ?.map((cron) => cron.site)
          .sort(),
      ).toEqual(['UnnamedSweeps.hourly', 'UnnamedSweeps.nightly']);
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(2);
      expect(() => assertEveryCronRegistered(app)).not.toThrow();
    } finally {
      await app.close();
    }
  });

  it('fails when two jobs share a name, naming both sites and the fix', async () => {
    const app = await boot(NamedSweep, RivalSweep);
    try {
      // Two declarations, one surviving job: the loss this guard exists for.
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(1);

      let thrown: unknown;
      try {
        assertEveryCronRegistered(app);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      const message = (thrown as Error).message;
      // What is wrong, and by how much.
      expect(message).toContain('2 @Cron methods');
      expect(message).toContain('only 1 of them became jobs');
      // Which two, and under what name.
      expect(message).toContain("'sweep'");
      expect(message).toContain('NamedSweep.hourly');
      expect(message).toContain('RivalSweep.nightly');
      // What it costs, and what to do about it.
      expect(message).toContain('would never have run');
      expect(message).toContain('a different name:');
    } finally {
      await app.close();
    }
  });
});
