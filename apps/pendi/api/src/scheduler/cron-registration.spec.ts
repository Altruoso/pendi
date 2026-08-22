import { type INestApplication, Injectable, Scope } from '@nestjs/common';
import {
  Cron,
  CronExpression,
  ScheduleModule,
  SchedulerRegistry,
} from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { assertEveryCronRegistered, declaredCrons } from './cron-registration';

@Injectable()
class UnnamedSweeps {
  @Cron(CronExpression.EVERY_HOUR)
  hourly(): void {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  nightly(): void {}

  notAJob(): void {}
}

@Injectable()
class NamedSweep {
  @Cron(CronExpression.EVERY_HOUR, { name: 'sweep' })
  hourly(): void {}
}

/** Reaches for the same name as {@link NamedSweep}. */
@Injectable()
class RivalSweep {
  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'sweep' })
  nightly(): void {}
}

/**
 * A `@Cron` the library will NOT mount: `ScheduleExplorer` registers nothing for
 * a provider whose dependency tree is not static.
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
 * Enough of a `CronJob` for the registry, which wraps `fireOnTick` on add and
 * calls `stop()` on close. `cron` is a transitive dependency of
 * `@nestjs/schedule`, so the real class is not importable here.
 */
const handWrittenJob = () =>
  ({ fireOnTick: () => {}, stop: () => {} }) as never;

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
    // A request-scoped provider is not a LOST job: counting it would refuse a
    // correct boot, with a message pointing at nothing.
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
      // Two declarations, one surviving job — the loss this guard exists for.
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(1);

      let thrown: unknown;
      try {
        assertEveryCronRegistered(app);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      const message = (thrown as Error).message;
      expect(message).toContain('2 @Cron methods declared');
      expect(message).toContain('only 1 became a job');
      expect(message).toContain("'sweep'");
      expect(message).toContain('NamedSweep.hourly');
      expect(message).toContain('RivalSweep.nightly');
      expect(message).toContain('would never have run');
      expect(message).toContain('a different name');
    } finally {
      await app.close();
    }
  });

  it('fails when jobs are lost to something other than a name', async () => {
    // `cronJobs: false` mounts nothing at all: one declaration, no jobs, and no
    // duplicate name to blame, so the message must offer another cause.
    const app = await boot([NamedSweep], { cronJobs: false });
    try {
      expect(app.get(SchedulerRegistry).getCronJobs().size).toBe(0);

      const message = messageFrom(() => assertEveryCronRegistered(app));
      expect(message).toContain('1 @Cron method declared');
      // Zero takes the plural; one does not, which the branch above covers.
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
    // The only branch that can reach zero declared, where `Declared: .` would
    // read as badly as a mismatched plural.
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
