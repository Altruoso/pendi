import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import {
  CardImageRepository,
  DeviceTokenRepository,
  ProfileRepository,
  RhythmRepository,
} from '@pendi/data';
import { CardImageSweeper } from './cards.sweeper';
import { RhythmNotificationsService } from '../rhythms/rhythm-notifications.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CacheService } from '../cache/cache.service';

/**
 * Two hourly `@Cron`s arrived on the same day from two branches that could not
 * see each other: the `card_image` retention sweep and the rhythm-nudge sweep.
 * Each was proven in isolation by its own branch; neither could prove the pair.
 *
 * What is actually at risk when two jobs land together is REGISTRATION, not
 * behavior. `@nestjs/schedule` keys its cron table by name and a second job
 * registering under a name already present overwrites the first — silently, at
 * boot, with no error anybody would see. Both jobs here decline to name
 * themselves, so each takes a fresh `crypto.randomUUID()` and the collision
 * cannot happen; that is a property of how they are DECLARED, and this pins it
 * so a later edit adding a tidy explicit `name:` to one of them has to notice
 * the other. The count is the assertion: two providers, two live jobs.
 *
 * The second risk is that one job's failure becomes the other's. Both swallow;
 * the third case runs the pair back to back with one of them throwing from its
 * repository, and pins that the other still completes its work.
 */
describe('the two hourly sweeps, composed', () => {
  const cardRows = { deleteExpired: jest.fn(async () => undefined) };
  const stub = <T>(v: T) => v as never;

  async function boot() {
    const moduleRef = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        CardImageSweeper,
        RhythmNotificationsService,
        { provide: CardImageRepository, useValue: cardRows },
        { provide: RhythmRepository, useValue: { listByUser: jest.fn() } },
        { provide: ProfileRepository, useValue: { get: jest.fn() } },
        {
          provide: DeviceTokenRepository,
          useValue: {
            usersWithDevices: jest.fn(async () => []),
            timezonesForUsers: jest.fn(),
          },
        },
        {
          provide: NotificationsService,
          useValue: { getPrefsForUsers: jest.fn(), notifyUser: jest.fn() },
        },
        {
          provide: CacheService,
          useValue: {
            setNx: jest.fn(async () => true),
            del: jest.fn(async () => undefined),
          },
        },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    return app;
  }

  it('registers both jobs, so neither silently replaced the other', async () => {
    const app = await boot();
    try {
      const jobs = app.get(SchedulerRegistry).getCronJobs();
      // Two providers each declaring one @Cron. If a name collision had
      // overwritten one, this map would hold a single entry and the feature
      // whose job lost the race would never run in production.
      expect(jobs.size).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('lets the card sweep finish even when the rhythm sweep throws', async () => {
    const rhythms = new RhythmNotificationsService(
      stub({}),
      stub({}),
      stub({
        usersWithDevices: async () => {
          throw new Error('device tokens unavailable');
        },
      }),
      stub({}),
      stub({ setNx: async () => true, del: async () => undefined }),
    );
    const rows = { deleteExpired: jest.fn(async () => undefined) };
    const cards = new CardImageSweeper(stub(rows));

    await expect(rhythms.sweep()).resolves.toBeUndefined();
    await cards.sweepExpired();

    expect(rows.deleteExpired).toHaveBeenCalledTimes(1);
  });
});
