import { CardImageSweeper } from './cards.sweeper';

/**
 * The sweeper is RETENTION, not access control: `CardsService.renderById` refuses
 * an expired card whether or not this ever runs. What these pin is that it runs
 * at all — with no caller, a `watching` row naming other people and their
 * positions outlives its own URL indefinitely.
 */
describe('the expired-card sweep', () => {
  it('deletes by a cutoff of now, so a live card is never in range', async () => {
    const rows = {
      deleteExpired: jest.fn(async (_nowIso: string) => undefined),
    };
    const before = Date.now();
    await new CardImageSweeper(rows as never).sweepExpired();
    const after = Date.now();

    expect(rows.deleteExpired).toHaveBeenCalledTimes(1);
    const cutoff = Date.parse(rows.deleteExpired.mock.calls[0]?.[0] as string);
    expect(cutoff).toBeGreaterThanOrEqual(before);
    expect(cutoff).toBeLessThanOrEqual(after);
  });

  it('swallows a database failure rather than taking the schedule down', async () => {
    const rows = {
      deleteExpired: jest.fn(async () => {
        throw new Error('surreal is having a moment');
      }),
    };
    await expect(
      new CardImageSweeper(rows as never).sweepExpired(),
    ).resolves.toBeUndefined();
  });
});
