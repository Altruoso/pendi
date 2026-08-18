import { NotFoundException } from '@nestjs/common';
import { LLM_TOOLS } from '@pendi/agent';
import type { TrackedMedia } from '@pendi/types';
import { MediaController } from './media.controller';
import { TrackedMediaService } from './tracked-media.service';

/**
 * That the write paths which move somebody's position ASK for the cue —
 * marking an episode, and untracking the copy the mark was on — through BOTH
 * doors onto them: the app's own controller and a chat turn.
 *
 * `MediaComparisonFanoutService` is unit-tested next door, and every write path
 * inside `MediaComparisonsService` is pinned in its own spec — but these are
 * not in that service at all. They are `TrackedMediaService` in another module,
 * and the marking one carries the feature: membership changes are rare, marking
 * an episode is the thing people do every night, and it is the only reason
 * `listByMedia` exists.
 *
 * Without this file the call is deletable with the whole api suite still green,
 * which is the exact hazard the fan-out spec names — a correct fan-out sitting
 * unused because nothing calls it, and no test of the fan-out alone can notice.
 * The tracker's mirror image pins its equivalent hook in four separate specs
 * (`tracker-write-hook.spec.ts`, `tracker-log.spec.ts`, `tracker-goal.spec.ts`,
 * `tracker-signal.spec.ts`) for the same reason.
 *
 * **The chat cases are here rather than in `@pendi/agent` because the thing
 * being asked about is the SERVICE.** The tools call `ctx.trackedMedia`, and
 * whether that announces is a fact about the object bound to that port, not
 * about the tool — which is precisely how both tools came to write straight
 * through the repository and tell nobody. They run the real
 * `TrackedMediaService` over the same fake repository the controller cases use,
 * and they are resolved out of the shipped `LLM_TOOLS` registry rather than
 * imported by name, so a tool dropped from the registry cannot pass here.
 *
 * The controller is built by hand rather than through the Nest graph: the
 * question here is whether the write path calls the collaborator, and the module
 * BINDING that supplies it is a different question, asked in
 * `media-fanout.wiring.esm.spec.ts` because `@Optional()` makes a missing
 * provider silent.
 */
const USER = 'u-1';

const row = (over: Partial<TrackedMedia> = {}): TrackedMedia =>
  ({
    id: 'tm-1',
    kind: 'tv',
    provider: 'tmdb',
    externalId: '42',
    title: 'Dune',
    watchedEpisodes: [1, 2],
    meta: { episodes: 10 },
    ...over,
  }) as TrackedMedia;

/** `misses` is the write that matched nothing after the row read fine — a lost
 *  race with a delete, which the controller turns into a 404. */
function build(seed: TrackedMedia = row(), opts: { misses?: boolean } = {}) {
  let stored = seed;
  const mediaChanged = jest.fn();
  const trackedRepo = {
    listByUser: jest.fn(async () => [stored]),
    updateProgress: jest.fn(
      async (_uid: string, _id: string, patch: object) => {
        if (opts.misses) return null;
        stored = { ...stored, ...patch };
        return stored;
      },
    ),
    setImage: jest.fn(async () => undefined),
    setOpenToCompany: jest.fn(async () => undefined),
    untrack: jest.fn(async () => undefined),
  };
  const trackedMedia = new TrackedMediaService(
    trackedRepo as never,
    {
      mediaChanged,
    } as never,
  );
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
    trackedMedia,
  );
  return { ctrl, trackedMedia, mediaChanged, trackedRepo };
}

/** The tool as the loop would reach it — out of the shipped registry, so a tool
 *  that stops being registered fails here rather than passing in isolation. */
const toolNamed = (name: string) => {
  const found = LLM_TOOLS.find((t) => t.declaration.name === name);
  if (!found) throw new Error(`${name} is not in LLM_TOOLS`);
  return found;
};

/** The slice of a chat turn's `ToolCtx` these two tools touch. `trackedMedia` is
 *  the port under test; `pursuits` is only read so `mark_watched` can look for a
 *  linked one, and answers that there is none. */
