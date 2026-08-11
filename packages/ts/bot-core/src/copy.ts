// Every user-facing string the bot can say, in one file.
//
// One file because tone is reviewable only in aggregate. Read top to bottom it
// should sound like one calm, warm person — not nine handlers each improvising.
// The rules it is written against are PRODUCT.md ("warm, calm, quietly
// capable… never nags, shames, or manufactures urgency") and DESIGN.md's
// "show, don't tell": copy earns its place by helping somebody ACT.
//
// Three habits that keep it honest:
//
// **Nothing is scored.** No streaks, no "you're behind", no red. A missed day
// is a normal part of a human life and the bot never mentions it unprompted.
//
// **An error says what to do next.** "Something went wrong" helps nobody. Where
// the server explains itself, we pass its words through verbatim inside a warm
// frame — the API's validation messages are written for humans and rewriting
// them into vaguer copy loses the only useful part.
//
// **It never narrates its own mechanics.** Not "I called the tracker endpoint",
// not "your session token expired" — those are our problems. The person hears
// what happened to their day.

/** Trim a user-supplied string for safe inclusion in a sentence. */
function short(s: string, max = 60): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * A window of days ahead, said the way a person would.
 *
 * The window STARTS today, so "the next 1 day" is not merely stilted, it is
 * wrong about which day it means. One day is today; two are today and tomorrow.
 */
function window(ahead: number): string {
  if (ahead <= 1) return "today";
  if (ahead === 2) return "today and tomorrow";
  return `the next ${ahead} days`;
}

/**
 * The media kinds, in words.
 *
 * `tv` needs more than a capital letter, and `fiction` needs more than that
 * again: on a card reading "Kind: Fiction" beside another reading "Kind: Book",
 * a person sees a genre rather than a format — and most books are fiction. The
 * repo's own word for it is serial fiction.
 */
const KIND_WORDS: Record<string, string> = {
  anime: "Anime",
  manga: "Manga",
  movie: "Movie",
  tv: "TV",
  game: "Game",
  book: "Book",
  webtoon: "Webtoon",
  fiction: "Serial fiction",
};

/**
 * What one unit of a kind is CALLED.
 *
 * `TrackedMedia.watchedEpisodes` counts episodes and chapters alike — the field
 * is documented as "episode/chapter numbers" — so the noun cannot come from the
 * field. A "+1 ep" button beside a card reading "Kind: Manga" is the bot using
 * the schema's word where the person has their own.
 *
 * A kind absent here falls back to episodes, which is what the field was named
 * for; today the table covers every episodic kind the playlist knows.
 */
const UNIT_WORDS: Record<string, { short: string; one: string; many: string }> =
  {
    anime: { short: "ep", one: "episode", many: "episodes" },
    tv: { short: "ep", one: "episode", many: "episodes" },
    manga: { short: "ch", one: "chapter", many: "chapters" },
    // Webtoons are numbered in EPISODES by the platforms that publish them —
    // the reader's own word, and the one printed above the page they are on.
    // "Chapter" is what the neighbouring manga row says, which is exactly why
    // it is worth not borrowing here.
    webtoon: { short: "ep", one: "episode", many: "episodes" },
    fiction: { short: "ch", one: "chapter", many: "chapters" },
  };

function unit(kind: string) {
  return UNIT_WORDS[kind] ?? UNIT_WORDS.anime;
}

