import { NotFoundException } from '@nestjs/common';
import { LLM_TOOLS } from '@pendi/agent';
import type { TrackedMedia } from '@pendi/types';
import { MediaController } from './media.controller';
import { TrackedMediaService } from './tracked-media.service';

/**
 * That the writes which move somebody's position ask for the cue, through BOTH
 * doors onto them: the app's controller and a chat turn.
 *
 * The chat cases belong here rather than in `@pendi/agent` because the thing
 * asked about is the SERVICE — the tools call `ctx.trackedMedia`, and whether
 * that announces is a fact about the object bound to the port, not about the
 * tool. They run the real `TrackedMediaService` over the controller cases' own
 * fake repository.
 *
 * The controller is built by hand rather than through the Nest graph. Whether
 * the MODULE supplies the collaborator at all is a separate question, asked in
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
    // No linked pursuit, so `mirrorToPursuit` returns at its first read and the
    // mark is the only write in play.
    { byMediaId: jest.fn(async () => null) } as never,
    { withCover: jest.fn(async (_uid: string, r: TrackedMedia) => r) } as never,
    {} as never,
    trackedMedia,
  );
  return { ctrl, trackedMedia, mediaChanged, trackedRepo };
}

/** Out of the SHIPPED registry, so a tool that stops being registered fails here
 *  rather than passing in isolation. */
const toolNamed = (name: string) => {
  const found = LLM_TOOLS.find((t) => t.declaration.name === name);
  if (!found) throw new Error(`${name} is not in LLM_TOOLS`);
  return found;
};

/** `trackedMedia` is the port under test; `pursuits` is read only so
 *  `mark_watched` can look for a linked one, and answers that there is none. */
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
    // The user is not incidental: the fan-out re-checks that the row belongs to
    // them before turning one person's progress into another person's.
    expect(mediaChanged).toHaveBeenCalledTimes(1);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('asks on the patch as a whole, not only when the episode count grew', async () => {
    // Completing, reopening and un-marking all move this person's position in
    // the shared view.
    const { ctrl, mediaChanged } = build(
      row({ watchedEpisodes: [1, 2, 3, 4, 5] }),
    );
    await ctrl.updateTracked('tm-1', { completed: true }, USER);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');

    // …and a SHRINK, where everyone else would otherwise go on showing a
    // position this person has explicitly walked back.
    const back = build(row({ watchedEpisodes: [1, 2, 3, 4, 5] }));
    await back.ctrl.updateTracked('tm-1', { watchedEpisodes: [1] }, USER);
    expect(back.mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('asks only after the mark has been issued', async () => {
    const { ctrl, mediaChanged, trackedRepo } = build();
    await ctrl.updateTracked('tm-1', { watchedEpisodes: [1, 2, 3] }, USER);
    // Ordering and nothing more. This still passes with the cue lifted above
    // the `!updated` guard; that it follows the write's SUCCESS is the next
    // test.
    expect(trackedRepo.updateProgress.mock.invocationCallOrder[0]).toBeLessThan(
      mediaChanged.mock.invocationCallOrder[0],
    );
  });

  it('asks for nothing when the mark came back empty', async () => {
    // A delete landing between the read and the write. A different guard from
    // the one below, which never reaches `updateProgress` at all.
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
    // After the delete: the cue makes its audience re-read, and a re-read that
    // beat the delete would cache the very position this call retires.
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
      // Without this the tool only previews, and the cue would be right to stay
      // quiet.
      confirm: true,
    });
    expect((out.result as { ok: boolean }).ok).toBe(true);
    expect(trackedRepo.updateProgress).toHaveBeenCalledTimes(1);
    expect(mediaChanged).toHaveBeenCalledWith(USER, 'tm-1');
  });

  it('stays quiet for a mark the person has not confirmed yet', async () => {
    // The pair to the case above: together they say the cue follows the WRITE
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
