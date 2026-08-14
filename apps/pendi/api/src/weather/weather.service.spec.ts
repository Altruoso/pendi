import type { WeatherEvent } from '@pendi/types';
import {
  WeatherService,
  buildEvents,
  computeConsensus,
  headlineCode,
  liveHeadlineCode,
  reconcileCurrentHour,
  type Consensus,
} from './weather.service';

// ── Builders ──────────────────────────────────────────────────────────────

/** Open-Meteo flattens a multi-model request into precipitation_<model> /
 *  weather_code_<model> series. Build that shape from per-model arrays. */
function consensusInput(
  precipPerModel: (number | null)[][],
  codePerModel: (number | null)[][] = [],
): Record<string, (number | null)[] | string[]> {
  const hours = precipPerModel[0]?.length ?? codePerModel[0]?.length ?? 0;
  const time = Array.from(
    { length: hours },
    (_, i) => `2026-06-21T${String(i).padStart(2, '0')}:00`,
  );
  const out: Record<string, (number | null)[] | string[]> = { time };
  precipPerModel.forEach((arr, m) => (out[`precipitation_m${m}`] = arr));
  codePerModel.forEach((arr, m) => (out[`weather_code_m${m}`] = arr));
  return out;
}

/** A one-hour best_match hourly block at 12:00 with the given code/wind. */
function hourly(
  code: number | null,
  opts: { gust?: number; wind?: number } = {},
) {
  return {
    time: ['2026-06-21T12:00'],
    weather_code: [code],
    wind_speed_10m: [opts.wind ?? 0],
    wind_gusts_10m: [opts.gust ?? 0],
  };
}

function single(votes: number, amt: number, storms: number): Consensus {
  return { precipVotes: [votes], precipAmt: [amt], stormVotes: [storms] };
}

const kindsOf = (e?: WeatherEvent[]) => (e ?? []).map((x) => x.kind);

// ── computeConsensus: votes / median amount / storm votes ───────────────────

describe('computeConsensus', () => {
  it('lone-model storm → 1 precip vote, 1 storm vote (no consensus)', () => {
    const c = computeConsensus(
      consensusInput([[0], [0], [0.3], [0]], [[3], [3], [95], [3]]),
    )!;
    expect(c.precipVotes).toEqual([1]);
    expect(c.precipAmt).toEqual([0.3]);
    expect(c.stormVotes).toEqual([1]);
  });

  it('split phantom: precip from model A, storm code from model B → 1 + 1', () => {
    const c = computeConsensus(
      consensusInput([[0.4], [0], [0], [0]], [[61], [0], [99], [0]]),
    )!;
    expect(c.precipVotes).toEqual([1]);
    expect(c.stormVotes).toEqual([1]);
  });

  it('two models agree on light rain → 2 votes, median amount, 0 storms', () => {
    const c = computeConsensus(
      consensusInput([[0], [0.6], [0.8], [0]], [[3], [61], [63], [3]]),
    )!;
    expect(c.precipVotes).toEqual([2]);
    expect(c.precipAmt).toEqual([0.7]); // median(0.6, 0.8)
    expect(c.stormVotes).toEqual([0]);
  });

  it('median ignores one model’s downpour (3 votes, amt stays low)', () => {
    const c = computeConsensus(consensusInput([[0.3], [0.3], [12.0], [null]]))!;
    expect(c.precipVotes).toEqual([3]);
    expect(c.precipAmt).toEqual([0.3]); // median(0.3, 0.3, 12) = 0.3, NOT max
  });

  it('genuine 3-model thunderstorm → 3 precip + 3 storm votes', () => {
    const c = computeConsensus(
      consensusInput([[2.0], [3.0], [0.0], [2.5]], [[95], [96], [3], [99]]),
    )!;
    expect(c.precipVotes).toEqual([3]);
    expect(c.precipAmt).toEqual([2.5]); // median(2.0, 2.5, 3.0)
    expect(c.stormVotes).toEqual([3]);
  });

  it('sub-threshold drizzle (<0.2mm) never votes', () => {
    const c = computeConsensus(consensusInput([[0.1], [0.15], [0.0], [0.1]]))!;
    expect(c.precipVotes).toEqual([0]);
    expect(c.precipAmt).toEqual([0]);
  });

  it('all-null hour → zero votes, no crash', () => {
    const c = computeConsensus(
      consensusInput([[null], [null], [null], [null]], [[null], [null]]),
    )!;
    expect(c.precipVotes).toEqual([0]);
    expect(c.precipAmt).toEqual([0]);
    expect(c.stormVotes).toEqual([0]);
  });

  it('empty / missing hourly → undefined', () => {
    expect(computeConsensus(undefined)).toBeUndefined();
    expect(computeConsensus({})).toBeUndefined();
  });
});

