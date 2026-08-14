import { BadRequestException } from '@nestjs/common';
import type { GeoLocation, WeatherSummary } from '@pendi/types';
import { WeatherController } from './weather.controller';
import type { WeatherService } from './weather.service';

// The guard is applied at class-definition time, so importing the controller
// pulls in `better-auth` — ESM, which the unit project's ts-jest transform does
// not parse. The guard's behaviour is not what these tests are about; that it is
// APPLIED is asserted below off the Nest metadata, which the stand-in preserves.
jest.mock('../auth/auth.guard', () => ({
  AuthGuard: class AuthGuard {
    canActivate() {
      return true;
    }
  },
}));

const summary: WeatherSummary = {
  tempC: 21,
  code: 0,
  label: 'Clear',
};

/** The service, reduced to the one call the controller makes, so these tests are
 *  about validation and the location it builds — never about Open-Meteo. */
function stub() {
  const calls: { location: GeoLocation; date: string }[] = [];
  const service = {
    forLocationOnDate: async (location: GeoLocation, date: string) => {
      calls.push({ location, date });
      return summary;
    },
  } as unknown as WeatherService;
  return { calls, controller: new WeatherController(service) };
}

describe('WeatherController', () => {
  it('passes coordinates through with the label the caller gave', async () => {
    const { controller, calls } = stub();
    const out = await controller.at('2026-08-14', '38.72', '-9.14', 'Lisbon');
    expect(out).toEqual(summary);
    expect(calls).toEqual([
      {
        date: '2026-08-14',
        location: { label: 'Lisbon', lat: 38.72, lon: -9.14 },
      },
    ]);
  });

  it('accepts a bare label — the server geocodes it, as it does for a profile', async () => {
    const { controller, calls } = stub();
    await controller.at('2026-08-14', undefined, undefined, '  Lisbon  ');
    expect(calls[0].location).toEqual({ label: 'Lisbon' });
  });

  it('names a coordinates-only place after its coordinates', async () => {
    // Not cosmetic: the label is the service's cache key, so an empty one would
    // make every coordinates-only place share a single cached reading.
    const { controller, calls } = stub();
    await controller.at('2026-08-14', '38.72', '-9.14');
    expect(calls[0].location).toEqual({
      label: '38.72,-9.14',
      lat: 38.72,
      lon: -9.14,
    });
  });

  it('rejects a missing or malformed date', async () => {
    const { controller } = stub();
    await expect(controller.at(undefined, '38.72', '-9.14')).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.at('14-08-2026', '38.72', '-9.14')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects a request with neither coordinates nor a label', async () => {
    const { controller } = stub();
    await expect(controller.at('2026-08-14')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects coordinates that are not on the globe', async () => {
    const { controller } = stub();
    await expect(controller.at('2026-08-14', '91', '0')).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.at('2026-08-14', 'north', 'west')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('is guarded — an unbounded outbound fetch is not an anonymous route', async () => {
    const guards = Reflect.getMetadata('__guards__', WeatherController) ?? [];
    expect(guards).toHaveLength(1);
  });

  it('answers null for a date with no reading, rather than throwing', async () => {
    const service = {
      forLocationOnDate: async () => undefined,
    } as unknown as WeatherService;
    const controller = new WeatherController(service);
    expect(await controller.at('2026-08-14', '38.72', '-9.14')).toBeNull();
  });
});