const chatCtx = (trackedMedia: TrackedMediaService) =>
  ({
    userId: USER,
    trackedMedia,
    pursuits: {
      list: jest.fn(async () => []),
      update: jest.fn(async () => undefined),
    },
    clock: { localTime: '2026-08-10T20:00:00' },
  }) as never;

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

  it('asks only after the mark has been issued', async () => {
    const { ctrl, mediaChanged, trackedRepo } = build();
    await ctrl.updateTracked('tm-1', { watchedEpisodes: [1, 2, 3] }, USER);
    // Ordering and nothing more: the cue follows the write instead of racing
    // ahead of it. That it also follows the write's SUCCESS is the next test —
    // this assertion on its own still passes with the cue lifted above the
    // `!updated` guard.
    expect(trackedRepo.updateProgress.mock.invocationCallOrder[0]).toBeLessThan(
      mediaChanged.mock.invocationCallOrder[0],
    );
  });

  it('asks for nothing when the mark came back empty', async () => {
    // The row read fine and the write still matched nothing — a delete landing
    // in between. A cue here would announce a position the database never took,
    // and this is a different guard from the one below: this path has already
    // called `updateProgress` by the time it throws.
    const { ctrl, mediaChanged, trackedRepo } = build(row(), { misses: true });
    await expect(
      ctrl.updateTracked('tm-1', { watchedEpisodes: [1, 2, 3] }, USER),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(trackedRepo.updateProgress).toHaveBeenCalledTimes(1);
    expect(mediaChanged).not.toHaveBeenCalled();
  });

  it('asks for nothing when there was no such row to mark', async () => {
    const { ctrl, mediaChanged } = build();
    await expect(
      ctrl.updateTracked('tm-nope', { watchedEpisodes: [1, 2, 3] }, USER),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mediaChanged).not.toHaveBeenCalled();
  });
});

describe('untracking the copy asks for one too', () => {
  it('names the person whose position just went nowhere', async () => {
    const { ctrl, mediaChanged, trackedRepo } = build();
    await ctrl.untrack('tm-1', USER);
    expect(trackedRepo.untrack).toHaveBeenCalledWith(USER, 'tm-1');
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
    // After the delete, not before it: this cue makes its audience re-read, and
    // a re-read that beats the delete would find the row still there and cache
    // the position this call exists to retire.
    expect(trackedRepo.untrack.mock.invocationCallOrder[0]).toBeLessThan(
      mediaChanged.mock.invocationCallOrder[0],
    );
  });
});

describe('the same two moves made in chat ask for the same cue', () => {
  it('marks an episode through the port and announces it', async () => {
    const { trackedMedia, mediaChanged, trackedRepo } = build();
    const out = await toolNamed('mark_watched').run(chatCtx(trackedMedia), {
      mediaId: 'tm-1',
      episodes: [3],
      // Without this the tool previews and saves nothing, so the cue would be
      // right to stay quiet — the committed call is the one under test.
      confirm: true,
    });
    expect((out.result as { ok: boolean }).ok).toBe(true);
    expect(trackedRepo.updateProgress).toHaveBeenCalledTimes(1);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('stays quiet for a mark the person has not confirmed yet', async () => {
    // A preview writes nothing, so there is no position to announce. This is
    // the pair to the case above: together they say the cue follows the WRITE
    // and not the tool call.
    const { trackedMedia, mediaChanged, trackedRepo } = build();
    await toolNamed('mark_watched').run(chatCtx(trackedMedia), {
      mediaId: 'tm-1',
      episodes: [3],
    });
    expect(trackedRepo.updateProgress).not.toHaveBeenCalled();
    expect(mediaChanged).not.toHaveBeenCalled();
  });

  it('untracks through the port and announces that too', async () => {
    const { trackedMedia, mediaChanged, trackedRepo } = build();
    await toolNamed('untrack_media').run(chatCtx(trackedMedia), {
      mediaId: 'tm-1',
      confirm: true,
    });
    expect(trackedRepo.untrack).toHaveBeenCalledWith(USER, 'tm-1');
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });
});
