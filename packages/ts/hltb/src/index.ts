/**
 * @pendi/hltb — a tiny HowLongToBeat wrapper. Playtime estimates size game
 * pursuits honestly ("Beat Saber session" vs "an 80-hour RPG") and give the
 * AI a pace map: knowing a game's main/extras/completionist hours lets it
 * convert "I'm in act 3" into an hours estimate against the finish line.
 *
 * There is no official API. The site's own search flow (as of 2026) is a
 * two-step handshake: GET `/api/bleed/init` issues `{ token, hpKey, hpVal }`
 * (the token is bound to the requesting user-agent), then POST `/api/bleed`
 * carries them as `x-auth-token` / `x-hp-key` / `x-hp-val` headers with the
 * hp pair echoed into the body. A 403 means the token expired — re-init and
 * retry once, exactly like their frontend does. Every failure degrades to
 * null (the feature is decorative, never load-bearing), and a 404 latches
 * the client off for the process lifetime: the endpoint moved again, and
 * hammering it helps nobody.
 */

/** Aggregate playtimes for one game, in hours (halves), null when unknown. */
export interface HltbStats {
  /** HLTB's id — handy for de-duping and deep links. */
  id: number | null;
  /** The matched title as HLTB knows it. */
  name: string | null;
  /** Main story. */
  mainHours: number | null;
  /** Main + extras. */
  mainExtraHours: number | null;
  /** Completionist (everything). */
  completionistHours: number | null;
}

interface HltbSearchRow {
  game_id?: number;
  game_name?: string;
  comp_main?: number;
  comp_plus?: number;
  comp_100?: number;
}

interface BleedTokens {
  token: string;
  hpKey: string;
  hpVal: string;
}

const BASE = "https://howlongtobeat.com";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

const toHours = (seconds: number | undefined): number | null =>
  seconds && seconds > 0 ? Math.round((seconds / 3600) * 2) / 2 : null;

export interface HltbClientOptions {
  /** Per-request deadline (ms). Default 5000. */
  timeoutMs?: number;
  /** Override fetch (tests, custom agents). */
  fetchImpl?: typeof fetch;
}

export class HltbClient {
  private broken = false; // endpoint moved (404) — off for the process lifetime
  private tokens: BleedTokens | null = null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HltbClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** Full playtime stats for the best title match, or null when unavailable. */
  async stats(title: string): Promise<HltbStats | null> {
    if (this.broken) return null;
    try {
      const row = await this.search(title);
      if (!row) return null;
      const stats: HltbStats = {
        id: row.game_id ?? null,
        name: row.game_name ?? null,
        mainHours: toHours(row.comp_main),
        mainExtraHours: toHours(row.comp_plus),
        completionistHours: toHours(row.comp_100),
      };
      // A row with no numbers at all is no data.
      return (stats.mainHours ??
        stats.mainExtraHours ??
        stats.completionistHours)
        ? stats
        : null;
    } catch {
      return null;
    }
  }

  /** Back-compat convenience: just the main-story hours. */
  async mainHours(title: string): Promise<number | null> {
    return (await this.stats(title))?.mainHours ?? null;
  }

  private async search(
    title: string,
    retried = false,
  ): Promise<HltbSearchRow | null> {
    const tokens = this.tokens ?? (await this.init());
    if (!tokens) return null;

    const body: Record<string, unknown> = {
      searchType: "games",
      searchTerms: title.split(/\s+/).filter(Boolean),
      searchPage: 1,
      size: 1,
      searchOptions: {
        games: {
          userId: 0,
          platform: "",
          sortCategory: "popular",
          rangeCategory: "main",
          rangeTime: { min: null, max: null },
          gameplay: { perspective: "", flow: "", genre: "", difficulty: "" },
          rangeYear: { min: "", max: "" },
          modifier: "",
        },
        users: { sortCategory: "postcount" },
        lists: { sortCategory: "follows" },
        filter: "",
        sort: 0,
        randomizer: 0,
      },
      useCache: true,
      // Their frontend echoes the hp pair into the body alongside the headers.
      [tokens.hpKey]: tokens.hpVal,
    };

    const res = await this.fetchImpl(`${BASE}/api/bleed`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        referer: `${BASE}/`,
        origin: BASE,
        "user-agent": UA,
        "x-auth-token": tokens.token,
        "x-hp-key": tokens.hpKey,
        "x-hp-val": tokens.hpVal,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status === 403 && !retried) {
      // Token expired — refresh and retry once, like the site itself.
      this.tokens = null;
      return this.search(title, true);
    }
    if (!res.ok) {
      this.broken = res.status === 404;
      return null;
    }
    const parsed = (await res.json()) as { data?: HltbSearchRow[] };
    return parsed.data?.[0] ?? null;
  }

  private async init(): Promise<BleedTokens | null> {
    try {
      const res = await this.fetchImpl(
        `${BASE}/api/bleed/init?t=${Date.now()}`,
        {
          headers: { referer: `${BASE}/`, "user-agent": UA },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      if (!res.ok) {
        this.broken = res.status === 404;
        return null;
      }
      const json = (await res.json()) as Partial<BleedTokens>;
      if (!json.token || !json.hpKey || !json.hpVal) return null;
      this.tokens = {
        token: json.token,
        hpKey: json.hpKey,
        hpVal: json.hpVal,
      };
      return this.tokens;
    } catch {
      return null;
    }
  }
}
