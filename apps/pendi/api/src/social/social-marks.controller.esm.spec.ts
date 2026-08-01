import { BadRequestException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { SocialController } from './social.controller';

/**
 * The availability graph's three gestures are three different requests, and the
 * client hard-codes their URLs. Nothing in this repo compiles those two halves
 * against each other, so a renamed segment would surface only as a 404 in a
 * browser — the paths are pinned here instead.
 *
 * `.esm.spec.ts` deliberately: importing the controller pulls in `AuthGuard`,
 * and better-auth ships ESM that only the esm jest project transforms.
 */
describe('the availability-marks wire surface', () => {
  const routeOf = (handler: keyof SocialController) => ({
    method:
      RequestMethod[
        Reflect.getMetadata(
          METHOD_METADATA,
          SocialController.prototype[handler],
        ) as RequestMethod
      ],
    path: Reflect.getMetadata(
      PATH_METADATA,
      SocialController.prototype[handler],
    ) as string,
  });

  it('gives each gesture its own path, the per-window delete off the date one', () => {
    expect(routeOf('saveAvailabilityMark')).toEqual({
      method: 'PUT',
      path: 'availability-marks',
    });
    // A separate segment rather than a second meaning for `:date`: an id and a
    // date are both one string, and a delete that took the wrong reading would
    // wipe a whole day instead of one window.
    expect(routeOf('deleteAvailabilityMarkById')).toEqual({
      method: 'DELETE',
      path: 'availability-marks/id/:id',
    });
    expect(routeOf('clearAvailabilityMarks')).toEqual({
      method: 'DELETE',
      path: 'availability-marks/:date',
    });
  });

  const controller = (over: Record<string, unknown> = {}): SocialController =>
    new SocialController({
      saveAvailabilityMark: jest.fn(async () => [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '18:00',
          end: '20:30',
        },
      ]),
      deleteAvailabilityMarkById: jest.fn(async () => undefined),
      clearAvailabilityMarks: jest.fn(async () => undefined),
      ...over,
    } as never);

  it('answers a save with the merged day, not an acknowledgement', async () => {
    // The ids live here and nowhere else until the marks layer is refetched: a
    // bar that came back without one cannot be offered a per-window delete.
    const day = await controller().saveAvailabilityMark(
      { date: '2026-07-21', start: '18:00', end: '20:30' },
      'me',
    );
    expect(day).toEqual([
      {
        id: 'w-a',
        user: 'me',
        date: '2026-07-21',
        start: '18:00',
        end: '20:30',
      },
    ]);
  });

  it('writes for the authenticated caller, never for a user named in the body', async () => {
    const saveAvailabilityMark = jest.fn(
      async (_userId: string, _req: unknown) => [],
    );
    await controller({ saveAvailabilityMark }).saveAvailabilityMark(
      { user: 'them', date: '2026-07-21', start: '18:00', end: '20:30' },
      'me',
    );
    // `user` is not in the schema, so it does not survive parsing either — the
    // service is handed the caller's id and a body with nothing else in it.
    expect(saveAvailabilityMark).toHaveBeenCalledWith('me', {
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
  });

  it('refuses a window covering nothing before it reaches storage', async () => {
    // `saveWindow` throws on one, which would surface as a 500; the request
    // schema turns it into the 400 it is.
    await expect(
      controller().saveAvailabilityMark(
        { date: '2026-07-21', start: '18:00', end: '18:00' },
        'me',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a date that is not a date', async () => {
    await expect(
      controller().clearAvailabilityMarks('yesterday', 'me'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('passes an opaque id through untouched — it parses nothing out of it', async () => {
    // Rows written before multi-window support are addressed by a token that
    // LOOKS structured (`<user>:<date>`). Only the repository may look inside
    // it; the controller must hand it over exactly as it arrived.
    const deleteAvailabilityMarkById = jest.fn(async () => undefined);
    await controller({ deleteAvailabilityMarkById }).deleteAvailabilityMarkById(
      'u2:2026-08-01',
      'me',
    );
    expect(deleteAvailabilityMarkById).toHaveBeenCalledWith(
      'me',
      'u2:2026-08-01',
    );
  });
});