// ── buildEvents: the rescue must require agreement ──────────────────────────

describe('buildEvents rescue', () => {
  it('lone-model storm does NOT become a thunderstorm (the reported bug)', () => {
    // best_match says cloudy; only one model saw 0.3mm and one (other) said storm.
    const e = buildEvents(hourly(3), single(1, 0.3, 1));
    expect(kindsOf(e)).toEqual(['cloudy']); // stays best_match, no escalation
    expect(kindsOf(e)).not.toContain('thunderstorm');
  });

  it('split phantom adds no precip band at all', () => {
    const e = buildEvents(hourly(1), single(1, 0.4, 1)); // best_match dry
    expect(e ?? []).toHaveLength(0);
  });

  it('two-model agreement still rescues light rain as drizzle', () => {
    const e = buildEvents(hourly(2), single(2, 0.7, 0)); // best_match missed it
    expect(kindsOf(e)).toEqual(['drizzle']);
  });

  it('two-model agreement ≥1mm → rain', () => {
    expect(kindsOf(buildEvents(hourly(2), single(2, 1.4, 0)))).toEqual([
      'rain',
    ]);
  });

  it('two-model agreement ≥2.5mm → showers', () => {
    expect(kindsOf(buildEvents(hourly(2), single(3, 3.0, 0)))).toEqual([
      'showers',
    ]);
  });

  it('escalates to thunderstorm ONLY when ≥2 models call a storm', () => {
    const e = buildEvents(hourly(1), single(3, 2.5, 3)); // dry best_match
    expect(kindsOf(e)).toEqual(['thunderstorm']);
  });

  it('best_match already wet + 2 storm votes upgrades rain → thunderstorm', () => {
    expect(kindsOf(buildEvents(hourly(63), single(3, 2.0, 2)))).toEqual([
      'thunderstorm',
    ]);
  });

  it('best_match wet + only 1 storm vote stays rain', () => {
    expect(kindsOf(buildEvents(hourly(63), single(2, 1.0, 1)))).toEqual([
      'rain',
    ]);
  });

  it('snow is never reclassified as a thunderstorm, even with storm votes', () => {
    // best_match code 73 → snow; 3 models reporting code ≥95 must NOT flip it.
    expect(kindsOf(buildEvents(hourly(73), single(3, 2.0, 3)))).toEqual([
      'snow',
    ]);
  });

  it('no consensus at all (archive/past path) falls back to best_match only', () => {
    expect(kindsOf(buildEvents(hourly(63), undefined))).toEqual(['rain']);
    expect(buildEvents(hourly(0), undefined)).toBeUndefined();
  });

  // ── Storm VETO: best_match's OWN phantom storm must lose to the consensus ──

  it('lone best_match thunderstorm with no model agreement is dropped entirely', () => {
    // The reported bug, from the other side: best_match itself says storm (95)
    // but no model corroborates → no phantom storm band at all.
    expect(buildEvents(hourly(95), single(0, 0, 0)) ?? []).toHaveLength(0);
  });

  it('best_match thunderstorm with ≥2 wet but <2 storm votes demotes to rain', () => {
    // Models see credible precip but not a storm → keep it wet, not a storm.
    expect(kindsOf(buildEvents(hourly(95), single(2, 1.4, 0)))).toEqual([
      'rain',
    ]);
    expect(kindsOf(buildEvents(hourly(95), single(3, 3.0, 1)))).toEqual([
      'showers',
    ]);
  });

  it('best_match thunderstorm with ≥2 storm votes stays a thunderstorm', () => {
    expect(kindsOf(buildEvents(hourly(95), single(3, 2.0, 2)))).toEqual([
      'thunderstorm',
    ]);
  });

  it('best_match thunderstorm with NO consensus (archive) is trusted, not vetoed', () => {
    expect(kindsOf(buildEvents(hourly(95), undefined))).toEqual([
      'thunderstorm',
    ]);
  });

  it('integration: computeConsensus median feeds a drizzle, not showers', () => {
    const c = computeConsensus(consensusInput([[0.3], [0.3], [12.0], [null]]))!;
    // best_match dry (code 1); 3 votes, median 0.3 → drizzle (proves not max)
    expect(kindsOf(buildEvents(hourly(1), c))).toEqual(['drizzle']);
  });
});

