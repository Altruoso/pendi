/**
 * Curated RSS/Atom feeds, tagged by interest. The reader's "recommended"
 * surface matches these against the user's goals/hobbies/amenities tags
 * (optionally re-ranked by the AI when a key is configured). URLs are
 * validated at subscribe time, so a drifted feed fails gracefully.
 */
export interface FeedPreset {
  id: string;
  title: string;
  url: string;
  siteUrl?: string;
  /** Interest tags matched against the user's goals/hobbies/amenities. */
  tags: string[];
  blurb?: string;
  /** Region this feed is most relevant to (ISO code); omitted = global. */
  regions?: string[];
}

export const FEED_PRESETS: FeedPreset[] = [
  // ── Anime & manga ──────────────────────────────────────────────────────────
  {
    id: "feed-ann",
    title: "Anime News Network",
    url: "https://www.animenewsnetwork.com/all/rss.xml",
    siteUrl: "https://www.animenewsnetwork.com",
    tags: ["anime", "manga", "gaming"],
    blurb: "The paper of record for anime & manga news.",
  },
  {
    id: "feed-mal-news",
    title: "MyAnimeList News",
    url: "https://myanimelist.net/rss/news.xml",
    siteUrl: "https://myanimelist.net",
    tags: ["anime", "manga"],
  },
  // ── Gaming ─────────────────────────────────────────────────────────────────
  {
    id: "feed-polygon",
    title: "Polygon",
    url: "https://www.polygon.com/rss/index.xml",
    siteUrl: "https://www.polygon.com",
    tags: ["gaming", "play"],
  },
  {
    id: "feed-eurogamer",
    title: "Eurogamer",
    url: "https://www.eurogamer.net/feed",
    siteUrl: "https://www.eurogamer.net",
    tags: ["gaming", "play"],
  },
  {
    id: "feed-rps",
    title: "Rock Paper Shotgun",
    url: "https://www.rockpapershotgun.com/feed",
    siteUrl: "https://www.rockpapershotgun.com",
    tags: ["gaming", "pc"],
  },
  // ── Tech ───────────────────────────────────────────────────────────────────
  {
    id: "feed-verge",
    title: "The Verge",
    url: "https://www.theverge.com/rss/index.xml",
    siteUrl: "https://www.theverge.com",
    tags: ["tech"],
  },
  {
    id: "feed-ars",
    title: "Ars Technica",
    url: "https://feeds.arstechnica.com/arstechnica/index",
    siteUrl: "https://arstechnica.com",
    tags: ["tech", "science"],
  },
  {
    id: "feed-hn",
    title: "Hacker News",
    url: "https://news.ycombinator.com/rss",
    siteUrl: "https://news.ycombinator.com",
    tags: ["tech", "programming", "focus"],
  },
  // ── Science & ideas ────────────────────────────────────────────────────────
  {
    id: "feed-quanta",
    title: "Quanta Magazine",
    url: "https://www.quantamagazine.org/feed/",
    siteUrl: "https://www.quantamagazine.org",
    tags: ["science", "reading", "study"],
    blurb: "Deep, beautiful science writing.",
  },
  {
    id: "feed-nasa",
    title: "NASA News",
    url: "https://www.nasa.gov/feed/",
    siteUrl: "https://www.nasa.gov",
    tags: ["science", "space"],
  },
  // ── Art & making ───────────────────────────────────────────────────────────
  {
    id: "feed-colossal",
    title: "Colossal",
    url: "https://www.thisiscolossal.com/feed/",
    siteUrl: "https://www.thisiscolossal.com",
    tags: ["art", "create"],
    blurb: "Daily art and visual culture — fuel for your own work.",
  },
  // ── Fitness & wellbeing ────────────────────────────────────────────────────
  {
    id: "feed-nerd-fitness",
    title: "Nerd Fitness",
    url: "https://www.nerdfitness.com/blog/feed/",
    siteUrl: "https://www.nerdfitness.com",
    tags: ["fitness", "exercise"],
  },
  // ── News (general) ─────────────────────────────────────────────────────────
  {
    id: "feed-bbc-world",
    title: "BBC News (World)",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    siteUrl: "https://www.bbc.com/news",
    tags: ["news"],
  },
  {
    id: "feed-aljazeera",
    title: "Al Jazeera",
    url: "https://www.aljazeera.com/xml/rss/all.xml",
    siteUrl: "https://www.aljazeera.com",
    tags: ["news"],
  },
  // ── India ──────────────────────────────────────────────────────────────────
  {
    id: "feed-the-hindu",
    title: "The Hindu — National",
    url: "https://www.thehindu.com/news/national/feeder/default.rss",
    siteUrl: "https://www.thehindu.com",
    tags: ["news"],
    regions: ["IN"],
  },
  {
    id: "feed-toi-top",
    title: "Times of India — Top Stories",
    url: "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    siteUrl: "https://timesofindia.indiatimes.com",
    tags: ["news"],
    regions: ["IN"],
  },
  {
    id: "feed-pib",
    title: "PIB — Govt. of India Releases",
    url: "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3",
    siteUrl: "https://pib.gov.in",
    tags: ["news", "exam", "government"],
    regions: ["IN"],
    blurb: "Official releases — useful current-affairs source for exam prep.",
  },
];

/** Feeds matching the user's interest tags (and region), best matches first. */
export function recommendFeeds(opts: {
  /** Interest tags gathered from goals/hobbies/amenities. */
  interests: string[];
  region?: string;
  /** Feed URLs already subscribed — hidden from recommendations. */
  exclude?: string[];
  presets?: FeedPreset[];
}): FeedPreset[] {
  const interests = new Set(opts.interests.map((t) => t.toLowerCase()));
  const excluded = new Set((opts.exclude ?? []).map((u) => u.toLowerCase()));
  return (opts.presets ?? FEED_PRESETS)
    .filter((f) => !excluded.has(f.url.toLowerCase()))
    .filter(
      (f) => !f.regions || (opts.region && f.regions.includes(opts.region)),
    )
    .map((f) => ({
      feed: f,
      score:
        f.tags.reduce(
          (n, t) => n + (interests.has(t.toLowerCase()) ? 1 : 0),
          0,
        ) +
        // General news is a reasonable default even with no tag overlap.
        (f.tags.includes("news") ? 0.5 : 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ feed }) => feed);
}
