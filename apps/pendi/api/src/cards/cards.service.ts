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

/** Injected rather than imported so a test can drive the consent rules through a
 *  stub card without paying satori's rasterising cost on every refusal. */
export const CARD_REGISTRY = Symbol('CARD_REGISTRY');

/**
 * `CardDefinition<unknown>` rather than a union of each card's spec: the package
 * keeps specs in separate declarations so two authors adding two cards do not
 * conflict, and a union here would put that back. The spec is `unknown` at this
 * layer anyway, because it arrived as JSON.
 */
export type CardRegistry = Readonly<Record<string, CardDefinition<unknown>>>;

/**
 * Assigned with NO cast, deliberately: this line is the compile-time check that
 * the package's registry and this server's idea of a card have not drifted. An
 * `as unknown as` hop would silence it, and what it silences lands at render
 * time on the unauthenticated route — which answers 404 to everything, so the
 * only trace would be a log line.
 */
export const cardRegistry = (): CardRegistry => CARD_DEFINITIONS;

export interface ServedCard {
  png: Buffer;
  /** Never past the row's own expiry. */
  maxAgeSeconds: number;
}

/** Both bounds, not either: entries alone says nothing about bytes when a card
 *  can be any size, and bytes alone lets a flood of tiny cards grow the map. */
const CACHE_MAX_ENTRIES = 512;
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

const MEMO_MAX_ENTRIES = 4096;

/** The capability token's shape: 128 bits, lowercase hex. */
const ID_PATTERN = /^[0-9a-f]{32}$/;

/**
 * This bounds MEMORY, not CPU: satori's layout is synchronous JS, so the loop is
 * busy either way, and what a bound buys is how many decoded PNGs and Yoga trees
 * exist at once. The control that removes work is {@link CardsService.inFlight}.
 *
 * There is deliberately NO refusal path attached — no queue cap, no shedding. A
 * refusal reachable only after the row resolved would answer differently for a
 * real token than for a guessed one, which is exactly the oracle
 * {@link CardsService.renderById} is built to avoid.
 */
const MAX_CONCURRENT_RENDERS = 2;

/**
 * Serving and minting card images. Read docs/CARD_IMAGES.md §"Serving the bytes"
 * first: the two routes have opposite postures on purpose.
 */
@Injectable()
export class CardsService {
  private readonly log = new Logger(CardsService.name);

  /**
   * Keyed by DIGEST, not card id, so two people who mint the same picture in the
   * same theme share one entry. The digest covers the whole `spec`, the resolved
   * appearance and the package's render revision, so a card corrected by a
   * package change stops matching its old key. Because the spec is covered
   * WHOLE, two identical-looking cards naming different people get separate
   * entries — the safe direction: a missed hit, never another person's bytes.
   */
  private readonly bytesByDigest = new Map<string, Buffer>();
  private cachedBytes = 0;

  /**
   * Deliberately in-process and never written back to the row: the serve route
   * is unauthenticated, and a GET that wrote to the database on a valid id but
   * not on an invalid one is exactly the side-effect oracle {@link renderById}
   * exists to avoid.
   */
  private readonly digestById = new Map<string, string>();

  /**
   * **The cache alone does not dedupe, and the gap is why this exists.** A cache
   * entry is written when a render FINISHES, so every request arriving before
   * that starts its own — and this feature's characteristic load is one public
   * URL posted into a channel and fetched at once by every reader's client and
   * the platform's image proxy.
   *
   * Keyed by id rather than digest, because the digest is not known until the
   * render that computes it finishes, which is the window being closed.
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
   * Nothing is rendered here: the row records what to draw and the first GET
   * draws it, so a card nobody looks at costs no storage (docs/CARD_IMAGES.md
   * §"The contract").
   */
  async mint(
    userId: string,
    req: CreateCardImageRequest,
    apiRoot: string,
  ): Promise<CardImageRef> {
    const definition = this.registry[req.kind];
    // At the door rather than stored and 404'd on read: both are safe, but a
    // row that can never be served outlives the mistake that made it.
    if (!definition) {
      throw new BadRequestException(`Unknown card kind: ${req.kind}`);
    }

    const mintable = await authorizeCardMint(
      this.policies,
      req.kind,
      userId,
      req.spec,
    );
    // Not `Forbidden`: nobody may mint this kind, not just this caller — a card
    // reached the package registry without being classified.
    if (!mintable) {
      throw new BadRequestException(
        `Card kind "${req.kind}" has no mint policy — classify it in card-mint-policy.ts before minting it.`,
      );
    }

    // Doubles as the only spec validation this layer can honestly do — a card
    // owns its schema and exports none, but `alt` reads the spec — so a bad spec
    // fails HERE, with a session attached, rather than at render time on a route
    // that must answer 404 to everything.
    let alt: string;
    try {
      alt = definition.alt(req.spec);
    } catch {
      throw new BadRequestException(
        `That spec is not a valid ${req.kind} card.`,
      );
    }

    // Hex rather than base64url, so the token is unambiguous in a URL, a
    // filename and a SurrealDB record id alike, with nothing to escape.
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
   * Unknown id, expired card, malformed token, an unservable kind and a render
   * that threw all come back identically, so the caller has one answer to give.
   * Telling unknown from expired would confirm that a guessed token once
   * existed; a 500 on a render failure would do the same against a 404 on an
   * unknown id. The render failure is logged at error level precisely because
   * the 404 swallows a genuine fault.
   *
   * A malformed token returns before the lookup and so is measurably faster,
   * which leaks nothing — the caller already knows their token was malformed.
   * What would leak is a fast answer for a WELL-FORMED one, and there is no such
   * path here.
   */
  async renderById(id: string): Promise<ServedCard | null> {
    if (!ID_PATTERN.test(id)) return null;

    const row = await this.rows.byId(id);
    if (!row) return null;

    const remainingMs = Date.parse(row.expiresAt) - Date.now();
    // `NaN` fails this comparison, so a row whose expiry cannot be read is
    // treated as expired.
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

    // Per request, and deliberately NOT shared by the dedup below: two callers
    // join one render and are still told different remaining lifetimes. What
    // they share is the picture, not the clock.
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

  private async draw(
    id: string,
    definition: CardDefinition<unknown>,
    row: { kind: string; spec: unknown; appearance: unknown },
  ): Promise<Buffer | null> {
    await this.acquire();
    try {
      // Through `resolveAppearancePrefs`, never straight into the renderer,
      // which indexes its font table by the appearance's font value and would
      // throw on one it does not know.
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

  /** A waiter is enqueued whenever anybody is already queued, even if a slot
   *  looks free, so a steady arrival rate cannot starve the longest waiter. */
  private acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT_RENDERS && this.waiting.length === 0) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  /** Hand the slot on, or give it back — never both. Passing it on directly is
   *  what keeps {@link active} from being briefly under-counted. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.active -= 1;
  }

  private touch(digest: string): void {
    const bytes = this.bytesByDigest.get(digest);
    if (!bytes) return;
    this.bytesByDigest.delete(digest);
    this.bytesByDigest.set(digest, bytes);
  }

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
      // The id→digest memo is left alone: a stale entry costs one failed lookup
      // and a re-render, the same work a cold id does.
    }

    // Bounded on its own account: on an unauthenticated route this would
    // otherwise be one entry per request an attacker cares to make.
    while (this.digestById.size > MEMO_MAX_ENTRIES) {
      const oldest = this.digestById.keys().next();
      if (oldest.done) break;
      this.digestById.delete(oldest.value);
    }
  }
}
