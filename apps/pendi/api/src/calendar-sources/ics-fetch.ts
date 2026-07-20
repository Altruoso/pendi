import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Fetching a URL the USER typed, from inside our network, is textbook SSRF: the
 * attacker picks the destination and we hold the credentials/positioning. Every
 * defence in this file exists because the naive `fetch(url)` version of it hands
 * an attacker a request forger sitting inside the API's network namespace.
 *
 * The controls, in order of what they stop:
 *
 *  1. SCHEME ALLOW-LIST — only http/https survive (`webcal:` is normalized to
 *     https, since that is all it ever meant). `file:`, `data:`, `gopher:` and
 *     friends are rejected outright.
 *  2. RESOLVED-ADDRESS DENY-LIST — we resolve the hostname ourselves and reject
 *     if ANY answer is loopback/private/link-local/CGNAT/multicast/reserved.
 *     Checking the literal alone is useless: `evil.com` resolving to
 *     `169.254.169.254` is the entire cloud-metadata attack.
 *  3. PINNED CONNECT — we then connect to the exact address we validated, via a
 *     custom `lookup`. This is what closes DNS REBINDING: without it, the name
 *     can resolve to a public IP for our check and to 127.0.0.1 microseconds
 *     later for the actual socket. `node:http` is used rather than `fetch`
 *     precisely because it exposes this hook.
 *  4. PER-HOP REVALIDATION — redirects are followed manually and each hop runs
 *     the full check again. A public URL 302-ing to `http://10.0.0.5/` is the
 *     easy bypass of a one-shot check.
 *  5. BUDGETS — redirect count, byte ceiling (enforced while streaming, so we
 *     abort mid-body rather than after buffering gigabytes), and a wall-clock
 *     timeout.
 *
 * Errors are deliberately generic: the upstream body is NEVER echoed back to the
 * client, because that would turn a blocked request into a blind-SSRF oracle.
 */

/** Wall-clock ceiling for the whole fetch, redirects included. */
const TOTAL_TIMEOUT_MS = 15_000;
/** Idle-socket ceiling for a single hop. */
const SOCKET_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
/** Response ceiling. A 5 MB ICS is already an enormous calendar. */
export const MAX_ICS_BYTES = 5 * 1024 * 1024;

/** Thrown for anything the user can act on; the message is safe to display. */
export class IcsFetchError extends Error {}

const PRIVATE_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
]);

/** Parse a dotted-quad into its four octets, or null. */
function v4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedV4(ip: string): boolean {
  const o = v4Octets(ip);
  if (!o) return true; // unparseable — refuse rather than guess
  const [a, b] = o;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 CGNAT
  if (a === 169 && b === 254) return true; // link-local incl. 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 192 && o[1] === 0 && o[2] === 0) return true; // 192.0.0/24 IETF
  if (a === 192 && o[1] === 0 && o[2] === 2) return true; // TEST-NET-1
  if (a === 192 && o[1] === 88 && o[2] === 99) return true; // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && o[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && o[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isBlockedV6(raw: string): boolean {
  const ip = raw.toLowerCase().split('%')[0]; // strip zone id
  // IPv4-mapped (::ffff:1.2.3.4) and NAT64 (64:ff9b::1.2.3.4) tunnel straight
  // through to v4 space, so unwrap and judge them as v4.
  const embedded = ip.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (embedded) return isBlockedV4(embedded[1]);
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) return true; // hex-form v4-mapped
  const head = ip.split(':')[0];
  const first = Number.parseInt(head || '0', 16);
  if (!Number.isFinite(first)) return true;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (head === '64' && ip.startsWith('64:ff9b')) return true; // NAT64 prefix
  return false;
}

/** True when an address belongs to space the API must never be aimed at. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

/**
 * Normalize a user-supplied calendar URL to something we are willing to fetch.
 * Pure and synchronous, so the create/update endpoints can reject a bad scheme
 * immediately instead of at the next poll.
 */
export function normalizeCalendarUrl(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) throw new IcsFetchError('Add the calendar’s address first.');
  // `webcal://` is not a real scheme — it is https with a "subscribe" hint, and
  // it is what Apple/Google hand users when they click "subscribe".
  const swapped = /^webcals?:\/\//i.test(trimmed)
    ? trimmed.replace(/^webcals?:\/\//i, 'https://')
    : trimmed;
  let url: URL;
  try {
    url = new URL(swapped);
  } catch {
    throw new IcsFetchError('That doesn’t look like a web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new IcsFetchError('Only http, https and webcal addresses work here.');
  }
  return url.toString();
}

/** Resolve + vet a hostname, returning the addresses we are willing to dial. */
async function resolvePublicAddresses(
  hostname: string,
): Promise<{ address: string; family: number }[]> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (PRIVATE_HOSTNAMES.has(host) || host.endsWith('.localhost')) {
    throw new IcsFetchError('That address points back at this server.');
  }

  // A literal IP never goes near the resolver.
  if (isIP(host)) {
    if (isBlockedAddress(host)) {
      throw new IcsFetchError('That address points to a private network.');
    }
    return [{ address: host, family: isIP(host) }];
  }

  let answers: { address: string; family: number }[];
  try {
    answers = await dnsLookup(host, { all: true });
  } catch {
    throw new IcsFetchError('We couldn’t find that address.');
  }
  if (!answers.length) {
    throw new IcsFetchError('We couldn’t find that address.');
  }
  // ALL answers must be public: a name that returns one public and one private
  // address is a rebinding setup, and we do not get to choose which the OS picks
  // — so we refuse rather than gamble.
  for (const a of answers) {
    if (isBlockedAddress(a.address)) {
      throw new IcsFetchError('That address points to a private network.');
    }
  }
  return answers;
}