// ── headlineCode: the day's label must agree with the vetoed timeline ────────

describe('headlineCode (consensus-corrected day headline)', () => {
  const ev = (kind: WeatherEvent['kind']): WeatherEvent => ({
    startLocal: '12:00',
    endLocal: '13:00',
    kind,
    label: kind,
  });

  it('a dry raw code is returned untouched', () => {
    expect(headlineCode(0, undefined, undefined)).toBe(0);
    expect(headlineCode(3, undefined, undefined)).toBe(3);
    expect(headlineCode(48, { weather_code: [48] }, undefined)).toBe(48);
  });

  it('phantom daily storm with no surviving precip → the day’s real sky', () => {
    // best_match daily said 95, but the vetoed timeline has no precip → overcast.
    expect(headlineCode(95, { weather_code: [2, 3, 3, 2] }, [])).toBe(3);
  });

  it('phantom storm but real rain survived → demoted to rain, not storm', () => {
    expect(headlineCode(95, { weather_code: [3, 3] }, [ev('rain')])).toBe(63);
  });

  it('a corroborated storm keeps the storm headline', () => {
    expect(headlineCode(95, { weather_code: [3] }, [ev('thunderstorm')])).toBe(
      95,
    );
  });

  it('the most significant surviving precip wins the headline', () => {
    expect(
      headlineCode(63, { weather_code: [3] }, [ev('drizzle'), ev('showers')]),
    ).toBe(81);
  });

  it('falls back to partly-cloudy when no non-precip hours exist', () => {
    expect(headlineCode(95, { weather_code: [95, 95] }, [])).toBe(2);
  });
});

// ── liveHeadlineCode: the live "today" headline can't headline a phantom storm ─

describe('liveHeadlineCode (live "today" headline veto)', () => {
  const now = { time: '2026-06-21T12:00', weather_code: 95 };
  const nowHourly = hourly(95); // best_match nowcast at 12:00 = storm

  it('a non-storm live observation passes through untouched', () => {
    expect(
      liveHeadlineCode(
        { time: '2026-06-21T12:00', weather_code: 63 },
        hourly(63),
        single(2, 1, 0),
        undefined,
      ),
    ).toBe(63);
    expect(
      liveHeadlineCode(
        { time: '2026-06-21T12:00', weather_code: 0 },
        hourly(0),
        single(0, 0, 0),
        undefined,
      ),
    ).toBe(0);
  });

  it('THE REPORTED BUG: a live storm no model corroborates demotes to the surviving precip, not Thunderstorm', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '06:00',
        endLocal: '07:00',
        kind: 'showers',
        label: 'Showers',
      },
    ];
    expect(liveHeadlineCode(now, nowHourly, single(0, 0, 0), events)).toBe(81); // showers — NOT 95
  });

  it('a phantom live storm with no surviving precip → the real sky, never a storm', () => {
    expect(
      liveHeadlineCode(
        now,
        { time: ['2026-06-21T12:00'], weather_code: [3] },
        single(0, 0, 0),
        [],
      ),
    ).toBe(3); // overcast
  });

  it('a corroborated live storm (≥2 model storm votes this hour) stays a storm', () => {
    expect(liveHeadlineCode(now, nowHourly, single(2, 5, 2), [])).toBe(95);
  });

  it('no consensus at all (upstream models failed) trusts the live reading, not vetoed', () => {
    expect(liveHeadlineCode(now, nowHourly, undefined, [])).toBe(95);
  });
});

