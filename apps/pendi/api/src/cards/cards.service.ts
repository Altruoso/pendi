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
 * a kind on terms it chooses. `watching` ships in the package now, so the seam
 * is no longer what makes {@link WatchingCardMintPolicy} reachable; it is what
 * lets `cards.service.spec.ts` drive the consent rules through a stub card
 * without paying satori's rasterising cost on every refusal, and what will let
 * the next card's policy be proved before that card is written.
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

/**
 * The production registry.
 *
 * Assigned directly, with no cast. That is the point: `CARD_DEFINITIONS` is
 * assignable to {@link CardRegistry} exactly while every card in the package
 * really is a `CardDefinition`, so this line is the compile-time check that the
 * package's registry and this server's idea of a card have not drifted. An
 * `as unknown as` hop here would silence it, and the failure it silences would
 * land at render time on the unauthenticated route — which answers 404 to
 * everything, so the only trace would be a line in a log.
 */
export const cardRegistry = (): CardRegistry => CARD_DEFINITIONS;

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
 * How many cards may be rasterising at once.
 *
 * **What this does and does not buy, stated plainly, because it is easy to
 * overclaim.** A render is ~124ms of mostly-synchronous CPU (satori's layout is
 * JS and blocks the loop; resvg is native). A bound cannot make that work
 * cheaper and cannot stop the loop being busy while it happens. What it bounds
 * is how many decoded PNGs and Yoga trees exist simultaneously, and how many
 * native rasteriser threads are alive — the difference between a busy process
 * and one whose memory grows with its inbound request rate.
 *
 * The control that actually removes work is {@link CardsService.inFlight}: the
 * public URL for one card is the artifact this whole feature exists to produce,
 * so the realistic flood is N fetches of the SAME id, and those collapse to one
 * render regardless of this number.
 *
 * There is deliberately NO refusal path attached to this limit — no queue cap,
 * no shedding. A refusal reachable only after the row resolved would answer
 * differently for a real token than for a guessed one, which is precisely the
 * oracle {@link CardsService.renderById} is built to avoid. Waiting longer is
 * the honest degradation; answering "busy" only to real cards is not.
 */
const MAX_CONCURRENT_RENDERS = 2;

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
   * cannot: two people who mint the same picture in the same theme can share one
   * entry. The digest covers the whole `spec`, the resolved appearance axes and
   * the package's render revision, so a card corrected by a package change stops
   * matching its old key rather than serving yesterday's bytes.
   *
   * "Can share", not "do": the spec is covered WHOLE, and for `watching` that
   * includes three fields no pixel depends on — a comparison id, a viewer id and
   * an id per drawn row. Two identical-looking cards naming different people
   * therefore get separate entries. That is the safe direction (a missed hit,
   * never another person's bytes) and it is argued where the digest is computed,
   * in `render.ts`.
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

  /**
   * Renders currently running, keyed by card id, so concurrent fetches of one
   * card share a single one.
   *
   * **The cache alone does not do this, and the gap is the whole reason this
   * exists.** A cache entry is written when a render FINISHES; every request
   * arriving before that misses and starts its own. The load this feature is
   * built to attract is exactly that shape — one public URL posted into a
   * channel, then every reader's client and the platform's image proxy fetching
   * it at once — so the un-deduplicated cost of a card's first moment is N
   * renders of one identical picture.
   *
   * Keyed by id rather than digest because the digest is not known until the
   * render that computes it has finished, which is precisely the window being
   * closed. Cleared in `finally`, so a render that throws frees the slot and the
   * next request retries rather than joining a dead promise.
   */
  private readonly inFlight = new Map<string, Promise<Buffer | null>>();

  /** Renders in progress, and the queue waiting for a slot — see
   *  {@link MAX_CONCURRENT_RENDERS}. */
  private active = 0;
  private readonly waiting: Array<() => void> = [];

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

    // `maxAgeSeconds` is computed per request and deliberately NOT shared by the
    // dedup below: two callers may join one render and still be told different
    // remaining lifetimes, which is correct — what they share is the picture,
    // not the clock.
    const png = await this.drawOnce(id, definition, row);
    return png ? { png, maxAgeSeconds } : null;
  }

  /** Join the render already running for this id, or start the only one. */
  private drawOnce(
    id: string,
    definition: CardDefinition<unknown>,
    row: { kind: string; spec: unknown; appearance: unknown },
  ): Promise<Buffer | null> {
    const running = this.inFlight.get(id);
    if (running) return running;
    const work = this.draw(id, definition, row).finally(() => {
      this.inFlight.delete(id);
    });
    this.inFlight.set(id, work);
    return work;
  }

  /** Rasterise one card, behind the concurrency bound. */
  private async draw(
    id: string,
    definition: CardDefinition<unknown>,
    row: { kind: string; spec: unknown; appearance: unknown },
  ): Promise<Buffer | null> {
    await this.acquire();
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
      return rendered.png;
    } catch (err) {
      this.log.error(
        `Failed to render card ${row.kind} (${id}): ${String(err)}`,
      );
      return null;
    } finally {
      this.release();
    }
  }

  /**
   * Take a render slot, waiting in FIFO order when all are busy.
   *
   * A waiter is enqueued whenever anybody is already queued, even if a slot
   * looks free, so a steady arrival rate cannot starve whoever has been waiting
   * longest.
   */
  private acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT_RENDERS && this.waiting.length === 0) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  /** Hand the slot to the next waiter, or give it back. Never both — passing it
   *  on directly is what keeps {@link active} from being briefly under-counted
   *  and letting an extra render start. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.active -= 1;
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