export const copy = {
  // ── Linking ─────────────────────────────────────────────────────────────
  link: {
    /** The reply when somebody uses a command before connecting. It has to do
     *  two things at once: not scold, and give them the door. */
    needed: () =>
      "Let's get you connected first — open the link below, sign in, and approve. Takes a few seconds, and then everything here works.",
    prompt: () =>
      "Open this to connect your Pendi account. You'll approve it in your own browser, signed in as you.",
    button: "Connect Pendi",
    /** Shown by `/link` when already connected. Deliberately plain: this is a
     *  status, not a celebration. */
    already: (label?: string) =>
      label ? `You're connected as ${short(label, 40)}.` : "You're connected.",
    unlinkAsk: () =>
      "This disconnects your Pendi account from here — commands will stop working until you connect again. Nothing in Pendi itself is deleted.",
    unlinkButton: "Disconnect",
    unlinkConfirmButton: "Yes, disconnect",
    unlinkDone: () =>
      "Disconnected. Your Pendi account is untouched — connect again any time with /link.",
    /** Asked to disconnect while already disconnected. The state they wanted is
     *  the state they have, so this is a confirmation, not a correction. */
    notConnected: () =>
      "You're not connected here — nothing to disconnect. /link sets it up when you want it.",
    /** The device-code path, where the person types a code rather than
     *  following a personal URL. */
    deviceCode: (userCode: string) =>
      `Open the link below and enter this code: ${userCode}`,
    expired: () =>
      "That connection link has expired — run /link again for a fresh one.",
  },

  // ── To-dos ──────────────────────────────────────────────────────────────
  todo: {
    added: (title: string) => `Added "${short(title, 80)}".`,
    listEmpty: () =>
      "Nothing open right now. Enjoy it — or add something with /todo add.",
    listHeader: (shown: number, total: number) =>
      total > shown
        ? `Your open to-dos (showing ${shown} of ${total}):`
        : "Your open to-dos:",
    andMore: (n: number) => `…and ${n} more in the app.`,
    done: (title: string) => `Done — "${short(title, 80)}" ✓`,
    /** Pressing Done on something already done. Not an error: two devices, one
     *  to-do, and the person did the right thing both times. */
    alreadyDone: (title: string) =>
      `"${short(title, 80)}" is already done — nice ✓`,
    notFound: (query: string) =>
      `I couldn't find an open to-do matching "${short(query, 40)}". /todo list shows what's there.`,
    ambiguous: (query: string) =>
      `A few things match "${short(query, 40)}" — which one?`,
    pickPlaceholder: "Pick a to-do",
    doneButton: "Done ✓",
  },

  // ── Trackers ────────────────────────────────────────────────────────────
  track: {
    logged: (name: string, value: number, unit?: string) =>
      `${short(name, 40)}: ${value}${unit ? ` ${unit}` : ""} today.`,
    listEmpty: () =>
      "No trackers yet. You can create them in the Pendi app, then log them from here.",
    listHeader: () => "Today so far:",
    /** The card over today's counts. Names the DAY rather than repeating "today"
     *  — a message somebody scrolls back to next week should still say which
     *  day it counted, and "today" would then be quietly wrong. */
    cardTitle: (date: string) => `Your trackers — ${date}`,
    notFound: (query: string) =>
      `I don't see a tracker called "${short(query, 40)}". /track list shows yours.`,
    ambiguous: (query: string) =>
      `More than one tracker matches "${short(query, 40)}" — which did you mean?`,
    pickPlaceholder: "Pick a tracker",
    plusOne: "+1",
    /** Creating trackers stays in the app — the manual door is the canonical
     *  one, and a chat form is a worse version of it (AI.md, "AI is a feature,
     *  never a gate" — the same logic applies to a bot). */
    createElsewhere: () => "New trackers are set up in the Pendi app.",
    createButton: "Open Pendi",
    /** A derived tracker computes its own days; there is nothing to tap. */
    notManual: (name: string) =>
      `${short(name, 40)} fills itself in from your activity, so there's nothing to log by hand.`,
  },

  // ── Playlist / media ────────────────────────────────────────────────────
  playlist: {
    searchEmpty: (query: string) =>
      `Nothing came back for "${short(query, 40)}". A different spelling, or the original title, usually does it.`,
    /**
     * The lead over a set of search hits.
     *
     * Says how many are being offered whenever that is fewer than came back. A
     * truncated list that doesn't admit it is a list somebody keeps scrolling
     * for, and then searches again for.
     */
    searchHeader: (query: string, shown: number, found: number) =>
      found > shown
        ? // Not "a few" here: "a few matches — the closest 25 of 60" argues with
          // itself in one line.
          `Matches for "${short(query, 40)}" — the closest ${shown} of ${found}:`
        : `A few matches for "${short(query, 40)}":`,
    pickPlaceholder: "Pick a title",
    addButton: "Add to playlist",
    added: (title: string) => `Added "${short(title, 80)}" to your playlist.`,
    listEmpty: () =>
      "Your playlist is empty. /playlist add finds something to put in it.",
    /** Empty because of the FILTER, not because the playlist is. Telling
     *  somebody with forty titles and no manga that their playlist is empty is
     *  simply untrue, and sends them looking for the titles they know are
     *  there. */
    listEmptyKind: (kind: string) =>
      `Nothing under ${kind} in your playlist yet. /playlist add finds something to put there.`,
    /**
     * The lead over the list itself.
     *
     * The rows are cards, so this line's whole job is to say what you are
     * looking at and how much of it — never to re-list the titles underneath
     * it. Where a platform draws no cards, `degrade` folds every row into the
     * words below this line, so nothing is lost by keeping it short.
     */
    listHeader: (shown: number, total: number, kind?: string) => {
      const what = kind ? `In your playlist, ${kind} only` : "In your playlist";
      return shown < total ? `${what} — ${shown} of ${total}:` : `${what}:`;
    },
    /** A kind in words, falling through to the kind itself for one this build
     *  has no word for — a kind added to the enum tomorrow should read a little
     *  plainly, never disappear. */
    kindWord: (kind: string) => KIND_WORDS[kind] ?? kind,
    kindLabel: "Kind",
    progressLabel: "Progress",
    progressOf: (seen: number, total: number) => `${seen} of ${total}`,
    /** No total to count against — the provider never said how long it runs. So
     *  the unit has to be said out loud, and it is the KIND's unit: a manga is
     *  counted in chapters however the field storing it is named. */
    progressSoFar: (seen: number, kind: string) =>
      `${seen} ${unit(kind).many} so far`,
    /** Nothing marked yet. An observation, not a prompt: a title sitting
     *  untouched in a playlist is a plan, not a failure. */
    progressNone: () => "Not started yet",
    progressFinished: () => "Finished ✓",
    /**
     * The verb on the mark-one-more button — "+1 ep" for a series, "+1 ch" for
     * a manga, a webtoon or serial fiction.
     *
     * The subject is composed on by `subjectLabel` (commands/labels.ts), which
     * is what stops four of these from reading identically.
     */
    episodeButton: (kind: string) => `+1 ${unit(kind).short}`,
    /** Kind-NEUTRAL, and it has to be: one select spans anime and manga at
     *  once, so there is no single kind in hand to name a unit from. "Mark an
     *  episode" over a row reading "+1 ch" is the bot contradicting itself in
     *  one glance. */
    episodePlaceholder: "Mark one more",
    episodeLogged: (title: string, n: number, kind: string) =>
      `${short(title, 60)} — ${unit(kind).one} ${n} ✓`,
    /** Everything watched. Warm, and offers the natural next thing. */
    allWatched: (title: string) =>
      `You're caught up on ${short(title, 60)} — nothing left to mark.`,
    expired: () =>
      "That search has expired — run /playlist add again and I'll fetch it fresh.",
    ambiguous: (query: string) =>
      `A few things match "${short(query, 40)}" — which one?`,
    notWatching: (query: string) =>
      `I don't see "${short(query, 40)}" among the things you're partway through. /playlist list shows them.`,
    nothingEpisodic: () =>
      "Nothing episodic on the go right now. /playlist add starts something.",
  },

  // ── Progress ────────────────────────────────────────────────────────────
  progress: {
    pickPlaceholder: "What moved?",
    nothingToLog: () =>
      "Nothing to log progress against yet — pursuits and projects live in the Pendi app, and they'll show up here once you have one.",
    formTitle: "Log progress",
    amountLabel: "How much",
    noteLabel: "Note (optional)",
    logged: (label: string) => `Logged against ${short(label, 60)}.`,
    /** The server's validation messages are written for people and are more
     *  specific than anything we could invent — pass them through intact. */
    rejected: (detail: string) => `That didn't go through — ${detail}`,
  },

  // ── The day ─────────────────────────────────────────────────────────────
  day: {
    noProfile: () =>
      "Pendi doesn't know your rhythms yet — a few minutes of setup in the app and your days will start building themselves.",
    setupButton: "Set up Pendi",
    empty: (date: string) => `Nothing scheduled for ${date}. An open day.`,
    header: (date: string) => `Your day — ${date}`,
  },

  // ── Free time ───────────────────────────────────────────────────────────
  free: {
    /**
     * The one line that answers BOTH "they haven't connected Pendi" and "you
     * two aren't friends yet".
     *
     * This is a privacy property, not a shortcut. If the two cases read
     * differently, anyone could paste platform ids and learn which of them
     * belong to Pendi users — a people-search primitive built out of handles
     * (docs/BOT.md § "Resolving somebody a person tagged"). One warm line for
     * both is what keeps the answer uninformative.
     */
    noSharedView: () =>
      "I can't see a shared calendar with them yet — they may not have connected Pendi here, or you two aren't connected in the app. Sending them /link is a good start.",
    none: () =>
      "No shared gaps in that stretch — it happens. Try a wider window?",
    header: (name: string) => `When you and ${short(name, 40)} are both free:`,
    selfHeader: () => "When you're free:",
    /** The card over the days. It names the WINDOW, which the text header
     *  doesn't — "no gaps" means something different over two days than over a
     *  fortnight, and the card is where that fits. */
    windowTitle: (name: string | undefined, ahead: number) =>
      name
        ? `You and ${short(name, 40)} — ${window(ahead)}`
        : `Your free time — ${window(ahead)}`,
  },

  // ── The focus timer ─────────────────────────────────────────────────────
  focus: {
    started: (workMin: number, breakMin: number) =>
      `Focus started — ${workMin} on, ${breakMin} off. Go well.`,
    none: () => "No timer running. /focus start whenever you're ready.",
    paused: () => "Paused. Pick it back up whenever.",
    resumed: () => "Back on.",
    stopped: (intervals: number) =>
      intervals > 0
        ? `Stopped — ${intervals} ${intervals === 1 ? "interval" : "intervals"} in the bank.`
        : "Stopped.",
    alreadyRunning: () =>
      "A timer's already going. Stop it first, and I'll start the new one.",
    /** Lost a compare-and-set race twice. The person did nothing wrong and the
     *  state on screen is now correct, so this is informative, not an error. */
    raceLost: () =>
      "Someone got there first — here's where the timer actually is.",
    phaseWork: "Focusing",
    phaseBreak: "On a break",
    phasePaused: "Paused",
    pauseButton: "Pause",
    resumeButton: "Resume",
    stopButton: "Stop",
    /** A session untouched for half a day. An offer, never an alarm. */
    stale: () => "This one's been running a while — still going?",
  },

  // ── Talking to Pendi ────────────────────────────────────────────────────
  ai: {
    thinking: () => "Thinking…",
    working: (what: string) => `${short(what, 60)}…`,
    /** For a tool we have no phrasing for. De-underscoring the identifier
     *  (`set_understanding_narrative` → "set understanding narrative") is the
     *  backend leaking into the UI wearing a thin disguise; this line is on
     *  screen for under a second and needs to be human, not specific. */
    workingGeneric: () => "Working on that",
    confirmButton: "Confirm",
    dismissButton: "Not now",
    committed: (summary: string) => summary,
    dismissed: () => "Left it as it was.",
    /** The nonce is gone: either already used, or older than the store's TTL.
     *  Both mean the same thing to the person. */
    cardGone: () => "That one's already settled or expired — ask me again?",
    planUpdated: (date: string) =>
      `Your plan for ${date} shifted a little — /day to see it.`,
    /** The commit path only learns THAT a plan moved, never which day's
     *  (`ChatCommitResult.planUpdated` is a bare boolean). Naming today here
     *  would be a guess, and wrong for every commit that shifted tomorrow. */
    planUpdatedSomewhere: () =>
      "That shifted your plan a little — /day to see it.",
    streamError: () =>
      "I lost my thread there, sorry. Ask me again and I'll pick it up.",
    /**
     * 402 — no AI entitlement.
     *
     * The upsell has one job beyond the link: make clear that nothing else
     * stopped working. Pendi's rule is that AI is an accelerator, never a gate
     * (AI.md), so an unentitled person still has every command here.
     */
    /** Names ALL eight ungated commands, not a sample. A person who reads a
     *  partial list and doesn't see the one they use concludes it went too. */
    entitlement: () =>
      "Chatting with Pendi needs an active subscription. Everything else here — /link, /todo, /track, /playlist, /progress, /day, /free and /focus — works exactly the same without it.",
    upgradeButton: "See plans",
    /** 429 — an entitled person hit their limit. Never an upsell: they are
     *  already paying, and selling to them here would be rude. */
    quota: () =>
      "You've used up this stretch's chat with Pendi — it comes back shortly. The other commands are all still here.",
    /** 409 — a turn is already in flight for this person. */
    busy: () => "I'm still mid-thought on your last message — one sec.",
  },

  // ── Things that go wrong everywhere ──────────────────────────────────────
  general: {
    /**
     * A button label that names what it acts on: "+1 · Water", "Done ✓ · Buy
     * milk", "+1 ep · Frieren".
     *
     * One separator for every list in the package, so a row of them reads as
     * one family rather than three authors' punctuation. Composed through
     * `subjectLabel` (commands/labels.ts), which budgets the subject against
     * the platform's label limit — call that, not this, when building a button.
     */
    withSubject: (verb: string, subject: string) => `${verb} · ${subject}`,
    /**
     * Where a page sits in a longer answer.
     *
     * The words live here for the reason this file exists — tone is reviewable
     * only in aggregate — while the function adapters actually call is
     * `pagePosition` in replies.ts, which delegates to this. The split is
     * deliberate: core owns WHERE YOU ARE (the same sentence on every platform)
     * and each command owns how to REACH another page (its own syntax), and
     * `degrade` prints the two together wherever no button can be drawn.
     */
    pagePosition: (page: number, pageCount: number) =>
      `Page ${page} of ${pageCount}`,
    /**
     * A 401 mid-handler: the minted session lapsed between resolving it and
     * using it.
     *
     * We invalidate the cache and ask the person to repeat, rather than
     * retrying for them. A handler can be halfway through a mutation when this
     * lands, and a blind retry is how one tap becomes two logged glasses of
     * water. Asking costs a second; guessing costs their data's accuracy.
     */
    signedOut: () => "We got signed out for a second — try that again?",
    /** A decoded-to-null button. */
    staleButton: () =>
      "That button is from an older Pendi — run the command again and it'll be fresh.",
    /** Anything else. Still no blame, still a next step. */
    failed: () => "That didn't work, sorry. Worth another try in a moment.",
    /** Bad arguments. The usage line does the teaching, so this stays short. */
    usage: (line: string) => `Not quite — ${line}`,
    /** A command that doesn't resolve. Names the alternatives rather than the
     *  mistake: nobody needs telling they typed something wrong, they need
     *  telling what would have worked. */
    usageOptions: (lead: string, options: string[]) =>
      `${lead}: ${options.join(", ")}.`,
    /** The timezone fallback note, said ONCE per session, gently. It matters
     *  because a day bucketed wrong is a wrong answer, but it is not urgent. */
    noTimezone: () =>
      "I don't know your timezone yet, so I'm using UTC for \"today\" — setting your location in the app fixes it.",
  },
} as const;
