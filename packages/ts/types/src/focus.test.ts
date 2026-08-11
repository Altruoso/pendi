import { describe, expect, it } from "vitest";
import { deriveFocusNow, type LiveFocusSession } from "./focus.js";

/**
 * The live timer stores ACTIONS and derives everything else, so this function
 * is the whole feature: three surfaces and a bot render whatever it returns,
 * and none of them count anything themselves.
 *
 * The failure it exists to prevent is a timer that disagrees with itself. A
 * client that ticks locally drifts the moment it sleeps, loses focus or has its
 * tab discarded; two clients ticking independently disagree by however long the
 * slower one was asleep. Rolling the stored row forward from ONE clock makes
 * "what phase am I in, and how many intervals have I done" a question with a
 * single answer — including for the six-hour gap where nobody was watching.
 */

const T0 = Date.parse("2026-08-11T09:00:00.000Z");
const min = (n: number) => n * 60_000;

/** A running work phase that started at T0 and ends 25 minutes later. */
const running = (over: Partial<LiveFocusSession> = {}): LiveFocusSession => ({
  startedAt: new Date(T0).toISOString(),
  workMin: 25,
  breakMin: 5,
  phase: "work",
  phaseStartedAt: new Date(T0).toISOString(),
  phaseEndsAt: new Date(T0 + min(25)).toISOString(),
  completedIntervals: 0,
  version: 1,
  updatedAt: new Date(T0).toISOString(),
  ...over,
});

describe("deriveFocusNow — inside the stored phase", () => {
  it("counts down the work phase it was started in", () => {
    const d = deriveFocusNow(running(), T0 + min(10));
    expect(d.phase).toBe("work");
    expect(d.remainingSec).toBe(15 * 60);
    expect(d.completedIntervals).toBe(0);
    expect(d.stale).toBe(false);
  });

  it("reads the full phase at the instant it starts", () => {
    expect(deriveFocusNow(running(), T0).remainingSec).toBe(25 * 60);
  });

  it("rounds a part-second UP, so a countdown never shows 0 while it runs", () => {
    // 500ms left is still "1 second on the clock" — flooring here is what makes
    // a UI sit on 0 for a full second before the phase actually turns.
    const d = deriveFocusNow(running(), T0 + min(25) - 500);
    expect(d.remainingSec).toBe(1);
  });
});

describe("deriveFocusNow — rolling past the boundary", () => {
  it("turns work into break the moment the work phase ends, and banks it", () => {
    const d = deriveFocusNow(running(), T0 + min(25));
    expect(d.phase).toBe("break");
    expect(d.remainingSec).toBe(5 * 60);
    expect(d.completedIntervals).toBe(1);
  });

  it("is mid-break two minutes later", () => {
    const d = deriveFocusNow(running(), T0 + min(27));
    expect(d.phase).toBe("break");
    expect(d.remainingSec).toBe(3 * 60);
    expect(d.completedIntervals).toBe(1);
  });

  it("is back in work after the break, with one interval banked", () => {
    const d = deriveFocusNow(running(), T0 + min(31));
    expect(d.phase).toBe("work");
    expect(d.remainingSec).toBe(24 * 60);
    expect(d.completedIntervals).toBe(1);
  });

  it("rolls several unattended cycles rather than freezing at the first", () => {
    // Three full 30-minute cycles, then ten minutes into the fourth work phase.
    const d = deriveFocusNow(running(), T0 + min(90) + min(10));
    expect(d.phase).toBe("work");
    expect(d.remainingSec).toBe(15 * 60);
    expect(d.completedIntervals).toBe(3);
  });

  it("rolls forward from a stored BREAK phase too", () => {
    // Paused-free break rows exist whenever the last write happened during one.
    const s = running({
      phase: "break",
      completedIntervals: 2,
      phaseStartedAt: new Date(T0).toISOString(),
      phaseEndsAt: new Date(T0 + min(5)).toISOString(),
    });
    // Still in the break…
    expect(deriveFocusNow(s, T0 + min(3))).toMatchObject({
      phase: "break",
      completedIntervals: 2,
    });
    // …into the work phase that follows it (no interval yet — it's in progress)…
    expect(deriveFocusNow(s, T0 + min(10))).toMatchObject({
      phase: "work",
      completedIntervals: 2,
    });
    // …and past that work phase, which counted.
    expect(deriveFocusNow(s, T0 + min(31))).toMatchObject({
      phase: "break",
      completedIntervals: 3,
    });
  });
});

describe("deriveFocusNow — breakMin 0 (back-to-back work)", () => {
  const noBreak = () => running({ breakMin: 0, workMin: 25 });

  it("starts the next work interval immediately", () => {
    const d = deriveFocusNow(noBreak(), T0 + min(25));
    expect(d.phase).toBe("work");
    expect(d.remainingSec).toBe(25 * 60);
    expect(d.completedIntervals).toBe(1);
  });

  it("counts every consecutive interval, never a break", () => {
    const d = deriveFocusNow(noBreak(), T0 + min(25 * 4) + min(5));
    expect(d.phase).toBe("work");
    expect(d.completedIntervals).toBe(4);
    expect(d.remainingSec).toBe(20 * 60);
  });
});

