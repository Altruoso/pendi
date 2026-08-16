import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  CARD_DEFINITIONS,
  type CardDefinition,
  renderCard,
} from '@pendi/card-images';
import { CardImageRepository } from '@pendi/data';
import {
  type CardImageRef,
  type CreateCardImageRequest,
  resolveAppearancePrefs,
} from '@pendi/types';
import {
  type CardMintPolicy,
  WatchingCardMintPolicy,
  authorizeCardMint,
} from './card-mint-policy';

/**
 * The card registry, as an injected dependency rather than a direct import.
 *
 * The service reads `@pendi/card-images`'s registry in production — that is the
 * default provider — but taking it as a dependency is what lets a test exercise
 * a kind the package has not shipped yet. That matters more than it sounds:
 * `watching` is the kind whose authorization rule is the whole reason
 * {@link WatchingCardMintPolicy} exists, and it is not in the registry today, so
 * without this seam the one rule most worth proving would have no way to be
 * reached by a test.
 */
export const CARD_REGISTRY = Symbol('CARD_REGISTRY');

/**
 * Every card the server can draw, keyed by wire name.
 *
 * `CardDefinition<unknown>` rather than a union of each card's spec: the
 * package deliberately keeps specs in separate declarations so two authors
 * adding two cards do not conflict, and a registry typed over a union here
 * would put that union back. The definition's members are declared as methods,
 * so a `CardDefinition<ProgressCardSpec>` is assignable to this — and the spec
 * is `unknown` at this layer anyway, because it arrived as JSON.
 */
export type CardRegistry = Readonly<Record<string, CardDefinition<unknown>>>;

/** The production registry. */
export const cardRegistry = (): CardRegistry =>
  CARD_DEFINITIONS as unknown as CardRegistry;

/** The bytes of one drawn card, ready to write to a response. */
export interface ServedCard {
  png: Buffer;
  /** Seconds this may be cached for — never past the row's own expiry. */
  maxAgeSeconds: number;
}

/**
 * How many rendered cards to hold in memory, and how much memory to give them.
 *
 * Both, not either: a bound on entries alone says nothing about bytes when a
 * card can be any size, and a bound on bytes alone lets a flood of tiny cards
 * grow the map without limit. A reference card is ~18KB, so this is a few
 * thousand of them.
 */
const CACHE_MAX_ENTRIES = 512;
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

/**
 * How many id→digest memos to keep.
 *
 * Larger than the byte cache because an entry is two short strings rather than
 * a PNG, and a memo whose bytes have been evicted still saves nothing — so this
 * only needs to outlive the cache it points into, not bound it.
 */
const MEMO_MAX_ENTRIES = 4096;

/** The capability token's shape: 128 bits, lowercase hex. */
const ID_PATTERN = /^[0-9a-f]{32}$/;

/**
 * Serving and minting card images.
 *
 * Read docs/CARD_IMAGES.md §"Serving the bytes" before changing anything here;
 * the two routes have opposite postures on purpose and the asymmetry is the
 * design, not an oversight.
 */
@Injectable()
export class CardsService {
  private readonly log = new Logger(CardsService.name);

  /**
   * Rendered bytes, keyed by {@link RenderedCard.digest}.
   *
   * Keyed by DIGEST and not by card id, which buys the thing a per-id cache
   * cannot: two people who mint the same picture in the same theme share one
   * entry. The digest covers the resolved drawing inputs and the package's
   * render revision, so a card corrected by a package change stops matching its
   * old key rather than serving yesterday's bytes.
   */
  private readonly bytesByDigest = new Map<string, Buffer>();
  private cachedBytes = 0;

  /**
   * Which digest a given card id rendered to, once we have found out.
   *
   * The digest is computed BY `renderCard`, so it cannot be known before the
   * first render; this is the memo that makes every later request for the same
   * id a lookup instead of a re-render. It is deliberately in-process and is
   * never written back to the row: the serve route is unauthenticated, and a GET
   * that wrote to the database on a valid id but not on an invalid one would be
   * exactly the side-effect oracle {@link renderById} exists to avoid.
   */
  private readonly digestById = new Map<string, string>();

  private readonly policies: Readonly<Record<string, CardMintPolicy>>;

  constructor(
    private readonly rows: CardImageRepository,
    watching: WatchingCardMintPolicy,
    @Inject(CARD_REGISTRY) private readonly registry: CardRegistry,
  ) {
    this.policies = { watching };
  }

  /**
   * Mint a card and return the URL that will serve it.
   *
   * Nothing is rendered here. The row records what to draw and the first GET
   * draws it, so a card nobody looks at costs no storage — docs/CARD_IMAGES.md
   * §"The contract".
   */
  async mint(
    userId: string,
    req: CreateCardImageRequest,
    apiRoot: string,
  ): Promise<CardImageRef> {
    const definition = this.registry[req.kind];
    // An unknown kind is refused AT THE DOOR rather than stored and 404'd on
    // read. Both are safe, but a row that can never be served is a row that
    // will be found later by someone wondering why a link is dead, and the
    // client asking for it has made a plain mistake worth being told about.
    if (!definition) {
      throw new BadRequestException(`Unknown card kind: ${req.kind}`);
    }

    const mintable = await authorizeCardMint(
      this.policies,
      req.kind,
      userId,
      req.spec,
    );
    // Not `Forbidden`: nobody may mint this kind, not just this caller. It means
    // a card was added to the package's registry without being classified in
    // card-mint-policy.ts, and the message says so because the person who sees
    // it is the one who added the card.
    if (!mintable) {
      throw new BadRequestException(
        `Card kind "${req.kind}" has no mint policy — classify it in card-mint-policy.ts before minting it.`,
      );
    }

    // The alt text is required on the way out, and computing it here doubles as
    // the only spec validation this layer can honestly do: a card owns its own
    // schema and does not export one, but `alt` reads the spec, so a spec this
    // card cannot read fails now — at the door, with a session attached — rather
    // than at render time on an unauthenticated route that must answer 404 to
    // everything.
    let alt: string;
    try {
      alt = definition.alt(req.spec);
    } catch {
      throw new BadRequestException(
        `That spec is not a valid ${req.kind} card.`,
      );
    }

    // 128 bits from the platform CSPRNG. Hex rather than base64url so the token
    // is unambiguous in a URL, a filename and a SurrealDB record id alike, with
    // nothing to escape anywhere.
    const id = randomBytes(16).toString('hex');
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + req.ttlSeconds * 1000,
    ).toISOString();

