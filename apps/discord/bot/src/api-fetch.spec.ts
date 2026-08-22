import { withResponseDeadline } from './api-fetch';

/** A fetch that accepts the connection and then never answers. */
function silent(): typeof fetch {
  return ((_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject((init.signal as AbortSignal).reason),
      );
    })) as unknown as typeof fetch;
}

describe('a deadline on Pendi answering', () => {
  it('rejects a request that is never answered, so somebody can be told', async () => {
    const call = withResponseDeadline(silent(), 20)('https://pendi.test/x');
    // The value under test is that it SETTLES at all. Left alone this promise
    // outlives the process, and the placeholder it was going to replace stands
    // until Discord expires it.
    await expect(call).rejects.toThrow('did not answer');
  });

  it('leaves a request that answers alone', async () => {
    const inner = jest.fn(async () => new Response('ok'));
    const res = await withResponseDeadline(
      inner as unknown as typeof fetch,
      20,
    )('https://pendi.test/x');
    expect(await res.text()).toBe('ok');
  });

  it('still aborts when the caller says stop, before the deadline', async () => {
    const caller = new AbortController();
    const call = withResponseDeadline(silent(), 10_000)(
      'https://pendi.test/x',
      {
        signal: caller.signal,
      },
    );
    caller.abort(new Error('nobody is watching this card any more'));
    await expect(call).rejects.toThrow('nobody is watching');
  });

  /**
   * The property the whole design turns on. `/pendi` streams its answer and a
   * live card holds a connection open for as long as somebody watches it — a
   * whole-request timeout would cut both off mid-sentence. Asserted by letting
   * the body outlive the deadline by a wide margin and reading it afterwards.
   */
  it('does not touch a body that outlives the deadline', async () => {
    let push!: (chunk: string) => void;
    let close!: () => void;
    // Modelled on what `fetch` actually does, because the weaker fake makes
    // this test pass by construction: a real aborted request errors its BODY
    // too, so a stream is only safe if the timer is genuinely cleared. A fake
    // that ignores the signal would go on yielding whatever the deadline did.
    const inner = (async (_input: unknown, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (c) => controller.enqueue(new TextEncoder().encode(c));
          close = () => controller.close();
          init?.signal?.addEventListener('abort', () =>
            controller.error((init.signal as AbortSignal).reason),
          );
        },
      });
      return new Response(body);
    }) as unknown as typeof fetch;

    const res = await withResponseDeadline(
      inner,
      10,
    )('https://pendi.test/chat');
    // Well past the deadline, which would have fired had it not been cleared.
    await new Promise((r) => setTimeout(r, 60));
    push('still talking');
    close();

    expect(await res.text()).toBe('still talking');
  });

  it('names a wait nobody should have to guess at', async () => {
    await expect(
      withResponseDeadline(silent(), 3_000)('https://pendi.test/x'),
    ).rejects.toThrow('within 3s');
  });
});