describe("deriveFocusNow — paused", () => {
  const paused = (over: Partial<LiveFocusSession> = {}) =>
    running({
      phase: "paused",
      phaseEndsAt: undefined,
      pausedFrom: "work",
      pausedRemainingSec: 900,
      completedIntervals: 2,
      ...over,
    });

  it("holds its remainder however long it sits", () => {
    const a = deriveFocusNow(paused(), T0 + min(1));
    const b = deriveFocusNow(paused(), T0 + min(400));
    expect(a.phase).toBe("paused");
    expect(a.remainingSec).toBe(900);
    expect(a.completedIntervals).toBe(2);
    expect(b.remainingSec).toBe(900);
    expect(b.completedIntervals).toBe(2);
  });

  it("reads a row with no end instant as paused, whatever its phase says", () => {
    // Invariant 1 read structurally: a running-looking row that lost its
    // deadline must not be counted down from a deadline it does not have.
    const broken = running({ phase: "work", phaseEndsAt: undefined });
    const d = deriveFocusNow(broken, T0 + min(5));
    expect(d.phase).toBe("paused");
    expect(d.remainingSec).toBe(0);
  });
});

describe("deriveFocusNow — staleness", () => {
  it("is not stale while the current phase is still running", () => {
    expect(deriveFocusNow(running(), T0 + min(10)).stale).toBe(false);
  });

  it("is not stale eleven hours after the last boundary", () => {
    expect(deriveFocusNow(running(), T0 + min(60 * 11)).stale).toBe(false);
  });

  it("is stale thirteen hours after the last boundary", () => {
    expect(deriveFocusNow(running(), T0 + min(60 * 13)).stale).toBe(true);
  });

  it("measures a paused timer from its own last write", () => {
    const p = running({
      phase: "paused",
      phaseEndsAt: undefined,
      pausedFrom: "work",
      pausedRemainingSec: 60,
      updatedAt: new Date(T0).toISOString(),
    });
    expect(deriveFocusNow(p, T0 + min(60 * 11)).stale).toBe(false);
    expect(deriveFocusNow(p, T0 + min(60 * 13)).stale).toBe(true);
  });

  it("does not call a timer stale for having been WRITTEN long ago", () => {
    // The trap in reading `updatedAt` alone: this row was last written 20 hours
    // back but its phase does not end for another half hour, so it is plainly
    // live. Staleness is about the last BOUNDARY, not the last keystroke.
    const s = running({
      workMin: 120,
      updatedAt: new Date(T0 - min(60 * 20)).toISOString(),
      phaseEndsAt: new Date(T0 + min(30)).toISOString(),
    });
    expect(deriveFocusNow(s, T0).stale).toBe(false);
  });
});

/**
 * The properties every branch above is a special case of. Walking a real
 * session minute by minute is what catches an off-by-one at a boundary that
 * hand-picked instants step over.
 */
describe("deriveFocusNow — properties over a walked timeline", () => {
  const shapes: Array<[number, number]> = [
    [25, 5],
    [25, 0],
    [5, 1],
    [120, 60],
    [50, 10],
  ];

  for (const [workMin, breakMin] of shapes) {
    it(`holds for work ${workMin} / break ${breakMin}`, () => {
      const s = running({
        workMin,
        breakMin,
        phaseEndsAt: new Date(T0 + min(workMin)).toISOString(),
      });
      let lastIntervals = -1;
      // Six hours at half-minute steps, which lands both on and between every
      // boundary these shapes produce.
      for (let t = T0; t <= T0 + min(360); t += 30_000) {
        const d = deriveFocusNow(s, t);
        const capSec = (d.phase === "break" ? breakMin : workMin) * 60;
        expect(d.remainingSec).toBeGreaterThanOrEqual(0);
        expect(d.remainingSec).toBeLessThanOrEqual(capSec);
        expect(d.completedIntervals).toBeGreaterThanOrEqual(lastIntervals);
        expect(Number.isInteger(d.completedIntervals)).toBe(true);
        // A breakless timer never derives a break out of nothing.
        if (breakMin === 0) expect(d.phase).toBe("work");
        lastIntervals = d.completedIntervals;
      }
    });
  }

  it("agrees with wall-clock arithmetic on total work done", () => {
    // Six hours of a 25/5 timer is twelve full cycles: twelve intervals, and
    // the thirteenth in progress.
    const d = deriveFocusNow(running(), T0 + min(360));
    expect(d.completedIntervals).toBe(12);
    expect(d.phase).toBe("work");
  });
});
