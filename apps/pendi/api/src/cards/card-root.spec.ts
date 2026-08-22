import type { Request } from 'express';
import { cardRootFrom } from './card-root';

/**
 * The two callers that matter, as they actually arrive.
 *
 * `internal` is the chat bot: it reaches the API on the compose service name,
 * with no proxy in front and therefore no forwarded headers. `browser` is
 * somebody's own client coming through the edge, which is where the
 * request-derived answer is the right one.
 */
function reqFrom(host: string, headers: Record<string, string> = {}): Request {
  return {
    headers,
    protocol: 'http',
    originalUrl: '/api/cards',
    get: (name: string) => (name.toLowerCase() === 'host' ? host : undefined),
  } as unknown as Request;
}

const internal = () => reqFrom('api:3000');
const throughEdge = () =>
  reqFrom('app.example.com', {
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'app.example.com',
  });

describe('where a card picture will be reachable from', () => {
  it('uses the configured public API when the caller came in privately', () => {
    // The whole point: a bot minting over the compose network must not stamp
    // `api:3000` into a link Discord is going to fetch from the open internet.
    expect(
      cardRootFrom(internal(), {
        PUBLIC_API_URL: 'https://app.example.com/api',
      }),
    ).toBe('https://app.example.com/api');
  });

  it('still trusts the request when nothing is configured', () => {
    expect(cardRootFrom(throughEdge(), {})).toBe('https://app.example.com/api');
  });

  it('treats a blank setting as unset rather than as an empty origin', () => {
    // An operator who left `PUBLIC_API_URL=` in a file means "I have not set
    // this", and the alternative is every card link starting `/cards/…`.
    expect(cardRootFrom(throughEdge(), { PUBLIC_API_URL: '   ' })).toBe(
      'https://app.example.com/api',
    );
  });

  it('does not double the slash an operator pasted', () => {
    expect(
      cardRootFrom(internal(), {
        PUBLIC_API_URL: 'https://app.example.com/api/',
      }),
    ).toBe('https://app.example.com/api');
  });

  it('prefers configuration even when the request looks public', () => {
    // Deliberate: one deployment, one name for its API. Following the Host
    // header when it happens to look right would mean cards minted through the
    // edge and cards minted by the bot carry different origins for one picture.
    expect(
      cardRootFrom(throughEdge(), {
        PUBLIC_API_URL: 'https://cdn.example.com/api',
      }),
    ).toBe('https://cdn.example.com/api');
  });
});
