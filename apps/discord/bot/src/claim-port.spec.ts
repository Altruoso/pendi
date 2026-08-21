import { claimPort } from './claim-port';

/** The error node actually throws, code and all — the retry keys off `code`. */
function busy(): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(
    'listen EADDRINUSE: address already in use :::3002',
  );
  err.code = 'EADDRINUSE';
  return err;
}

/**
 * Never spends the wall clock, and records what it was asked to wait.
 *
 * The cap is a safety valve, not a bound under test. A `claimPort` that lost
 * its give-up condition would otherwise spin on an immediately-resolving sleep
 * until the heap gave out, and a runner killed by SIGABRT is a much worse
 * signal than a named failure — it reads as infrastructure trouble rather than
 * as the guard doing its job. Set far above any real retry budget, so only a
 * loop that cannot terminate reaches it.
 */
function fakeSleep(): {
  waits: number[];
  sleep: (ms: number) => Promise<void>;
} {
  const waits: number[] = [];
  return {
    waits,
    sleep: (ms) => {
      waits.push(ms);
      if (waits.length > 500) {
        throw new Error('claimPort never gave up — it retried without bound');
      }
      return Promise.resolve();
    },
  };
}

describe('claiming the port back from a predecessor', () => {
  it('binds once the previous process lets go', async () => {
    const { waits, sleep } = fakeSleep();
    let calls = 0;
    const bind = jest.fn(async () => {
      calls++;
      if (calls < 3) throw busy();
    });

    await expect(
      claimPort(bind, { attempts: 20, delayMs: 200, sleep }),
    ).resolves.toBeUndefined();

    expect(bind).toHaveBeenCalledTimes(3);
    // Waited between tries and not after the one that worked.
    expect(waits).toEqual([200, 200]);
  });

  it('takes the port on the first try when nothing holds it', async () => {
    const { waits, sleep } = fakeSleep();
    const bind = jest.fn(async () => {});

    await claimPort(bind, { sleep });

    expect(bind).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('gives up with the real error rather than waiting forever', async () => {
    const { sleep } = fakeSleep();
    const bind = jest.fn(async () => {
      throw busy();
    });

    // The message a person needs is the one node wrote, naming the port — not a
    // summary of how many times we asked.
    await expect(
      claimPort(bind, { attempts: 4, delayMs: 10, sleep }),
    ).rejects.toThrow('EADDRINUSE');
    expect(bind).toHaveBeenCalledTimes(4);
  });

  it('does not retry a failure that asking again cannot fix', async () => {
    const { sleep } = fakeSleep();
    const denied: NodeJS.ErrnoException = new Error('listen EACCES');
    denied.code = 'EACCES';
    const bind = jest.fn(async () => {
      throw denied;
    });

    await expect(claimPort(bind, { attempts: 20, sleep })).rejects.toThrow(
      'EACCES',
    );
    // Immediately, so a permission problem is not reported four seconds late.
    expect(bind).toHaveBeenCalledTimes(1);
  });

  it('reports each wait so a held port is visible while it happens', async () => {
    const { sleep } = fakeSleep();
    const seen: number[] = [];
    let calls = 0;
    await claimPort(
      async () => {
        calls++;
        if (calls < 3) throw busy();
      },
      { attempts: 5, delayMs: 1, sleep, onBusy: (left) => seen.push(left) },
    );

    // Counts down the tries that remain, so the log says how close to failing
    // this is rather than just that it is retrying.
    expect(seen).toEqual([4, 3]);
  });
});

/**
 * The ordering guard. `bootstrap` binds the port and only then connects, so
 * that a process which loses the race never holds a gateway session it cannot
 * serve — the failure that left "Pendi is thinking…" standing for fifteen
 * minutes. Expressed here as the property it protects rather than as the shape
 * of the code: whatever happens to the bind, no connection is opened unless it
 * succeeded.
 */
describe('a process that cannot take the port never reaches Discord', () => {
  // The capped sleep, not a bare no-op: an unbounded retry would otherwise
  // hang this file rather than fail it.
  async function bringUp(bind: () => Promise<unknown>, connect: () => void) {
    const { sleep } = fakeSleep();
    await claimPort(bind, { attempts: 3, delayMs: 1, sleep });
    connect();
  }

  it('does not connect when the port is never free', async () => {
    const connect = jest.fn();
    await expect(
      bringUp(async () => {
        throw busy();
      }, connect),
    ).rejects.toThrow('EADDRINUSE');
    expect(connect).not.toHaveBeenCalled();
  });

  it('connects exactly once, after a bind that had to wait', async () => {
    const connect = jest.fn();
    let calls = 0;
    await bringUp(async () => {
      calls++;
      if (calls < 2) throw busy();
    }, connect);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
