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
 * A counted amount, said the way a person would write it.
 *
 * Progress arrives as a float — half an hour logged against a game is `0.5`,
 * and a percentage divided out lands on `33.333333333333336`. Printing that raw
 * is the arithmetic leaking into the sentence, so it is rounded; a whole number
 * keeps its plain form rather than growing a `.0`.
 *
 * **Two decimals, not one, and the reason is a real log.** A twenty-minute
 * session against a pursuit counted in hours is `0.33`, and a two-minute one is
 * `0.03` — at one decimal the second renders as "0 hours so far", which is the
 * bot telling somebody the thing they just recorded did not happen. Two decimals
 * carries every log a person plausibly makes.
 *
 * It is still a rounding, and the honest statement of its floor is this: a
 * positive amount below 0.005 of a unit renders as `0`. Against an hours pursuit
 * that is a log of under eighteen seconds, where the number was never the useful
 * part of the sentence.
 */
function amount(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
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
 * A window of days already behind, said the way a person would.
 *
 * The mirror of {@link window}, and it exists because that one looks FORWARD. A
 * retrospective reading borrowed it and printed "the next 14 days" over a
 * fortnight of medians — a future-tense header on numbers that are entirely
 * past, beside a row saying "nothing logged in this stretch".
 *
 * This window ENDS today rather than starting there: one day is today, two are
 * today and yesterday. Same off-by-one care as the forward one, in the other
 * direction — the day you are standing in belongs to the count.
 *
 * **Which to reach for, because adding a mirror made every existing call site of
 * the original a place to pick the wrong one.** That is the cost of a helper
 * like this and it is paid once, here, rather than by each author deriving it:
 *
 *  - **`pastWindow` — exactly ONE caller**, `compare.metricHeader`. Its window
 *    is built backwards from today (`from = addDays(to, -(WINDOW_DAYS - 1))`),
 *    so everything under that header has already happened.
 *  - **`window` — everything else.** `/free` and `/hangout` both ask what is
 *    still to come; `getCircleAvailability` is a lookahead by construction.
 *
 * The test is the READ, never the sentence: ask which direction the call that
 * produced the numbers went. Getting it backwards here is not a typo, it is a
 * reply that describes the wrong fortnight — and it has now happened once in
 * each direction, the second time while fixing the first.
 */
function pastWindow(back: number): string {
  if (back <= 1) return "today";
  if (back === 2) return "today and yesterday";
  return `the last ${back} days`;
}

/**
 * The days and months the bot SAYS.
 *
 * Deliberately separate from the tables commands/when.ts parses with. That one
 * is an input vocabulary and has to accept "sept", "tues" and "thur"; this one
 * is output and should never print any of them. Two tables that serve opposite
 * directions are not duplication — collapsing them would mean either refusing
 * an abbreviation somebody typed or printing one nobody would write.
 */
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The same two tables abbreviated, for lines that appear six at a time. */
const SHORT_WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Which weekday a `YYYY-MM-DD` falls on, 0 = Sunday. Read as UTC midnight, so
 *  the host's own offset cannot shift a Friday into a Thursday. */
function weekdayIndex(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The iCalendar day codes Pendi stores a recurring plan with, in words. */
const WEEKDAY_BY_CODE: Record<string, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

/** "3 of 8 steps done" — written once because two lines say it, and two copies
 *  of a counted noun is how one of them ends up reading "1 steps". */
function stepsDone(done: number, total: number): string {
  return `${done} of ${total} ${total === 1 ? "step" : "steps"} done`;
}

/** `HH:MM` from minutes past midnight — the clock half of a moment. */
function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.round(minutes) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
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

/**
 * The four playlist buckets, in words.
 *
 * Keyed by the status STRING rather than by the `MediaStatus` type, exactly the
 * way {@link KIND_WORDS} is keyed. Importing the type would point copy.ts at
 * commands/, which every command file already points back here — and a cycle
 * bought for one type annotation is a poor trade when the fallback (`?? status`)
 * is the same one the kind table already relies on.
 *
 * `completed` reads as "finished" and not "completed" because that is what a
 * person says about a show, and the card beside it already says "Finished ✓".
 */
const STATUS_WORDS: Record<string, string> = {
  watching: "in progress",
  "caught-up": "caught up",
  "not-started": "not started",
  completed: "finished",
  // `all` is a first-class choice a person can type, not the absence of one, so
  // it needs a word here or the lead line reads "In your playlist — all · 19
  // titles" through the unknown-value fallback.
  all: "everything",
};

/**
 * Nothing in this bucket — one line per bucket rather than one template.
 *
 * A template ("Nothing {word} right now") produces "Nothing finished right
 * now", which reads as a complaint about the person's week. Four sentences cost
 * four lines and let each one be true and unbothered.
 */
const STATUS_EMPTY: Record<string, string> = {
  watching: "Nothing on the go right now.",
  "caught-up": "Nothing sitting caught up right now.",
  "not-started": "Everything in your playlist has been started.",
  completed: "Nothing finished yet.",
  // Unreachable through `/playlist list` — an empty `all` means an empty
  // playlist, which is answered a step earlier by `listEmpty`. Here so that the
  // table covers its own key space rather than relying on that argument holding
  // forever.
  all: "Nothing in your playlist yet.",
};

/**
 * What a PURSUIT's unit is CALLED — in five strings, four of them sentences.
 *
 * Singular and plural both, for the same reason {@link UNIT_WORDS} above models
 * them: the first hour somebody logs into a game renders "1 hours so far"
 * otherwise, and the one place a person is most likely to look at this sentence
 * is right after their first log.
 *
 * `verb` is the button's word where the noun will not do. "Log percent" is not
 * something anybody would say, so `percent` supplies "progress" there — a third
 * column rather than a branch on the value, so a unit added tomorrow is a row
 * here and nothing else. Absent means the plural is already the right word.
 */
const PURSUIT_UNIT_WORDS: Record<
  string,
  { one: string; many: string; verb?: string }
> = {
  hours: { one: "hour", many: "hours" },
  percent: { one: "percent", many: "percent", verb: "progress" },
  episodes: { one: "episode", many: "episodes" },
  chapters: { one: "chapter", many: "chapters" },
  pages: { one: "page", many: "pages" },
  sessions: { one: "session", many: "sessions" },
};

/** A pursuit unit's noun, counted. Falls through to the raw enum value for a
 *  unit this build has no words for, the way every other table here does. */
function punit(unit: string, n?: number): string {
  const w = PURSUIT_UNIT_WORDS[unit];
  if (!w) return unit;
  return n === 1 ? w.one : w.many;
}

/** A pursuit unit's word on a button — see `verb` above. */
function pverb(unit: string): string {
  const w = PURSUIT_UNIT_WORDS[unit];
  return w ? (w.verb ?? w.many) : unit;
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
     * The lead over the carousel.
     *
     * One card is drawn below it, so this line's whole job is to say which
     * SHELF you are looking down and how long it is — never to describe the
     * title, which the card is already doing. Where the platform draws no
     * cards, `degrade` folds the card into the words below this line and prints
     * `Page 2 of 19` beside them, so the position is never this line's to say.
     */
    listHeader: (statusWord: string, total: number, kind?: string) =>
      `In your playlist — ${statusWord}${kind ? `, ${kind}` : ""} · ${total} ${
        total === 1 ? "title" : "titles"
      }`,
    /** A bucket in words, falling through to the raw value for one this build
     *  has no word for — the same courtesy {@link kindWord} extends. */
    statusWord: (status: string) => STATUS_WORDS[status] ?? status,
    /** Nothing in the bucket that was asked for. */
    statusEmpty: (status: string) =>
      STATUS_EMPTY[status] ?? `Nothing ${STATUS_WORDS[status] ?? status}.`,
    /**
     * Where the rest of the playlist went — "3 not started · 2 caught up · 12
     * finished".
     *
     * This line is the whole reason the `status` argument is discoverable. A
     * person whose "in progress" shelf is empty is one filter away from twelve
     * titles they own, and a bot that answers "nothing here" without saying so
     * has hidden their own playlist from them. Empty buckets are left out: a
     * count of zero is not somewhere to go.
     */
    statusCounts: (parts: { word: string; count: number }[]) =>
      parts.map((p) => `${p.count} ${p.word}`).join(" · "),
    /**
     * The runnable door onto the fullest of those other buckets.
     *
     * Takes the WHOLE command, already composed. The caller is the only thing
     * that knows whether a `kind:` filter is in play and has to survive the
     * hop, and this file re-spelling `/playlist list status:…` produced exactly
     * the double prefix that syntax invites:
     * `/playlist list status:/playlist list status:completed`. Core owns the
     * sentence, the command owns its own syntax — the same split `pagePosition`
     * and `BotPaging.textFallback` already draw.
     */
    statusDoor: (command: string) => `${command} opens those.`,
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
     *  untouched in a playlist is a plan, not a failure.
     *
     *  It reports the RECORD, not the person. "Not started yet" asserted
     *  something Pendi cannot know — plenty of people are three episodes in
     *  and have simply not said so — where an absent mark is the only fact
     *  actually in evidence. The web says the same words for the same state
     *  (`media-comparison-view.ts`), so a person meeting it in both places
     *  meets one sentence. */
    progressNone: () => "Nothing marked yet",
    progressFinished: () => "Finished ✓",
    /**
     * Everything this row knows about is watched, and the run is still open.
     *
     * Says "so far" out loud, because the count it is derived from is the total
     * captured at track time and not an aired tally (commands/media-status.ts
     * explains why the bot does not claim the sharper number). "Caught up" flat
     * would be a promise about episodes nobody here has counted.
     */
    progressCaughtUp: () => "Caught up on what's out so far",
    /** The row naming which bucket a title is in. Drawn only where the list is
     *  unfiltered — on a filtered page every card would say the same word. */
    statusLabel: "Where it's at",
    /**
     * The verb on a pursuit's log button — "Log hours" beside Baldur's Gate III.
     *
     * A game has no episode to add, which is why the shared `+1 ep` row left it
     * with no affordance at all. One card in view means the button can be the
     * one that fits the thing, in the unit that thing is actually counted in.
     */
    logButton: (pursuitUnit: string) => `Log ${pverb(pursuitUnit)}`,
    /**
     * The verb on a title nothing is counting yet.
     *
     * Unit-less, and it has to be: the unit is DERIVED by the promote endpoint
     * from the provider's own metadata (main-story hours, a page count), so
     * naming one here would be a guess printed on a button that then produces a
     * different one. "Start counting" is the honest whole of what the tap does.
     */
    startCountingButton: () => "Start counting",
    /**
     * Promoted. Names the unit, because that is what the next button will ask
     * for and a person should not have to guess it.
     *
     * Says "counted", not "on your shelf". A shelf is what `shelved` means in
     * this product — the pursuit status for something deliberately set aside,
     * the one this very reply branches on to decide it is "not taking logs
     * today" — so announcing that counting has STARTED with the word for
     * stopping was the surface using one word for two opposite things. It is
     * also the `status` argument's word for a filtered view. The button says
     * "Start counting"; this says counting started.
     */
    pursued: (title: string, pursuitUnit: string) =>
      `${short(title, 60)} is being counted now, in ${punit(pursuitUnit)}.`,
    /** Asked to start counting something already counted. The state they wanted
     *  is the state they have, so this confirms rather than corrects. */
    alreadyPursued: (title: string, pursuitUnit: string) =>
      `${short(title, 60)} is already being counted, in ${punit(pursuitUnit)}.`,
    /** A pursuit's own count, against a finish line it knows — "12 of 40
     *  hours". The unit is the PURSUIT's, never the media kind's: a game is
     *  counted in hours and saying "episodes" beside it would be the schema
     *  talking over the person. Counted off the TOTAL, which is the number the
     *  noun is agreeing with ("1 of 40 hours", not "1 of 40 hour"). */
    pursuitProgressOf: (current: number, total: number, unit: string) =>
      `${amount(current)} of ${amount(total)} ${punit(unit, total)}`,
    /** The same count with no finish line — an open-run promote leaves `total`
     *  unset on purpose, so this is the common case and not the odd one. The
     *  first hour somebody logs lands here, which is why it counts its noun. */
    pursuitProgressSoFar: (current: number, unit: string) =>
      `${amount(current)} ${punit(unit, current)} so far`,
    /**
     * The placeholder over the picker `/playlist pursue` opens when several
     * titles match.
     *
     * Names the verb, the way every writing picker in this package does. An
     * earlier revision drew no picker at all here and justified it with
     * "promotion carries no button of its own" — which was false in the same
     * file: `itemVerb` has always drawn "Start counting" on exactly this
     * action. The rows tap through to the identical write.
     */
    pursuePlaceholder: "Pick one to start counting",
    /** `/playlist pursue` against a name that isn't in the playlist. */
    notInPlaylist: (query: string) =>
      `I don't see "${short(query, 40)}" in your playlist. /playlist list shows what's there, and /playlist add puts something new in it.`,
    /**
     * The verb on the mark-one-more button — "+1 ep" for a series, "+1 ch" for
     * a manga, a webtoon or serial fiction.
     *
     * The subject is composed on by `subjectLabel` (commands/labels.ts), which
     * is what stops four of these from reading identically.
     */
    episodeButton: (kind: string) => `+1 ${unit(kind).short}`,
    /**
     * What one part of a medium is CALLED, plural — "episodes", "chapters".
     *
     * The reader's own word rather than the storage field's: `watchedEpisodes`
     * counts chapters too, so a manga labelled in episodes is the schema talking
     * over the person. Exported as a word rather than only inside a sentence
     * because a card spec wants the noun alone, and picking one back out of a
     * rendered line would be a surface parsing its own copy.
     */
    partWord: (kind: string) => unit(kind).many,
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
    /** Names EVERY ungated command, not a sample. A person who reads a partial
     *  list and doesn't see the one they use concludes it went too — which is
     *  why this line grows with the registry rather than staying at the
     *  comfortable length it had when there were eight. Deliberately no count:
     *  a numeral here is a second thing to keep in step, and the last one was
     *  already three commands stale by the time anybody read it. */
    entitlement: () =>
      "Chatting with Pendi needs an active subscription. Everything else here — /link, /todo, /track, /compare, /playlist, /releases, /progress, /project, /day, /balance, /free, /hangout, /focus, /remind and /allowance — works exactly the same without it.",
    upgradeButton: "See plans",
    /**
     * 429 — an entitled person reached their limit. Never an upsell: they are
     * already paying, and selling to them here would be rude.
     *
     * **It says "limit", and that is a correction rather than a preference.**
     * This line used to say "used up this stretch's chat", which made three
     * surfaces describe one quantity three ways — the app says "You've reached
     * your Pendi AI limit for now", the allowance card says limit, and this said
     * something else again. A reader who meets all three reasonably concludes
     * they are three different quantities. It also names the door that answers
     * the question this line provokes, which is how much is left and when it
     * comes back.
     */
    quota: () =>
      "You've reached your Pendi AI limit for now — /allowance shows when it frees up. The other commands are all still here.",
    /** 409 — a turn is already in flight for this person. */
    busy: () => "I'm still mid-thought on your last message — one sec.",
  },

  // ── Saying when ─────────────────────────────────────────────────────────
  when: {
    /**
     * A resolved moment, in words — "Wednesday 12 August at 09:00".
     *
     * **This line exists so a misparse is visible before it costs anything.**
     * Every command that reads a `when` echoes it back: a reminder filed for
     * the wrong day is not a bad answer on screen, it is a message that never
     * arrives, and the only moment a person can catch that is the moment they
     * set it. Weekday first because that is the half people check.
     *
     * The zone is deliberately NOT printed. It would be an IANA identifier on
     * a line about somebody's Tuesday, and the one case where it matters —
     * Pendi not knowing the zone at all — is already said once a session by
     * {@link general.noTimezone}.
     */
    moment: (date: string, minutes: number) =>
      `${WEEKDAY_NAMES[weekdayIndex(date)]} ${Number(date.slice(8, 10))} ${
        MONTH_NAMES[Number(date.slice(5, 7)) - 1]
      } at ${clock(minutes)}`,
    /**
     * A day alone, short — "Mon 10 Aug".
     *
     * The form a LIST wants. Six rows of "Monday 10 August at 00:00" is a
     * column of near-identical prose where the only part that differs is buried
     * in the middle, and a release's clock time is usually a provider's
     * midnight rather than anything a person planned around. The long form
     * stays for the one place a single moment is the whole message.
     */
    shortDay: (date: string) =>
      `${SHORT_WEEKDAY_NAMES[weekdayIndex(date)]} ${Number(date.slice(8, 10))} ${
        SHORT_MONTH_NAMES[Number(date.slice(5, 7)) - 1]
      }`,
    /**
     * A set of weekdays, in words — "Mon, Wed".
     *
     * Takes the iCalendar codes Pendi stores (`MO`…`SU`), because that is what
     * a recurring plan carries. Anything the table has no word for is passed
     * through rather than dropped: a code this build doesn't know should read a
     * little oddly, never disappear from a sentence about when to turn up.
     */
    weekdays: (codes: readonly string[]) =>
      codes.map((c) => WEEKDAY_BY_CODE[c] ?? c).join(", "),
    /**
     * Nothing in it named a time.
     *
     * Names what WOULD have worked rather than what didn't. A person who
     * mistypes a time needs the shapes that parse, not a verdict on the one
     * they tried — and this is the line that teaches the whole grammar, so it
     * is worth the extra few words.
     */
    unclear: (input: string) =>
      `I couldn't tell when "${short(input, 40)}" is. These all work: "in 20 minutes", "tomorrow 9am", "friday", "18:30", "20 aug", "2026-08-20".`,
    /**
     * A slash-or-dot date. Refused rather than guessed — see when.ts.
     *
     * Names both punctuations, because `AMBIGUOUS_DATE` matches both: a person
     * who typed `20.8` and read a sentence about slashes would reasonably
     * conclude the bot was answering somebody else's mistake.
     */
    ambiguousDate: () =>
      'A date written with slashes or dots could be day-then-month or month-then-day, and the two are months apart — so I\'d rather not guess. Try "20 aug" or "2026-08-20".',
    /** A specific moment already behind us. No scolding: they typed a real
     *  time, it simply happened to be yesterday's. */
    past: () =>
      'That moment\'s already gone. Give me one ahead — "tomorrow 9am", or "friday".',
    /** Past the horizon. Says the limit, because the useful reply to "in 9999
     *  weeks" is the number that would have been accepted. */
    tooFar: () =>
      "That's further out than I can hold onto — two years is my limit.",
  },

  // ── Reminders ───────────────────────────────────────────────────────────
  remind: {
    /** Set. Leads with the thing, closes with the moment, because the moment is
     *  the half worth checking. */
    set: (message: string, moment: string) =>
      `I'll nudge you about "${short(message, 80)}" — ${moment}.`,
    /** Names the LEAF, not the group: `/remind` on its own is a group with no
     *  default, so it lists its branches rather than setting anything. */
    listEmpty: () =>
      "Nothing waiting. /remind set puts one in whenever you want — say what, and when.",
    listHeader: (shown: number, total: number) =>
      total > shown
        ? `Waiting for you (showing ${shown} of ${total}):`
        : "Waiting for you:",
    andMore: (n: number) => `…and ${n} more in the app.`,
    /** One row of the list. The moment is already in the person's own zone. */
    line: (message: string, moment: string) =>
      `• ${short(message, 80)} — ${moment}`,
    dismissButton: "Clear",
    pickPlaceholder: "Pick a reminder",
    dismissed: (message: string) => `Cleared "${short(message, 80)}".`,
    /** Dismissing one that has already gone. Two devices, one reminder, and the
     *  person did the right thing both times — so this confirms, not corrects. */
    alreadyGone: () => "That one's already cleared.",
  },

  // ── What's out ──────────────────────────────────────────────────────────
  releases: {
    /**
     * The lead over the two groups.
     *
     * Names the window, because "nothing aired" means something different over
     * three days than over a month. Four branches rather than one template:
     * both bounds can legitimately be zero, and "the last 0 days and the next
     * 0" is a sentence no template avoids producing.
     */
    header: (back: number, ahead: number) => {
      // ── The rule: always name where the window STARTS ─────────────────────
      //
      // The window runs from `today − back` at midnight to `today + ahead` at
      // end of day, so **today is inside it whatever either bound is**. A
      // heading therefore has to account for today, or it contradicts the
      // "N out now" line directly beneath it and the "out today" claim below
      // that.
      //
      // A past side does that for free: "since yesterday" and "the last 7 days"
      // are spans ending now, so both carry today with them. Where there is no
      // past side — `back: 0` — the heading has to say today itself, and that
      // is where an earlier revision went wrong: `ahead: 1` rendered as a bare
      // "tomorrow.", a discrete other day that excludes today BY NAME, over a
      // reply counting something already out. `back: 0 ahead: 14` was the same
      // defect one notch weaker, "the next 14 days" being at least readable as
      // a span from now.
      //
      // So the whole of `back: 0` names today rather than `ahead === 1` being
      // special-cased. That is the deliberate choice: one statable rule, and no
      // corner where the heading starts after the window does.
      //
      // Each side also says its own unit rather than eliding onto the other's.
      // The elided form ("the last 7 days and the next 14") is tidy while both
      // are plural and breaks the moment either is not: "the last 1 day and the
      // next 14" reads as fourteen day. A day either side has a word people
      // actually use, and using it makes this line agree with
      // {@link allCaughtUp}, which says "since yesterday" for the same window.
      const past = back === 1 ? "since yesterday" : `the last ${back} days`;
      const future = ahead === 1 ? "tomorrow" : `the next ${ahead} days`;
      if (back > 0 && ahead > 0) {
        return `Your playlist — ${past} and ${future}.`;
      }
      if (back > 0) return `Your playlist — ${past}.`;
      if (ahead > 0) return `Your playlist — today and ${future}.`;
      return "Your playlist — today.";
    },
    /**
     * How the WINDOW splits — "8 out now · 3 coming up".
     *
     * **Counts the whole set, never the page.** Both arguments are bare
     * numbers, so this docstring is the only thing a caller has to go on — and
     * an earlier revision of it said "how the page splits… because the ROWS are
     * the cards below it", which stopped being true the moment the call site
     * was rescoped: on page two the counted rows are precisely NOT the cards
     * below it. `pagePosition` is what says which slice you are looking at.
     *
     * It is still a heading and only a heading. An earlier draft printed every
     * release here AND drew a card for each one, which said everything twice on
     * any surface that draws both and three times at the text tier, where
     * `degrade` folds the cards back into these same words. `role: "entry"`
     * means `text` is the heading OVER the list.
     *
     * Either side is dropped when it is empty rather than reading "0 coming
     * up", which is a count of nothing presented as news.
     */
    split: (aired: number, coming: number) =>
      [
        aired > 0 ? `${aired} out now` : null,
        coming > 0 ? `${coming} coming up` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    /**
     * Nothing in the window. Not a disappointment — a quiet fortnight is a fine
     * thing to be told about plainly.
     *
     * Branches on the window for the same reason {@link header} does, and needs
     * it more: this line is the WHOLE reply, so the header's care never reaches
     * the person. Asserting "nothing's due just yet" to somebody who asked for
     * `ahead:0` reports on a future they did not ask about.
     */
    none: (back: number, ahead: number) => {
      if (back > 0 && ahead > 0)
        return "Nothing out of your playlist landed in that stretch, and nothing's due just yet.";
      if (back > 0)
        return "Nothing out of your playlist landed in that stretch.";
      if (ahead > 0) return "Nothing out of your playlist is due just yet.";
      return "Nothing out of your playlist today.";
    },
    /** Nothing tracked at all, which is a different sentence: there is nowhere
     *  for a release to come FROM yet. */
    notTracking: () =>
      "Nothing in your playlist to watch for yet. /playlist add starts it off.",
    pickPlaceholder: "Mark one you've watched",
    /**
     * What one row of that picker does — "Next episode 5".
     *
     * Says the number the row will actually advance to, in the KIND's own noun,
     * rather than echoing the release's label. Those two can differ, and the
     * row is the one telling the truth: `+1` marks the lowest unmarked episode,
     * which is not necessarily the one that just aired. Printing the label here
     * would be a promise this command deliberately does not make.
     */
    nextUp: (kind: string, n: number) => `Next ${unit(kind).one} ${n}`,
    /** The card over one release. */
    airedField: "Out",
    comingField: "Due",
    /**
     * Said when everything that aired IN THIS WINDOW is already marked off.
     *
     * **The caller may only draw this where it is literally true**, which is a
     * narrower condition than "no doors on this page" — a film or a game that
     * landed yesterday and was never opened also produces no door, and this
     * sentence would then grade somebody on a thing they had not done. That is
     * the one claim releases.command.ts spends a paragraph refusing to make,
     * and it would be making it in words. See `everyAiredRowIsFinished` there.
     *
     * **And it names the stretch it looked at**, because the window is not
     * everything either. Unqualified, `/releases back:3` told somebody with a
     * month of unwatched episodes that they were caught up on everything that
     * had landed — false comfort, which is a truth defect rather than a tone
     * one. {@link none} and {@link header} both branch for exactly this reason;
     * this was the only claim in the block still speaking absolutely.
     */
    allCaughtUp: (back: number) => {
      // Three branches rather than a pluralised template: a one-day lookback is
      // "since yesterday" to anybody who says it out loud, and "the last 1 day"
      // is the arithmetic showing through the sentence.
      if (back === 0) return "You're caught up on everything out today.";
      if (back === 1) return "You're caught up on everything since yesterday.";
      return `You're caught up on everything from the last ${back} days.`;
    },
  },

  // ── Projects ────────────────────────────────────────────────────────────
  project: {
    listEmpty: () =>
      "No projects yet. They're set up in the Pendi app, and they'll show up here once you have one.",
    /** The lead over the shelf. Singular is its own sentence rather than a
     *  ternary inside one — "1 one" is what a shared template produces here,
     *  and a count of one is the commonest shelf a new project makes. */
    listHeader: (n: number) =>
      n === 1
        ? "Your projects — just the one:"
        : `Your projects — ${n} of them:`,
    /**
     * How far along, in the plainest terms there are.
     *
     * Steps done over steps total — no percentage, no bar, no colour. Pendi
     * computes a `health` for every project ("at-risk", "behind") and this
     * deliberately does not print it: a word like that on a glance at somebody's
     * week is a judgement dressed as a status, and PRODUCT.md rules out exactly
     * that kind of scorekeeping. The count is a fact; "behind" is a verdict.
     */
    progress: (done: number, total: number) => stepsDone(done, total),
    /** One project on the shelf. */
    listLine: (title: string, done: number, total: number) =>
      `• ${short(title, 60)} — ${stepsDone(done, total)}`,
    /** The placeholder over the SHELF picker, whose rows open a project. It
     *  promises navigation because navigation is what a tap does there. */
    pickPlaceholder: "Open a project",
    /**
     * The placeholder over the STEP picker, whose rows write.
     *
     * **A select's placeholder is the most prominent string on the control the
     * person actually touches**, so it has to name what the tap does. Reusing
     * the shelf's "Open a project" over a menu of step titles promised
     * navigation and performed a completion — the loudest copy on the control
     * saying the one thing it does not do. Two strings rather than one neutral
     * word, because the picker only ever offers a single verb at a time and
     * naming it is free; `releases.pickPlaceholder` sets the same precedent.
     */
    stepPickPlaceholder: (op: "done" | "reopen") =>
      op === "done" ? "Mark one done" : "Pick one back up",
    notFound: (query: string) =>
      `I don't see a project called "${short(query, 40)}". /project list shows yours.`,
    ambiguous: (query: string) =>
      `A few projects match "${short(query, 40)}" — which one?`,
    /** A project with no steps yet. The app is the place to break one down —
     *  the same "the canonical door is the app" line trackers get. */
    noSteps: (title: string) =>
      `${short(title, 60)} hasn't been broken into steps yet. That's done in the Pendi app, and then you can log against them from here.`,
    /** Every step finished. A quiet, unfussy congratulation. */
    allDone: (title: string) =>
      `Every step of ${short(title, 60)} is done. Nice one.`,
    /** The carousel's lead — which project, and how far down its steps. */
    stepHeader: (title: string, open: number) =>
      `${short(title, 60)} — ${open} ${open === 1 ? "step" : "steps"} still open`,
    stepLabel: "Step",
    effortLabel: "Logged",
    dueLabel: "Aiming for",
    /** Minutes logged against a step, said plainly. */
    logged: (minutes: number) => `${minutes} min so far`,
    loggedNone: () => "Nothing logged yet",
    /** Waiting on something else — an observation, not a warning. No red, no
     *  "blocked!"; the dependency is simply a fact about the order of things. */
    waiting: () => "Waiting on an earlier step",
    /** The quick-log button. Names its own amount, so a tap is never a surprise
     *  — and the number is the same focus interval /focus start defaults to. */
    logButton: (minutes: number) => `Log ${minutes}m`,
    doneButton: "Mark done",
    /** A quick log landed. */
    loggedStep: (step: string, minutes: number) =>
      `${minutes} min on "${short(step, 60)}" ✓`,
    markedDone: (step: string) => `"${short(step, 60)}" — done ✓`,
    /** Marking one that is already done. Confirms rather than corrects. */
    alreadyDone: (step: string) => `"${short(step, 60)}" is already done ✓`,
    stepNotFound: (query: string, project: string) =>
      `I don't see a step called "${short(query, 40)}" in ${short(project, 40)}.`,
    /**
     * Several steps match, and the request carried an AMOUNT — so every
     * candidate is a line somebody can retype, carrying their own arguments
     * back.
     *
     * No picker is possible in this branch: a select row carries one action and
     * an action carries a verb but no amount, so a menu would silently
     * substitute the button's own constant for the number that was typed.
     * Prose rows would be a picker nobody can use; runnable ones are the same
     * door spelled out. `pursueAmbiguous` is the same shape for the same
     * reason. Where the request IS a bare verb, {@link stepAmbiguousPick} gives
     * back the tap.
     */
    stepAmbiguous: (query: string, commands: string[]) =>
      `A few steps match "${short(query, 40)}" — say which:\n${commands.join("\n")}`,
    /** Several steps match, and the request is a verb a button can carry
     *  exactly. One tap settles it, so this is a picker rather than a page of
     *  commands to retype. */
    stepAmbiguousPick: (query: string) =>
      `A few steps match "${short(query, 40)}" — which one?`,
    /** `/project log` with nothing to say. The server says the same thing; saying
     *  it here saves a round trip and a rejection. Names `done:false` too,
     *  because reopening a step is a first-class act the endpoint supports and
     *  an option nobody would guess at from a line that only offers `true`. */
    needsSomething: () =>
      "Tell me how long, or whether it's finished — minutes:25, done:true, or done:false to pick one back up. Any mix is fine.",
    /**
     * A step picked back up.
     *
     * **One name for one act, and it is the app's name.** This arrived as four
     * different names for the same thing — "re-open it", "done:false to
     * re-open one", a button reading "Not done after all", and a confirmation
     * saying "is back on the go" — none of which paired with each other. The
     * app calls this act **"Pick it back up"** (`project-timeline.svelte`, on
     * both the dropdown item and the button), and a person who reopens a step
     * in the app and then here should read the same words, so that is the name
     * the bot uses too.
     *
     * The pattern the rest of this file keeps is that the confirmation is the
     * button's verb in the past tense: "Mark done" → "— done ✓", "Clear" →
     * `Cleared "X"`. So: "Pick it back up" → `Picked "X" back up`. The warmth
     * lives in the clause after it, not in a second name for the act — and that
     * clause no longer repeats "back", which it did while the verb was one word.
     */
    reopened: (step: string) =>
      `Picked "${short(step, 60)}" back up — it's on the go again.`,
    /** The way back, offered on the reply that marked something done. A one-tap
     *  primary button whose effect is invisible on this surface — the carousel
     *  filters finished steps out — needs its undo said out loud. */
    undoButton: "Pick it back up",
    /** The step is gone, or the project is. Same event to the person. */
    stepGone: () =>
      "That step isn't there any more — /project list shows what is.",
  },

  // ── Hangouts ────────────────────────────────────────────────────────────
  hangout: {
    /**
     * No circles yet — the warm door rather than an error.
     *
     * Says the thing that is genuinely confusing out loud: a Discord server is
     * not a Pendi circle. Somebody typing /hangout in a guild reasonably
     * expects the channel's members to be the group, and finding out otherwise
     * through an empty list would be worse than being told.
     */
    noCircles: () =>
      "Hangouts run on your Pendi circles — the people you've actually added, not this channel's members. You can start a circle in the Pendi app, invite whoever you like, and then plan things here.",
    /** Several circles and none named. Lists them rather than picking. */
    pickCircle: (names: string[]) =>
      `Which circle? ${names.join(", ")} — add it to the command, like /hangout when circle:${names[0]}.`,
    circleNotFound: (query: string) =>
      `I don't see a circle called "${short(query, 40)}". /hangout when lists the ones you're in.`,
    /**
     * A circle where nobody else has shared their free time.
     *
     * Deliberately does NOT name who hasn't — sharing is a choice, and a bot
     * that reads out the list of people who declined has turned a preference
     * into a scoreboard. The count says enough to explain the empty answer.
     */
    nobodySharing: (name: string) =>
      `Nobody in ${short(name, 40)} is sharing their free time yet, so there's no overlap to show. Sharing is a switch each person flips in the app, whenever they want to.`,
    /** A circle of one. Different from "nobody's sharing" — there is nobody to
     *  share WITH yet, and the fix is an invitation rather than a switch. */
    aloneInCircle: (name: string) =>
      `You're the only one in ${short(name, 40)} so far. Invite whoever you'd like from the Pendi app, and their free time will show up here once they share it.`,
    /** A one-off plan's when. */
    onceWhen: (day: string, clock: string) => `${day} at ${clock}`,
    /** A repeating plan's when. Says "every" out loud, so a weekly and a one-off
     *  are never mistaken for each other at a glance. */
    weeklyWhen: (days: string, clock: string) => `Every ${days} at ${clock}`,
    noWindows: (name: string, days: number) =>
      `No stretch where ${short(name, 40)} is free together in ${window(days)}. Worth trying a wider window?`,
    /** Free time is a LOOKAHEAD — `getCircleAvailability(circle.id, days)` asks
     *  what is still to come — so this takes {@link window} like `noWindows`
     *  and `windowCard` either side of it. All three describe one read and must
     *  point the same way. */
    windowsHeader: (name: string, days: number) =>
      `When ${short(name, 40)} is free — ${window(days)}:`,
    /** One shared window. Says how many of the circle it covers, because a
     *  window that suits three of eight is a different proposition from one
     *  that suits all eight. */
    windowLine: (
      day: string,
      start: string,
      end: string,
      free: number,
      of: number,
    ) => `• ${day} ${start}–${end} — ${free} of ${of} free`,
    windowCard: (name: string, days: number) =>
      `${short(name, 40)} — ${window(days)}`,
    /** Planned. Echoes the moment for the same reason a reminder does. */
    planned: (title: string, moment: string) =>
      `"${short(title, 80)}" is on the board — ${moment}. Everyone in the circle can say whether they're in.`,
    listEmpty: (name: string) =>
      `Nothing planned in ${short(name, 40)} yet. /hangout plan puts something on the board.`,
    /**
     * Several plans match the name given, and one tap settles it.
     *
     * An earlier revision printed lines to retype here, justified by "the
     * answer has two values, so a menu could only ever offer half of it". The
     * answer's second value is a REQUIRED argument, so it was already in hand
     * — only the plan was ever ambiguous.
     */
    rsvpAmbiguous: (query: string) =>
      `A few plans match "${short(query, 40)}" — which one?`,
    /** The placeholder over that picker. Names the answer being given, because
     *  the rows write it: a select's placeholder is the most prominent string
     *  on the control, and "which one?" alone would not say what the tap does. */
    rsvpPlaceholder: (going: boolean) =>
      going ? "Pick the one you're in for" : "Pick the one you can't make",
    listHeader: (name: string, n: number) =>
      `Planned in ${short(name, 40)} — ${n} ${n === 1 ? "thing" : "things"}:`,
    whenLabel: "When",
    lengthLabel: "For",
    rsvpLabel: "So far",
    /** Who has said yes. Never names who hasn't — a pending RSVP is somebody
     *  who hasn't looked yet, not somebody who declined, and drawing attention
     *  to the gap is exactly the nudging this product refuses to do. */
    rsvpCounts: (going: number, of: number) => `${going} of ${of} in`,
    goingButton: "I'm in",
    declineButton: "Can't make it",
    /** Your own RSVP, reflected back. */
    going: (title: string) => `You're in for "${short(title, 80)}".`,
    declined: (title: string) =>
      `Noted — you're out for "${short(title, 80)}". No bother.`,
    /** Minutes a hangout runs for, said the way a person would. */
    length: (minutes: number) =>
      minutes % 60 === 0
        ? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`
        : `${minutes} min`,
    /** The hangout is gone, or the circle is. */
    gone: () => "That plan isn't there any more — /hangout list shows what is.",
    /** A circle you are no longer in. Warm, and not an accusation. */
    notAMember: () =>
      "You're not in that circle any more. /hangout when shows the ones you are.",
  },

  // ── Pictures ────────────────────────────────────────────────────────────
  //
  // Shared by every command that draws one, because the thing they have to say
  // is a fact about the PLATFORM rather than about any of them.
  card: {
    /**
     * What a picture in a chat message actually is, said BEFORE anybody has a
     * chance to move it anywhere.
     *
     * docs/CARD_IMAGES.md is unambiguous that this must be "said in the product
     * copy rather than discovered": a chat platform re-hosts an embedded image
     * on its own CDN, and that copy is public, unauthenticated and outside
     * Pendi's control for as long as the message exists. The link Pendi minted
     * expires; the copy the platform took does not, and nothing can retract it.
     *
     * **Three things it is careful NOT to do.** It does not say "be careful" —
     * there is nothing careless about sharing a picture of your own week, and a
     * warning tone would make an ordinary act feel like a risk. It does not say
     * "permanently" about the LINK, which does expire — the permanence belongs
     * to the copy, and blurring the two would be false in the reassuring
     * direction. And it names no fix, because there is none: this is a property
     * of posting a picture into a channel, so the honest shape is a fact stated
     * plainly and left with the person whose picture it is.
     *
     * It is drawn only where a picture actually arrived. Beside a reply that
     * degraded to words it would be a notice about nothing.
     */
    publishes: () =>
      "Wherever this picture ends up, that chat keeps its own copy — the link below expires, that copy doesn't.",
    /**
     * The mint didn't answer, so there is no picture.
     *
     * Not an apology and not an error: everything the picture would have said
     * is already in the words above it, so nothing is missing except the
     * drawing. Said out loud all the same, because a card that silently stops
     * appearing is a thing people assume they broke.
     */
    noPicture: () => "(No picture this time — it's all here in words.)",
  },

  // ── Side by side ────────────────────────────────────────────────────────
  //
  // One section for both comparison kinds, because to a person they are one
  // thing: something you and somebody else are following at the same time. The
  // types call both a comparison; the docs call both "side by side", which is
  // the phrase that belongs to neither feature's brand and is therefore the one
  // a shelf holding both can use.
  //
  // **Nothing in here ranks anybody, and that is enforced upstream rather than
  // by tone.** There is deliberately no string for "ahead", "behind", "first",
  // "leading", "caught up with", or a place number, and no template that takes
  // two people's numbers at once — the functions below are each handed ONE
  // person's position and can therefore only describe one person.
  compare: {
    listEmpty: () =>
      "Nothing side by side yet. A metric you track with someone, or a title you're watching together, both start in the Pendi app — and they'll show up here once you have one.",
    /** The lead over the shelf. Singular gets its own sentence rather than a
     *  ternary inside one, the way `project.listHeader` does — and one is the
     *  commonest shelf, because the first thing anybody shares is one thing. */
    listHeader: (n: number) =>
      n === 1 ? "Side by side — just the one:" : `Side by side — ${n} of them:`,
    /**
     * One row of the shelf: what it is, and who it is with.
     *
     * The subject leads because that is what somebody is scanning for. `with`
     * is empty for a comparison nobody has accepted yet, and the row simply
     * ends — "with nobody" is a sentence about being alone that the situation
     * does not warrant.
     */
    listLine: (subject: string, withWhom: string, waiting: boolean) =>
      `• ${short(subject, 60)}${withWhom ? ` — with ${withWhom}` : ""}${
        waiting ? " · waiting on you" : ""
      }`,
    /** The shelf's picker. Names navigation, because navigation is what a tap
     *  does here — the rows open something and write nothing. */
    pickPlaceholder: "Open one",
    /**
     * What a shelf row IS, under its own name.
     *
     * The two features have two names in the product and this is the one place
     * a person meets them side by side, so it says which is which rather than
     * leaving a reader to infer it from whether the subject sounds like a show.
     *
     * **Both names are the app's, and the pair was already litigated there.**
     * `chat-friend-info.svelte` and `circle-detail.svelte` head their sections
     * "Tracking together" and "Watching together", adjacent, in that order —
     * and the first carries the note that settled it: *"'track' for the
     * arrangement, 'watch' for the one role that puts nothing in: one word for
     * both is what made this heading ambiguous."* So the too-similar-at-a-glance
     * objection was raised and answered where the two already sit side by side.
     * A doc's title ("shared metric") describes the ENTITY; this is the
     * product's word for the ARRANGEMENT, and they are not interchangeable.
     */
    rowKind: (title: boolean, withWhom: string) =>
      `${title ? "Watching together" : "Tracking together"}${
        withWhom ? ` · with ${withWhom}` : ""
      }`,
    /** How a person's own row is addressed. Second person everywhere, because
     *  the bot is talking TO them and reading your own name in a list of other
     *  people's is a small jolt every time. */
    you: "You",
    /**
     * In it, and nothing to say about numbers.
     *
     * An accepted, bound participant the per-viewer payload simply did not
     * carry — a real state, since the read is per-viewer and the series is
     * capped. They belong on the list, because leaving them out would read as
     * having left; anything said about their numbers would be a claim about
     * numbers nobody sent.
     */
    memberOnly: (name: string) => `• ${short(name, 40)}`,
    /** Invited, in, and the title is not on their playlist — so there is nothing
     *  of theirs to point at. Not a shortfall; they may simply not have added it
     *  yet. */
    notOnPlaylist: (name: string) =>
      `• ${short(name, 40)} — not on their playlist yet`,
    /** The viewer's own binding is dangling — untracking a title and adding it
     *  back mints a new row, and the membership then points at nothing. Said to
     *  them and about them, so it can name the repair. */
    yourCopyUnlinked: () =>
      "• You — your copy isn't linked. Adding this title back to your playlist in the Pendi app links it again.",
    notFound: (query: string) =>
      `I don't see "${short(query, 40)}" among the things you have side by side. /compare list shows what's there.`,
    ambiguous: (query: string) =>
      `A few match "${short(query, 40)}" — which one?`,
    gone: () => "That one isn't there any more — /compare list shows what is.",
    /**
     * Who else is in, named from the ACCEPTED members.
     *
     * Never from `owner`: that field is the historical creator and can credit
     * somebody who left long ago, which is the attribution trap COMPARISONS.md
     * spends a paragraph on. First names, for the register the rest of the
     * product uses.
     */
    withWhom: (names: string[]) => {
      if (names.length === 0) return "";
      if (names.length === 1) return names[0];
      if (names.length === 2) return `${names[0]} and ${names[1]}`;
      const rest = names.length - 2;
      return `${names[0]}, ${names[1]} and ${rest} other${rest === 1 ? "" : "s"}`;
    },

    // ── Tracking together ─────────────────────────────────────────────────
    /** The lead over a tracker comparison. Names the window, because "typically
     *  8" means something different over a fortnight than over a year — and
     *  names it BACKWARDS, with {@link pastWindow}, because the window ends
     *  today and every number under this header has already happened. */
    metricHeader: (name: string, days: number) =>
      `${short(name, 60)} — ${pastWindow(days)}:`,
    /**
     * One contributor's own days, in their OWN unit, against their OWN goal.
     *
     * **No percentage, in any branch.** That is the load-bearing refusal of the
     * whole feature: mixed units are what make ranking impossible, and a
     * printed share is exactly what would put "Sam's at 120%, you're at 40%"
     * back on the screen. Every number here is raw and belongs to one person.
     *
     * "Typically" rather than "on average": the figure is a median, and the
     * median is what keeps one enormous Saturday from moving everybody's
     * reading. A word people use for the same idea, over a statistic that
     * actually supports it.
     */
    metricLine: (
      name: string,
      typical: number,
      unit: string | undefined,
      goal: number | undefined,
    ) => {
      const u = unit ? ` ${unit}` : "";
      const of = goal !== undefined ? ` of ${amount(goal)}` : "";
      return `• ${short(name, 40)} — typically ${amount(typical)}${of}${u} a day`;
    },
    /** A contributor who has logged nothing in the window. An observation, and
     *  deliberately not a prompt: absence is absence, and a missed stretch is a
     *  normal part of a human life. */
    metricNothing: (name: string) =>
      `• ${short(name, 40)} — nothing logged in this stretch`,
    /** Bound nothing yet. The difference between this and the line above is the
     *  whole reason `hasBound` is on the wire — a surface that cannot tell them
     *  apart quietly accuses somebody of not logging. */
    metricUnbound: (name: string) =>
      `• ${short(name, 40)} — hasn't picked a tracker yet`,

    // ── Watching together ─────────────────────────────────────────────────
    /** The lead over a media comparison. */
    titleHeader: (title: string) => `${short(title, 60)} — where everyone is:`,
    /**
     * One person's position: the frontier first, then how much they have
     * marked.
     *
     * Both halves are load-bearing and neither implies the other — five marked
     * could be parts 1–5 or 1, 2, 3, 4 and 11 — which is why the pair is
     * printed rather than either alone. The long noun ("Episode 5") rather than
     * the dense one the app's rows use, because a chat message is prose and
     * "Ep 5" reads there as an abbreviation dropped into a sentence.
     *
     * A denominator appears only where one is in hand. It is per-member and two
     * members may honestly disagree about it, so nothing here treats a
     * difference as an error or picks a winner.
     */
    position: (
      name: string,
      kind: string,
      furthest: number,
      watched: number,
      total: number | undefined,
    ) => {
      const noun = unit(kind).one;
      const head = `${noun[0].toUpperCase()}${noun.slice(1)} ${furthest}`;
      const count =
        total === undefined ? `${watched} marked` : `${watched} of ${total}`;
      return `• ${short(name, 40)} — ${head} · ${count}`;
    },
    /** Bound their copy and marked nothing. The same words the playlist and the
     *  web both use for the same state, so a person meets one sentence. */
    positionNothing: (name: string) =>
      `• ${short(name, 40)} — Nothing marked yet`,
    /**
     * A lid.
     *
     * Two readings, because a reader with no point of their own has no "spot"
     * for anything to be past — telling them a number is past a place they were
     * never given is a sentence nobody can act on.
     *
     * **One of the two is the app's word; the other is deliberately not.** "Past
     * your spot" is `coverLabel`'s own lid label, so a covered row reads the
     * same here as there. Its sibling is not: `coverLabel`'s other branch is
     * "Show how far", a BUTTON verb, and a text row that said it would be
     * instructing rather than describing. The app's descriptive line for that
     * state is `positionAria`, written for a screen reader, and this borrows its
     * sense rather than its wording.
     *
     * Neither says anything about the person behind it. "Past your spot" is a
     * fact about the reader, identical on every covered row in one message, and
     * that uniformity is what stops a lid from being a disclosure of its own.
     */
    covered: (name: string, reason: "past" | "unplaced") =>
      reason === "past"
        ? `• ${short(name, 40)} — past your spot`
        : `• ${short(name, 40)} — hidden so nothing gets spoiled`,
    /** The day somebody last marked something, appended to their row.
     *
     *  **Absolute, never "12 days ago".** Counting the days since is forbidden
     *  outright — no chasing, no falling behind — and a relative phrase is that
     *  count wearing a friendlier face. The date is the warm reading the field
     *  exists for: whether the two of you are both still going. */
    lastWatched: (day: string) => ` · last on ${day}`,
    /** The ask. One deliberate tap, which is the whole of what the spoiler rule
     *  asks for — the number is not withheld, it is not volunteered. */
    revealButton: "Show how far everyone's got",
    /** Said under a message holding a lid, so the ask is discoverable at the
     *  text tier too. */
    revealHint: () => "Some of that is held back until you ask.",
    /** A member who accepted to read and shows nothing of their own. The app's
     *  word: every button in the feature says follow, and inside a section about
     *  watching a second watching-word carries no information. */
    following: (name: string) => `• ${short(name, 40)} — following along`,
    /** Invited and hasn't answered. Not late, and nobody is waiting on them. */
    notInYet: (name: string) => `• ${short(name, 40)} — not in yet`,
    /**
     * An invitation waiting on the viewer.
     *
     * The bot shows it and does not answer it, and the reason is consent rather
     * than effort: joining decides which of your own records you are offering
     * and whether you are taking part or only reading, which is a form. The one
     * branch a bot COULD do in a tap — accepting as a watcher — is the branch
     * that shares nothing of yours, so offering only that would be a nudge
     * toward it that nobody asked for.
     */
    answerInApp: (subject: string) =>
      `${short(subject, 60)} is waiting on your answer. Joining decides what of yours goes in, so it's a question the Pendi app asks properly.`,
    /**
     * The door beside {@link answerInApp}.
     *
     * A blocked action, not an empty state — the shelf's own select row leads
     * straight into it — so it gets the button `ctx.links.appUrl` is documented
     * for ("the manual door EVERY command points back at"), the same way
     * `track.createElsewhere` and `day.noProfile` do.
     *
     * **Its own string, though the words match `track.createButton` exactly.**
     * That one is the TRACKER-CREATION door and docs/BOT.md records it as
     * already quietly load-bearing — every nudge in the product borrows it, so
     * rewording it for trackers rewords them all. Sharing a fourth caller into
     * that knot to save eleven characters would deepen a debt the doc is asking
     * somebody to pay off.
     */
    openButton: "Open Pendi",
    /** A comparison with nobody else in it yet. First-class, never an error:
     *  one contributor and any number of readers is a whole arrangement. */
    aloneSoFar: () => "Nobody else is in yet.",

    // ── The picture ───────────────────────────────────────────────────────
    /** `/compare card` against a metric. There is no card for one yet, and
     *  saying which door DOES work is more use than an apology. */
    noMetricCard: (name: string) =>
      `There's no picture for tracking together yet — /compare open ${short(name, 40)} shows it in words.`,
    /** The lead over a drawn "watching together" card. */
    cardHeader: (title: string) => `${short(title, 60)}, side by side:`,
    /**
     * What a drawn card is and is not, said on the reply that carries it.
     *
     * Two facts, and the second is the one nobody would guess: the picture is
     * drawn to the FRONTIER OF WHOEVER ASKED, so a lid in it is a lid about
     * this reader and nobody else's. Anyone else looking at the same picture is
     * reading numbers gated to a spot that is not theirs — which is exactly why
     * the sentence beside it says the chat keeps a copy.
     */
    cardScope: () =>
      "It's drawn to where you are, so anything past your own spot stays covered in it.",
  },

  // ── The cycle's hours ───────────────────────────────────────────────────
  balance: {
    /**
     * The lead over the rows.
     *
     * **Tense is fixed by the reader's own date and never by the row data**:
     * present continuous for a day still unfolding, simple past for a revisit,
     * plan-speak for one ahead. A picture that disagreed with the sentence
     * beside it would be the visible half of that bug, so both take the same
     * value.
     */
    header: (tense: "today" | "past" | "ahead", date: string) => {
      if (tense === "today") return `How today's shaping up — ${date}:`;
      if (tense === "past") return `How ${date} landed:`;
      return `How ${date} is shaped:`;
    },
    /** One need's row. Both halves are the engine's own — the label and the
     *  right-hand reading — so a bar in the app and a line here cannot come to
     *  describe the same hours two ways. */
    line: (label: string, reading: string) =>
      `• ${short(label, 40)} — ${reading}`,
    /**
     * Nothing shaped in this cycle at all.
     *
     * Not a scold and not an empty state to fill: a day with no plan on it is
     * an open day, which is the same thing `day.empty` says about the same
     * situation and in the same voice.
     *
     * **Tense-neutral, and deliberately so.** `balance.header` above branches on
     * tense precisely so the bot never speaks about a finished cycle as though
     * it were still coming; this line is reached for the SAME three tenses and
     * so may not carry a word that picks one. "Nothing shaped for the 3rd yet"
     * about a day that ended a week ago is that exact bug, one function lower.
     * Dropping it makes the sentence true in all three.
     *
     * It is not `day.empty` verbatim and should not be: that one says
     * "scheduled", about the blocks on a day, and this one says "shaped", about
     * how a cycle's hours fell across the quotas somebody tends. Two readings of
     * one situation, which is why the claim above is the same thing in the same
     * voice rather than the same words.
     */
    empty: (date: string) => `Nothing shaped for ${date}. An open day.`,
    /** The card's own title, for the reply's words. */
    cardTitle: (date: string) => `Your hours — ${date}`,
  },

  // ── The AI allowance ────────────────────────────────────────────────────
  //
  // **One word for one thing: the bound is a LIMIT.** The app says it
  // ("You've reached your Pendi AI limit for now"), the card says it, and so
  // does this section — three surfaces about one quantity, and a reader who met
  // "allowance", "cap" and "limit" across them would reasonably conclude they
  // were three quantities. `allowance` stays as the name of the THING you have
  // (and as the card's wire kind, which may never be renamed); `limit` is the
  // bound on it.
  allowance: {
    /** Metered, with room. Says the share and the window — never the token
     *  counts, which are a unit nobody thinks in and appear nowhere else in the
     *  product. */
    left: (percent: number, periodDays: number) =>
      `${percent}% of your Pendi AI limit left, over the last ${periodDays} days.`,
    /**
     * Spent.
     *
     * Warm, and never an upsell: somebody who has reached this is already
     * paying, and selling to them here would be rude. The second sentence is
     * the load-bearing half — the window is ROLLING, so nothing renews on a
     * date and "over the next few days" is the only honest shape for when it
     * comes back.
     */
    spent: () =>
      "You've reached your Pendi AI limit for now. It frees up gradually over the next few days as your recent use rolls off.",
    /** Entitled, and nothing is counting. */
    uncapped: () => "No limit on your use.",
    /** Nothing is metered on this deployment at all — which is not the same
     *  statement as unlimited, and must not be drawn as one. */
    unmetered: () => "Nothing is metered here.",
    /**
     * No Pendi AI on this account.
     *
     * Leads with what a person HAS, the way the free plan's own copy does, and
     * closes the door nobody should have to hunt for. It is the same promise
     * `ai.entitlement` makes at the 402: everything else here works exactly the
     * same without it.
     */
    off: () => "All of Pendi's planning, no AI.",
    upgradeButton: "See plans",
    cardTitle: () => "Pendi AI",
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