    await this.rows.mint({
      id,
      user: userId,
      kind: req.kind,
      spec: req.spec,
      appearance: req.appearance,
      createdAt: now.toISOString(),
      expiresAt,
    });

    return { id, url: `${apiRoot}/cards/${id}.png`, alt, expiresAt };
  }

  /**
   * Draw (or recall) the card behind a capability token.
   *
   * **Returns `null` for every way this can fail, and that is the contract.**
   * Unknown id, expired card, malformed token, a row naming a kind nobody
   * serves, and a render that threw all come back the same way, so the caller
   * has one answer to give and cannot accidentally give a different one. The
   * reasons, since each is a different argument:
   *
   *  - *unknown vs expired* is the one that actually matters. Telling them apart
   *    would confirm that a guessed token once existed, which is information
   *    about somebody else's card. Both do exactly one lookup and no render.
   *  - *malformed* returns before the lookup, so it is measurably faster — and
   *    that leaks nothing, because a caller already knows whether the token they
   *    sent was well formed. What would leak is a fast answer for a token that
   *    IS well formed, and there is no such path here.
   *  - *unservable kind* is docs/CARD_IMAGES.md's "a row naming a kind nobody
   *    serves is a 404, not a crash" — reachable if a card is withdrawn from the
   *    registry while links to it are still live.
   *  - *render failure* answers 404 rather than 500 for the same
   *    indistinguishability reason, since a 500 on a real id and a 404 on an
   *    unknown one is an oracle. It is logged at error level precisely because
   *    that swallows a genuine fault: if every card starts 404ing, the log is
   *    where the difference between "expired" and "broken" still exists.
   */
  async renderById(id: string): Promise<ServedCard | null> {
    if (!ID_PATTERN.test(id)) return null;

    const row = await this.rows.byId(id);
    if (!row) return null;

    const remainingMs = Date.parse(row.expiresAt) - Date.now();
    // `NaN` for an unparseable stamp fails this comparison, which is the safe
    // direction: a row whose expiry cannot be read is treated as expired.
    if (!(remainingMs > 0)) return null;

    const definition = this.registry[row.kind];
    if (!definition) return null;

    const maxAgeSeconds = Math.floor(remainingMs / 1000);

    const known = this.digestById.get(id);
    if (known) {
      const hit = this.bytesByDigest.get(known);
      if (hit) {
        this.touch(known);
        return { png: hit, maxAgeSeconds };
      }
    }

    try {
      // The stored blob goes through `resolveAppearancePrefs`, never straight
      // into the renderer: it falls back to Dawn on anything unreadable, so a
      // preference written by an older client cannot be the reason a card fails
      // to draw. The renderer itself indexes its font table by the appearance's
      // font value and would throw on one it does not know.
      const rendered = await renderCard(
        definition,
        row.spec,
        resolveAppearancePrefs(row.appearance),
      );
      this.remember(id, rendered.digest, rendered.png);
      return { png: rendered.png, maxAgeSeconds };
    } catch (err) {
      this.log.error(
        `Failed to render card ${row.kind} (${id}): ${String(err)}`,
      );
      return null;
    }
  }

  /** Move a digest to the fresh end of the LRU. */
  private touch(digest: string): void {
    const bytes = this.bytesByDigest.get(digest);
    if (!bytes) return;
    this.bytesByDigest.delete(digest);
    this.bytesByDigest.set(digest, bytes);
  }

  /** Record a render and evict oldest-first until both bounds hold. */
  private remember(id: string, digest: string, png: Buffer): void {
    this.digestById.set(id, digest);
    if (!this.bytesByDigest.has(digest)) {
      this.bytesByDigest.set(digest, png);
      this.cachedBytes += png.byteLength;
    } else {
      this.touch(digest);
    }

    while (
      this.bytesByDigest.size > CACHE_MAX_ENTRIES ||
      this.cachedBytes > CACHE_MAX_BYTES
    ) {
      const oldest = this.bytesByDigest.keys().next();
      if (oldest.done) break;
      const evicted = this.bytesByDigest.get(oldest.value);
      this.bytesByDigest.delete(oldest.value);
      this.cachedBytes -= evicted?.byteLength ?? 0;
      // The id→digest memo is left alone. A stale entry costs one failed cache
      // lookup and then re-renders, which is the same work a cold id does;
      // sweeping it would mean a reverse index for no gain.
    }

    // The memo is bounded on its own account. It holds two short strings per
    // served id and would otherwise grow for the lifetime of the process — one
    // entry per card anybody ever looked at, which on an unauthenticated route
    // is one entry per request an attacker cares to make.
    while (this.digestById.size > MEMO_MAX_ENTRIES) {
      const oldest = this.digestById.keys().next();
      if (oldest.done) break;
      this.digestById.delete(oldest.value);
    }
  }
}