interface HopResult {
  status: number;
  location?: string;
  body?: string;
}

/** What a `net.connect` lookup hook may be handed back. */
type LookupCb = (
  err: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

/**
 * The connect-time resolver stub that pins us to an already-vetted address.
 *
 * It MUST honour `options.all`. Node >= 20 turns on `autoSelectFamily` (Happy
 * Eyeballs) by default, and that path calls a custom `lookup` with
 * `{ all: true }` and expects an ARRAY of `{address, family}` back. Answering
 * with the `(address, family)` scalar form makes Node reject the connection
 * with `ERR_INVALID_IP_ADDRESS` before a single packet leaves — which silently
 * broke EVERY subscription-URL fetch while the SSRF tests stayed green, because
 * those exercise the reject paths and throw before they ever connect.
 *
 * Exported so a test can pin the contract directly; the socket-level behaviour
 * it guards is otherwise only observable against a real remote host.
 */
export function pinnedLookup(pinned: { address: string; family: number }) {
  return (_hostname: string, options: unknown, cb: LookupCb): void => {
    const all =
      typeof options === 'object' &&
      options !== null &&
      (options as { all?: boolean }).all === true;
    if (all) {
      cb(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    cb(null, pinned.address, pinned.family);
  };
}

/** One HTTP hop, pinned to a pre-validated address, size- and time-bounded. */
function hop(
  url: URL,
  pinned: { address: string; family: number },
  deadline: number,
): Promise<HopResult> {
  return new Promise<HopResult>((rawResolve, rawReject) => {
    const isHttps = url.protocol === 'https:';

    // `timeout` below is Node's SOCKET timeout: it is an IDLE timer that resets
    // on every byte. A server that answers 200 and then drips one byte every
    // few seconds never trips it and never reaches MAX_ICS_BYTES in bounded
    // time, so the promise would simply never settle — wedging the serial
    // poller (and its 55-minute lock) for every other user. This timer is the
    // real wall-clock abort for the whole hop, armed once and cleared on settle.
    let settled = false;
    let abortTimer: NodeJS.Timeout | undefined;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (abortTimer) clearTimeout(abortTimer);
      fn();
    };
    const resolve = (v: HopResult) => settle(() => rawResolve(v));
    const reject = (e: unknown) => settle(() => rawReject(e));

    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        // Never follow a redirect implicitly — every hop is re-vetted above.
        headers: {
          accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
          'user-agent': 'Pendi-Calendar-Sync/1.0',
          'accept-encoding': 'identity',
        },
        timeout: Math.min(
          SOCKET_TIMEOUT_MS,
          Math.max(1, deadline - Date.now()),
        ),
        // THE rebinding defence: bypass the resolver at connect time and dial
        // the exact address we already vetted. Without this, the check above is
        // advisory only.
        lookup: pinnedLookup(pinned),
      },
      (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          const location = res.headers.location;
          res.resume(); // drain, don't buffer a redirect body
          resolve({
            status,
            location: typeof location === 'string' ? location : undefined,
          });
          return;
        }
        if (status !== 200) {
          res.resume();
          // The upstream body is NEVER surfaced — it would make this a
          // blind-SSRF oracle. Only the status code leaves.
          resolve({ status });
          return;
        }

        let bytes = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_ICS_BYTES) {
            res.destroy();
            req.destroy();
            reject(
              new IcsFetchError(
                'That calendar is too large to import (over 5 MB).',
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({ status, body: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', () =>
          reject(new IcsFetchError('The calendar stopped responding.')),
        );
      },
    );

    abortTimer = setTimeout(
      () => {
        reject(new IcsFetchError('The calendar took too long to respond.'));
        req.destroy();
      },
      Math.max(1, deadline - Date.now()),
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new IcsFetchError('The calendar took too long to respond.'));
    });
    req.on('error', () => {
      reject(new IcsFetchError('We couldn’t reach that calendar.'));
    });
    req.end();
  });
}

/**
 * Fetch an ICS document from a user-supplied subscription URL, with every
 * control described at the top of this file applied. Returns the raw text;
 * throws `IcsFetchError` with a user-safe message on any refusal.
 */
export async function fetchIcsText(rawUrl: string): Promise<string> {
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  let current = new URL(normalizeCalendarUrl(rawUrl));

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (Date.now() >= deadline) {
      throw new IcsFetchError('The calendar took too long to respond.');
    }
    // Re-vetted on EVERY hop, not just the first.
    const [pinned] = await resolvePublicAddresses(current.hostname);
    const res = await hop(current, pinned, deadline);

    if (res.status >= 300 && res.status < 400) {
      if (!res.location) {
        throw new IcsFetchError('That calendar redirected us nowhere.');
      }
      let next: URL;
      try {
        next = new URL(res.location, current);
      } catch {
        throw new IcsFetchError('That calendar redirected somewhere invalid.');
      }
      // A redirect can change the scheme too — re-run the allow-list.
      current = new URL(normalizeCalendarUrl(next.toString()));
      continue;
    }

    if (res.status === 200 && res.body !== undefined) return res.body;

    if (res.status === 401 || res.status === 403) {
      throw new IcsFetchError(
        'That calendar needs permission — make sure the link is the public/secret address.',
      );
    }
    if (res.status === 404) {
      throw new IcsFetchError('That calendar address doesn’t exist any more.');
    }
    throw new IcsFetchError(
      `That calendar responded with an error (${res.status || 'no response'}).`,
    );
  }

  throw new IcsFetchError('That calendar redirected too many times.');
}
