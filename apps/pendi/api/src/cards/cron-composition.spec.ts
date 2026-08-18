import { RhythmNotificationsService } from '../rhythms/rhythm-notifications.service';
import { CardImageSweeper } from './cards.sweeper';

/**
 * Two hourly `@Cron`s arrived on the same day from two branches that could not
 * see each other: the `card_image` retention sweep and the rhythm-nudge sweep.
 * Each was proven in isolation by its own branch; neither could prove the pair.
 *
 * This file used to also assert that both jobs REGISTER — that a name collision
 * had not silently dropped one at boot. That assertion now lives in
 * `scheduler/cron-registration.ts`, which makes it for every `@Cron` in the app
 * rather than for this pair, and makes it against the running app at boot
 * rather than against a two-provider stand-in. Asserting it here as well would
 * leave two checks each looking like the general one.
 *
 * What remains is the risk that check cannot see: one job's failure becoming
 * the other's. Both sweeps swallow their own errors, so run the pair back to
 * back with one of them throwing from its repository and pin that the other
 * still completes its work.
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