// ── reconcileCurrentHour: live observation wins for "now" ───────────────────

describe('reconcileCurrentHour', () => {
  const TIMES = [
    '2026-06-21T13:00',
    '2026-06-21T14:00',
    '2026-06-21T15:00',
    '2026-06-21T16:00',
  ];
  const clearNow = { time: '2026-06-21T14:37', weather_code: 0 };

  it('clear now SPLITS a storm band around the current hour', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '13:00',
        endLocal: '16:00',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
    ];
    const out = reconcileCurrentHour(events, { time: TIMES }, clearNow)!;
    // 14:00–15:00 carved out → two flanking storm bands remain.
    expect(out).toEqual([
      {
        startLocal: '13:00',
        endLocal: '14:00',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
      {
        startLocal: '15:00',
        endLocal: '16:00',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
    ]);
    // Nothing covers the now-clear hour.
    expect(
      out.some((e) => e.startLocal < '15:00' && e.endLocal > '14:00'),
    ).toBe(false);
  });

  it('clear now DROPS a storm band wholly inside the current hour', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '14:10',
        endLocal: '14:50',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
    ];
    const out = reconcileCurrentHour(events, { time: TIMES }, clearNow)!;
    expect(out).toHaveLength(0);
  });

  it('clear now leaves OTHER hours untouched', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '14:00',
        endLocal: '15:00',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
      { startLocal: '19:00', endLocal: '21:00', kind: 'rain', label: 'Rain' },
    ];
    const out = reconcileCurrentHour(events, { time: TIMES }, clearNow)!;
    expect(out).toEqual([
      { startLocal: '19:00', endLocal: '21:00', kind: 'rain', label: 'Rain' },
    ]);
  });

  it('wet now leaves the forecast band intact', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '14:00',
        endLocal: '15:00',
        kind: 'thunderstorm',
        label: 'Thunderstorm',
      },
    ];
    const out = reconcileCurrentHour(
      events,
      { time: TIMES },
      {
        time: '2026-06-21T14:37',
        weather_code: 95,
      },
    );
    expect(out).toEqual(events);
  });

  it('wind-only bands are never suppressed', () => {
    const events: WeatherEvent[] = [
      {
        startLocal: '14:00',
        endLocal: '15:00',
        kind: 'breezy',
        label: 'Breezy',
      },
    ];
    expect(reconcileCurrentHour(events, { time: TIMES }, clearNow)).toEqual(
      events,
    );
  });

  it('missing exact hour falls back to the latest entry at/before now', () => {
    const times = ['2026-06-21T13:00', '2026-06-21T15:00'];
    const events: WeatherEvent[] = [
      { startLocal: '13:00', endLocal: '16:00', kind: 'rain', label: 'Rain' },
    ];
    const out = reconcileCurrentHour(events, { time: times }, clearNow)!;
    // Window resolves to 13:00–15:00; the band is trimmed to start at 15:00.
    expect(out).toEqual([
      { startLocal: '15:00', endLocal: '16:00', kind: 'rain', label: 'Rain' },
    ]);
  });

  it('no events / no current time / offset time → returned unchanged (fail safe)', () => {
    expect(
      reconcileCurrentHour(undefined, { time: TIMES }, clearNow),
    ).toBeUndefined();
    const events: WeatherEvent[] = [
      { startLocal: '14:00', endLocal: '15:00', kind: 'rain', label: 'Rain' },
    ];
    expect(
      reconcileCurrentHour(events, { time: TIMES }, { weather_code: 0 }),
    ).toEqual(events);
    // A Z/offset means the clocks aren't comparable as local strings → keep forecast.
    expect(
      reconcileCurrentHour(
        events,
        { time: TIMES },
        {
          time: '2026-06-21T14:37Z',
          weather_code: 0,
        },
      ),
    ).toEqual(events);
  });
});

