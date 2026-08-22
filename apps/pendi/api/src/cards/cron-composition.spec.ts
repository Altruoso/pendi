import { RhythmNotificationsService } from '../rhythms/rhythm-notifications.service';
import { CardImageSweeper } from './cards.sweeper';

/**
 * Both hourly sweeps swallow their own errors, and each was proven alone. The
 * risk neither proof can see is one job's failure becoming the other's, so the
 * pair runs back to back with one throwing from its repository.
 *
 * That both jobs REGISTER is `scheduler/cron-registration.ts`, which asserts it
 * for every `@Cron` in the app against the running boot.
 */
describe('the two hourly sweeps, composed', () => {
  const stub = <T>(v: T) => v as never;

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
