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
  providers: Array<new (...args: never[]) => object>,
  options?: { cronJobs: boolean },
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ScheduleModule.forRoot(options)],
    providers,
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

/**
 * Enough of a `CronJob` for the registry, which wraps `fireOnTick` when a job
 * is added and calls `stop()` when the app closes. `cron` is a transitive
 * dependency of `@nestjs/schedule` and not one this package declares, so the
 * real class is not importable here.
 */
const handWrittenJob = () =>
  ({ fireOnTick: () => {}, stop: () => {} }) as never;

/** The message a thrown assertion carried, or `undefined` if it did not throw. */
function messageFrom(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

describe('cron registration', () => {
  it('sees a @Cron on every decorated method and nothing else', async () => {
    const app = await boot([UnnamedSweeps, NamedSweep]);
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
    const app = await boot([UnnamedSweeps, NamedSweep]);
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
    const app = await boot([UnnamedSweeps, RequestScopedSweep]);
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
    const app = await boot([NamedSweep, RivalSweep]);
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
      expect(message).toContain('2 @Cron methods declared');
      // The survivor is singular, and this is the likeliest rendering there is.
      expect(message).toContain('only 1 became a job');
      // Which two, and under what name.
      expect(message).toContain("'sweep'");
      expect(message).toContain('NamedSweep.hourly');
      expect(message).toContain('RivalSweep.nightly');
      // What it costs, and what to do about it.
      expect(message).toContain('would never have run');
      expect(message).toContain('a different name');
    } finally {
      await app.close();
    }
  });

  // The two branches below were the ones nobody had rendered, which is how the
  // same plural defect reached them three separate times. They are pinned now.

  it('fails when jobs are lost to something other than a name', async () => {
    // `cronJobs: false` mounts nothing at all. One declaration, no jobs, and no
    // duplicate name to blame — the branch that has to offer another cause.
    const app = await boot([NamedSweep], { cronJobs: false });
    try {
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(0);

      const message = messageFrom(() => assertEveryCronRegistered(app));
      expect(message).toContain('1 @Cron method declared');
      // Zero takes the plural. One does not; the branch above covers that.
      expect(message).toContain('only 0 became jobs');
      expect(message).toContain('cronJobs: false');
      expect(message).toContain('deleteCronJob');
    } finally {
      await app.close();
    }
  });

  it('fails when the scheduler holds a job no decorator declared', async () => {
    const app = await boot([NamedSweep]);
    try {
      app.get(SchedulerRegistry).addCronJob('by-hand', handWrittenJob());
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(2);

      const message = messageFrom(() => assertEveryCronRegistered(app));
      expect(message).toContain('2 cron jobs');
      expect(message).toContain('1 @Cron method this app declares');
      expect(message).toContain('SchedulerRegistry.addCronJob');
      expect(message).toContain('Declared: NamedSweep.hourly.');
    } finally {
      await app.close();
    }
  });

  it('names no declarations rather than an empty list, when there are none', async () => {
    // The only branch that can reach zero declared. `Declared: .` is the same
    // tell as a mismatched plural, in the same message.
    const app = await boot([]);
    try {
      app.get(SchedulerRegistry).addCronJob('by-hand', handWrittenJob());

      const message = messageFrom(() => assertEveryCronRegistered(app));
      expect(message).toContain('1 cron job, more than the 0 @Cron methods');
      expect(message).not.toContain('Declared:');
    } finally {
      await app.close();
    }
  });
});