// ── forLocationOnDate cache: eager today TTL + refresh bypass + outage LKG ───

describe('WeatherService cache', () => {
  const loc = { label: 'Mohali', lat: 30.68, lon: 76.72 };
  const today = new Date().toISOString().slice(0, 10);

  /** Minimal Open-Meteo /forecast JSON the nearToday parser accepts. */
  function forecastBody(code: number) {
    return {
      current: {
        time: `${today}T12:00`,
        temperature_2m: 34,
        weather_code: code,
        is_day: 1,
      },
      daily: {
        weather_code: [code],
        temperature_2m_max: [38],
        temperature_2m_min: [28],
        sunrise: [`${today}T05:30`],
        sunset: [`${today}T19:20`],
      },
      hourly: {
        time: [`${today}T12:00`],
        weather_code: [code],
        wind_speed_10m: [5],
        wind_gusts_10m: [10],
      },
    };
  }

  function mockFetch(impl: () => { ok: boolean; body?: unknown }) {
    return jest.fn(async () => {
      const r = impl();
      return {
        ok: r.ok,
        json: async () => r.body ?? {},
      } as unknown as Response;
    });
  }

  afterEach(() => jest.restoreAllMocks());

  it('serves a cached value within the TTL, then a forced refresh refetches', async () => {
    const svc = new WeatherService();
    let calls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      mockFetch(() => {
        calls++;
        return { ok: true, body: forecastBody(0) };
      }) as unknown as typeof fetch,
    );

    const a = await svc.forLocationOnDate(loc, today);
    const callsAfterFirst = calls;
    expect(a?.label).toBe('Clear');

    // Second call within TTL → no new fetch.
    await svc.forLocationOnDate(loc, today);
    expect(calls).toBe(callsAfterFirst);

    // Forced refresh → bypasses the cache and fetches again.
    await svc.forLocationOnDate(loc, today, { refresh: true });
    expect(calls).toBeGreaterThan(callsAfterFirst);
  });

  it('serves last-known-good on an upstream outage, even on a forced refresh', async () => {
    const svc = new WeatherService();
    let healthy = true;
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        mockFetch(() =>
          healthy ? { ok: true, body: forecastBody(0) } : { ok: false },
        ) as unknown as typeof fetch,
      );

    const good = await svc.forLocationOnDate(loc, today);
    expect(good?.label).toBe('Clear');

    healthy = false;
    const resilient = await svc.forLocationOnDate(loc, today, {
      refresh: true,
    });
    expect(resilient).toEqual(good); // not undefined — last-known-good survives
  });

  it('stamps the place the reading is for — fresh, cached and last-known-good', async () => {
    const svc = new WeatherService();
    let healthy = true;
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        mockFetch(() =>
          healthy ? { ok: true, body: forecastBody(0) } : { ok: false },
        ) as unknown as typeof fetch,
      );

    expect((await svc.forLocationOnDate(loc, today))?.place).toBe('Mohali');
    // The cached read is the value the first call stored, place and all — the
    // stamp goes on before the cache, not on the way out of it.
    expect((await svc.forLocationOnDate(loc, today))?.place).toBe('Mohali');

    // A resurrected summary carries the place of the location it was fetched
    // for, which is the same one the cache key is built from.
    healthy = false;
    const lkg = await svc.forLocationOnDate(loc, today, { refresh: true });
    expect(lkg?.place).toBe('Mohali');
  });

  it('a location with no label gets no place rather than an empty one', async () => {
    const svc = new WeatherService();
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      mockFetch(() => ({
        ok: true,
        body: forecastBody(0),
      })) as unknown as typeof fetch,
    );

    // `GeoLocation.label` is required, so this is the defensive case the service
    // already keys its cache around (a coords-only location) — a tile must not
    // be handed `place: ''` to render a separator for.
    const s = await svc.forLocationOnDate(
      { label: '', lat: 30.68, lon: 76.72 },
      today,
    );
    expect(s?.label).toBe('Clear');
    expect(s?.place).toBeUndefined();
  });
});
