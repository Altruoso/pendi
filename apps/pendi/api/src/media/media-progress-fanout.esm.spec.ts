import { NotFoundException } from '@nestjs/common';
import type { TrackedMedia } from '@pendi/types';
import { MediaController } from './media.controller';

/**
 * That the episode-marking write path ASKS for the cue.
 *
 * `MediaComparisonFanoutService` is unit-tested next door, and every write path
 * inside `MediaComparisonsService` is pinned in its own spec — but this one is
 * not in that service at all. It is a controller in another module, and it is
 * the path that carries the feature: membership changes are rare, marking an
 * episode is the thing people do every night, and it is the only reason
 * `listByMedia` exists.
 *
 * Without this file the call is deletable with the whole api suite still green,
 * which is the exact hazard the fan-out spec names — a correct fan-out sitting
 * unused because nothing calls it, and no test of the fan-out alone can notice.
 * The tracker's mirror image pins its equivalent hook in four separate specs
 * (`tracker-write-hook.spec.ts`, `tracker-log.spec.ts`, `tracker-goal.spec.ts`,
 * `tracker-signal.spec.ts`) for the same reason.
 *
 * The controller is built by hand rather than through the Nest graph: the
 * question here is whether the method calls the collaborator, and the module
 * BINDING that supplies it is a different question, asked in
 * `media-fanout.wiring.esm.spec.ts` because `@Optional()` makes a missing
 * provider silent.
 */
const USER = 'u-1';

const row = (over: Partial<TrackedMedia> = {}): TrackedMedia =>
  ({
    id: 'tm-1',
    kind: 'series',
    provider: 'tmdb',
    externalId: '42',
    title: 'Dune',
    watchedEpisodes: [1, 2],
    meta: { episodes: 10 },
    ...over,
  }) as TrackedMedia;

function build(seed: TrackedMedia = row()) {
  let stored = seed;
  const mediaChanged = jest.fn();
  const trackedRepo = {
    listByUser: jest.fn(async () => [stored]),
    updateProgress: jest.fn(
      async (_uid: string, _id: string, patch: object) => {
        stored = { ...stored, ...patch };
        return stored;
      },
    ),
    setImage: jest.fn(async () => undefined),
    setOpenToCompany: jest.fn(async () => undefined),
  };
  const ctrl = new MediaController(
    {} as never,
    trackedRepo as never,
    {} as never,
    {} as never,
    // No linked pursuit: `mirrorToPursuit` returns at the first read, so the
    // ledger is never reached and the mark is the only write in play.
    { byMediaId: jest.fn(async () => null) } as never,
    { withCover: jest.fn(async (_uid: string, r: TrackedMedia) => r) } as never,
    {} as never,
    { mediaChanged } as never,
  );
  return { ctrl, mediaChanged, trackedRepo };
}

describe('marking an episode asks the comparisons for a cue', () => {
  it('names the person and the row that moved', async () => {
    const { ctrl, mediaChanged } = build();
    await ctrl.updateTracked('tm-1', { watchedEpisodes: [1, 2, 3] }, USER);
    // (userId, trackedMediaId) — the two halves `listByMedia` seeks on. The
    // user is not incidental: the fan-out re-checks that this row belongs to
    // them before it turns one person's progress into another person's.
    expect(mediaChanged).toHaveBeenCalledTimes(1);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('asks on the patch as a whole, not only when the episode count grew', async () => {
    // Completing, reopening and un-marking all move this person's position in
    // the shared view, so a cue that fired only on a bigger `watchedEpisodes`
    // would leave everyone else's view stale on three of the four moves.
    const { ctrl, mediaChanged } = build(
      row({ watchedEpisodes: [1, 2, 3, 4, 5] }),
    );
    await ctrl.updateTracked('tm-1', { completed: true }, USER);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');

    // …and a SHRINK, which is the case an "only when it grew" cue would miss
    // most visibly: everyone else would go on showing a position this person
    // has explicitly walked back.
    const back = build(row({ watchedEpisodes: [1, 2, 3, 4, 5] }));
    await back.ctrl.updateTracked('tm-1', { watchedEpisodes: [1] }, USER);
    expect(back.mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('asks only after the mark has actually landed', async () => {
    const { ctrl, mediaChanged, trackedRepo } = build();
    await ctrl.updateTracked('tm-1', { watchedEpisodes: [1, 2, 3] }, USER);
    // A cue announcing a position the database never took would have everyone
    // re-read and find nothing changed.
    expect(trackedRepo.updateProgress.mock.invocationCallOrder[0]).toBeLessThan(
      mediaChanged.mock.invocationCallOrder[0],
    );
  });

  it('asks for nothing when there was no such row to mark', async () => {
    const { ctrl, mediaChanged } = build();
    await expect(
      ctrl.updateTracked('tm-nope', { watchedEpisodes: [1, 2, 3] }, USER),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mediaChanged).not.toHaveBeenCalled();
  });
});
