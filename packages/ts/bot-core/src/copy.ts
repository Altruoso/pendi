// Every user-facing string the bot can say, in one file, because tone is
// reviewable only in aggregate. What it is written against — the habits, the
// refusals, and the app's word for each act — is docs/BOT.md § "How the bot
// sounds".

/** Trim a user-supplied string for safe inclusion in a sentence. */
function short(s: string, max = 60): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** A counted amount, rounded. **Two decimals, not one:** a twenty-minute log
 *  against an hours pursuit is `0.33` and a two-minute one `0.03`, and at one
 *  decimal the second renders "0 hours so far" — the bot telling somebody the
 *  thing they just recorded did not happen. */
function amount(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** A window of days ahead. It STARTS today, so one day is today and two are
 *  today and tomorrow — see docs/BOT.md § "Naming a window" before picking
 *  between this and {@link pastWindow}. */
function window(ahead: number): string {
  if (ahead <= 1) return "today";
  if (ahead === 2) return "today and tomorrow";
  return `the next ${ahead} days`;
}

/** The mirror of {@link window}: a window ENDING today, so one day is today and
 *  two are today and yesterday. Exactly one caller (`compare.metricHeader`) —
 *  pick by which direction the READ went, never by how the sentence sounds.
 *  docs/BOT.md § "Naming a window". */
function pastWindow(back: number): string {
  if (back <= 1) return "today";
  if (back === 2) return "today and yesterday";
  return `the last ${back} days`;
}

/** The days and months the bot SAYS — not the tables commands/when.ts parses
 *  with, which are an input vocabulary and have to accept "sept" and "thur".
 *  Collapsing the two would either refuse an abbreviation somebody typed or
 *  print one nobody would write. */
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

function stepsDone(done: number, total: number): string {
  return `${done} of ${total} ${total === 1 ? "step" : "steps"} done`;
}

/** `HH:MM` from minutes past midnight — the clock half of a moment. */
function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.round(minutes) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The media kinds, in words. `fiction` needs more than a capital: "Kind:
 *  Fiction" beside "Kind: Book" reads as a genre rather than a format, and most
 *  books are fiction. */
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

/** What one unit of a kind is CALLED. The noun may not come from the field:
 *  `TrackedMedia.watchedEpisodes` counts chapters too, so a "+1 ep" button
 *  beside "Kind: Manga" is the schema talking over the person. */
const UNIT_WORDS: Record<string, { short: string; one: string; many: string }> =
  {
    anime: { short: "ep", one: "episode", many: "episodes" },
    tv: { short: "ep", one: "episode", many: "episodes" },
    manga: { short: "ch", one: "chapter", many: "chapters" },
    // Webtoons are numbered in EPISODES by the platforms that publish them, so
    // the neighbouring manga row's "chapter" is the wrong word here.
    webtoon: { short: "ep", one: "episode", many: "episodes" },
    fiction: { short: "ch", one: "chapter", many: "chapters" },
  };

function unit(kind: string) {
  return UNIT_WORDS[kind] ?? UNIT_WORDS.anime;
}

/** The four playlist buckets, in words. Keyed by the status STRING rather than
 *  by `MediaStatus`: importing that type would point copy.ts at commands/,
 *  which every command file already points back here. */
const STATUS_WORDS: Record<string, string> = {
  watching: "in progress",
  "caught-up": "caught up",
  "not-started": "not started",
  completed: "finished",
  // A first-class choice a person can type, not the absence of one — without a
  // word here the lead line reads "In your playlist — all · 19 titles".
  all: "everything",
};

/** Nothing in this bucket. One line per bucket, because the template form
 *  ("Nothing {word} right now") produces "Nothing finished right now", which
 *  reads as a complaint about somebody's week. */
const STATUS_EMPTY: Record<string, string> = {
  watching: "Nothing on the go right now.",
  "caught-up": "Nothing sitting caught up right now.",
  "not-started": "Everything in your playlist has been started.",
  completed: "Nothing finished yet.",
  // Unreachable today — an empty `all` is answered a step earlier by
  // `listEmpty`. Here so the table covers its own key space regardless.
  all: "Nothing in your playlist yet.",
};

/** What a PURSUIT's unit is CALLED. Singular AND plural, because the first hour
 *  somebody logs renders "1 hours so far" otherwise — and that is the sentence
 *  a person is likeliest to read. `verb` is the button's word where the noun
 *  will not do ("Log percent" is not something anybody says); absent means the
 *  plural is already right. */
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

function punit(unit: string, n?: number): string {
  const w = PURSUIT_UNIT_WORDS[unit];
  if (!w) return unit;
  return n === 1 ? w.one : w.many;
}

function pverb(unit: string): string {
  const w = PURSUIT_UNIT_WORDS[unit];
  return w ? (w.verb ?? w.many) : unit;
}

export const copy = {
  link: {
    needed: () =>
      "Let's get you connected first — open the link below, sign in, and approve. Takes a few seconds, and then everything here works.",
    prompt: () =>
      "Open this to connect your Pendi account. You'll approve it in your own browser, signed in as you.",
    button: "Connect Pendi",
    already: (label?: string) =>
      label ? `You're connected as ${short(label, 40)}.` : "You're connected.",
    unlinkAsk: () =>
      "This disconnects your Pendi account from here — commands will stop working until you connect again. Nothing in Pendi itself is deleted.",
    unlinkButton: "Disconnect",
    unlinkConfirmButton: "Yes, disconnect",
    unlinkDone: () =>
      "Disconnected. Your Pendi account is untouched — connect again any time with /link.",
    notConnected: () =>
      "You're not connected here — nothing to disconnect. /link sets it up when you want it.",
    /** The device-code path: the person types a code rather than following a
     *  personal URL. */
    deviceCode: (userCode: string) =>
      `Open the link below and enter this code: ${userCode}`,
    expired: () =>
      "That connection link has expired — run /link again for a fresh one.",
  },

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
    alreadyDone: (title: string) =>
      `"${short(title, 80)}" is already done — nice ✓`,
    notFound: (query: string) =>
      `I couldn't find an open to-do matching "${short(query, 40)}". /todo list shows what's there.`,
    ambiguous: (query: string) =>
      `A few things match "${short(query, 40)}" — which one?`,
    pickPlaceholder: "Pick a to-do",
    doneButton: "Done ✓",
  },

  track: {
    logged: (name: string, value: number, unit?: string) =>
      `${short(name, 40)}: ${value}${unit ? ` ${unit}` : ""} today.`,
    listEmpty: () =>
      "No trackers yet. You can create them in the Pendi app, then log them from here.",
    listHeader: () => "Today so far:",
    /** Names the DAY rather than repeating "today": a message somebody scrolls
     *  back to next week should still say which day it counted. */
    cardTitle: (date: string) => `Your trackers — ${date}`,
    notFound: (query: string) =>
      `I don't see a tracker called "${short(query, 40)}". /track list shows yours.`,
    ambiguous: (query: string) =>
      `More than one tracker matches "${short(query, 40)}" — which did you mean?`,
    pickPlaceholder: "Pick a tracker",
    plusOne: "+1",
    createElsewhere: () => "New trackers are set up in the Pendi app.",
    createButton: "Open Pendi",
    /** A derived tracker computes its own days; there is nothing to tap. */
    notManual: (name: string) =>
      `${short(name, 40)} fills itself in from your activity, so there's nothing to log by hand.`,
  },

  playlist: {
    searchEmpty: (query: string) =>
      `Nothing came back for "${short(query, 40)}". A different spelling, or the original title, usually does it.`,
    searchHeader: (query: string, shown: number, found: number) =>
      found > shown
        ? // "a few matches — the closest 25 of 60" argues with itself in one line.
          `Matches for "${short(query, 40)}" — the closest ${shown} of ${found}:`
        : `A few matches for "${short(query, 40)}":`,
    pickPlaceholder: "Pick a title",
    addButton: "Add to playlist",
    added: (title: string) => `Added "${short(title, 80)}" to your playlist.`,
    listEmpty: () =>
      "Your playlist is empty. /playlist add finds something to put in it.",
    /** Empty because of the FILTER, not because the playlist is. */
    listEmptyKind: (kind: string) =>
      `Nothing under ${kind} in your playlist yet. /playlist add finds something to put there.`,
    /** Says which SHELF and how long — never anything about the title, which
     *  the card below it draws, and never the position, which is `degrade`'s
     *  (replies.ts). */
    listHeader: (statusWord: string, total: number, kind?: string) =>
      `In your playlist — ${statusWord}${kind ? `, ${kind}` : ""} · ${total} ${
        total === 1 ? "title" : "titles"
      }`,
    statusWord: (status: string) => STATUS_WORDS[status] ?? status,
    statusEmpty: (status: string) =>
      STATUS_EMPTY[status] ?? `Nothing ${STATUS_WORDS[status] ?? status}.`,
    /** Where the rest of the playlist went — "3 not started · 2 caught up · 12
     *  finished". Empty buckets are left out: a count of zero is not somewhere
     *  to go. */
    statusCounts: (parts: { word: string; count: number }[]) =>
      parts.map((p) => `${p.count} ${p.word}`).join(" · "),
    /**
     * The runnable door onto the fullest of those other buckets.
     *
     * Takes the WHOLE command, already composed: only the caller knows whether
     * a `kind:` filter is in play and has to survive the hop, and a sentence
     * that spells the syntax here lands as
     * `/playlist list status:/playlist list status:completed`. Core owns the
     * sentence, the command owns its own syntax — the split {@link
     * general.pagePosition} draws too.
     */
    statusDoor: (command: string) => `${command} opens those.`,
    kindWord: (kind: string) => KIND_WORDS[kind] ?? kind,
    kindLabel: "Kind",
    progressLabel: "Progress",
    progressOf: (seen: number, total: number) => `${seen} of ${total}`,
    /** No total to count against — the provider never said how long it runs. */
    progressSoFar: (seen: number, kind: string) =>
      `${seen} ${unit(kind).many} so far`,
    /** Reports the RECORD, not the person: "not started" asserts something
     *  Pendi cannot know, since plenty of people are three episodes in and have
     *  simply not said so. Same words as `media-comparison-view.ts`. */
    progressNone: () => "Nothing marked yet",
    progressFinished: () => "Finished ✓",
    /** Says "so far" out loud: the count behind it is the total captured at
     *  track time, not an aired tally (commands/media-status.ts), so flat
     *  "caught up" would promise something nobody here has counted. */
    progressCaughtUp: () => "Caught up on what's out so far",
    /** Drawn only where the list is unfiltered — on a filtered page every card
     *  would say the same word. */
    statusLabel: "Where it's at",
    /** The verb on a pursuit's log button — "Log hours" beside Baldur's Gate
     *  III, in the unit that thing is actually counted in. */
    logButton: (pursuitUnit: string) => `Log ${pverb(pursuitUnit)}`,
    /** Unit-less, and it has to be: the promote endpoint DERIVES the unit from
     *  the provider's metadata, so a unit named here is a guess printed on a
     *  button that then produces a different one. */
    startCountingButton: () => "Start counting",
    /**
     * Promoted. Names the unit, because that is what the next button asks for.
     *
     * Says "counted", never "on your shelf": `shelved` is this product's word
     * for a pursuit deliberately set aside — the opposite state, and the one
     * this very reply branches on — so announcing that counting has STARTED
     * with the word for stopping is one word for two opposite things.
     */
    pursued: (title: string, pursuitUnit: string) =>
      `${short(title, 60)} is being counted now, in ${punit(pursuitUnit)}.`,
    alreadyPursued: (title: string, pursuitUnit: string) =>
      `${short(title, 60)} is already being counted, in ${punit(pursuitUnit)}.`,
    /** "12 of 40 hours", in the PURSUIT's unit rather than the media kind's.
     *  The noun is counted off the TOTAL, which is what it agrees with — "1 of
     *  40 hours", not "1 of 40 hour". */
    pursuitProgressOf: (current: number, total: number, unit: string) =>
      `${amount(current)} of ${amount(total)} ${punit(unit, total)}`,
    /** The same count with no finish line — an open-run promote leaves `total`
     *  unset on purpose, so this is the common case and not the odd one. */
    pursuitProgressSoFar: (current: number, unit: string) =>
      `${amount(current)} ${punit(unit, current)} so far`,
    pursuePlaceholder: "Pick one to start counting",
    notInPlaylist: (query: string) =>
      `I don't see "${short(query, 40)}" in your playlist. /playlist list shows what's there, and /playlist add puts something new in it.`,
    /** The verb on the mark-one-more button. The subject is composed on by
     *  `subjectLabel` (commands/labels.ts). */
    episodeButton: (kind: string) => `+1 ${unit(kind).short}`,
    /** The noun alone rather than inside a sentence, because a card spec wants
     *  it that way and picking one back out of a rendered line would be a
     *  surface parsing its own copy. */
    partWord: (kind: string) => unit(kind).many,
    /** Kind-NEUTRAL, and it has to be: one select spans anime and manga at
     *  once, so "Mark an episode" over a row reading "+1 ch" is the bot
     *  contradicting itself in one glance. */
    episodePlaceholder: "Mark one more",
    episodeLogged: (title: string, n: number, kind: string) =>
      `${short(title, 60)} — ${unit(kind).one} ${n} ✓`,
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

  progress: {
    pickPlaceholder: "What moved?",
    nothingToLog: () =>
      "Nothing to log progress against yet — pursuits and projects live in the Pendi app, and they'll show up here once you have one.",
    formTitle: "Log progress",
    amountLabel: "How much",
    noteLabel: "Note (optional)",
    logged: (label: string) => `Logged against ${short(label, 60)}.`,
    rejected: (detail: string) => `That didn't go through — ${detail}`,
  },

  day: {
    noProfile: () =>
      "Pendi doesn't know your rhythms yet — a few minutes of setup in the app and your days will start building themselves.",
    setupButton: "Set up Pendi",
    empty: (date: string) => `Nothing scheduled for ${date}. An open day.`,
    header: (date: string) => `Your day — ${date}`,
  },

  free: {
    /**
     * ONE line for BOTH "they haven't connected Pendi" and "you two aren't
     * friends yet", and that is a privacy property rather than a shortcut: two
     * readings let anybody paste platform ids and learn which belong to Pendi
     * users (docs/BOT.md § "Resolving somebody a person tagged").
     */
    noSharedView: () =>
      "I can't see a shared calendar with them yet — they may not have connected Pendi here, or you two aren't connected in the app. Sending them /link is a good start.",
    none: () =>
      "No shared gaps in that stretch — it happens. Try a wider window?",
    header: (name: string) => `When you and ${short(name, 40)} are both free:`,
    selfHeader: () => "When you're free:",
    /** Names the WINDOW, which the text header doesn't: "no gaps" means
     *  something different over two days than over a fortnight. */
    windowTitle: (name: string | undefined, ahead: number) =>
      name
        ? `You and ${short(name, 40)} — ${window(ahead)}`
        : `Your free time — ${window(ahead)}`,
  },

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
    /** Lost a compare-and-set race twice. */
    raceLost: () =>
      "Someone got there first — here's where the timer actually is.",
    phaseWork: "Focusing",
    phaseBreak: "On a break",
    phasePaused: "Paused",
    pauseButton: "Pause",
    resumeButton: "Resume",
    stopButton: "Stop",
    /** A session untouched for half a day. */
    stale: () => "This one's been running a while — still going?",
  },

  ai: {
    thinking: () => "Thinking…",
    working: (what: string) => `${short(what, 60)}…`,
    /** For a tool we have no phrasing for. De-underscoring the identifier
     *  (`set_understanding_narrative` → "set understanding narrative") is the
     *  backend leaking into the UI wearing a thin disguise. */
    workingGeneric: () => "Working on that",
    confirmButton: "Confirm",
    dismissButton: "Not now",
    committed: (summary: string) => summary,
    dismissed: () => "Left it as it was.",
    /** The nonce is gone: either already used, or older than the store's TTL. */
    cardGone: () => "That one's already settled or expired — ask me again?",
    planUpdated: (date: string) =>
      `Your plan for ${date} shifted a little — /day to see it.`,
    /** The commit path only learns THAT a plan moved, never which day's
     *  (`ChatCommitResult.planUpdated` is a bare boolean), so naming today here
     *  would be wrong for every commit that shifted tomorrow. */
    planUpdatedSomewhere: () =>
      "That shifted your plan a little — /day to see it.",
    streamError: () =>
      "I lost my thread there, sorry. Ask me again and I'll pick it up.",
    /**
     * 402 — no AI entitlement.
     *
     * **Names EVERY ungated command, not a sample, and grows with the
     * registry:** somebody who reads a partial list and doesn't see the one
     * they use concludes it went too. Deliberately no count — a numeral is a
     * second thing to keep in step.
     */
    entitlement: () =>
      "Chatting with Pendi needs an active subscription. Everything else here — /link, /todo, /track, /compare, /playlist, /releases, /progress, /project, /day, /balance, /free, /hangout, /focus, /remind and /allowance — works exactly the same without it.",
    upgradeButton: "See plans",
    /** 429 — an entitled person reached their limit. Never an upsell: they are
     *  already paying. */
    quota: () =>
      "You've reached your Pendi AI limit for now — /allowance shows when it frees up. The other commands are all still here.",
    /** 409 — a turn is already in flight for this person. */
    busy: () => "I'm still mid-thought on your last message — one sec.",
  },

  when: {
    /**
     * A resolved moment, in words — "Wednesday 12 August at 09:00".
     *
     * **Exists so a misparse is visible before it costs anything**, which is
     * why every command reading a `when` echoes it back: a reminder filed for
     * the wrong day is a message that never arrives, and the moment it is set
     * is the only moment anybody can catch that. Weekday first, because that is
     * the half people check. The zone is deliberately NOT printed — an IANA
     * identifier on a line about somebody's Tuesday — and the one case where it
     * matters is said once a session by {@link general.noTimezone}.
     */
    moment: (date: string, minutes: number) =>
      `${WEEKDAY_NAMES[weekdayIndex(date)]} ${Number(date.slice(8, 10))} ${
        MONTH_NAMES[Number(date.slice(5, 7)) - 1]
      } at ${clock(minutes)}`,
    /** A day alone, short — "Mon 10 Aug". The form a LIST wants: a release's
     *  clock time is usually a provider's midnight rather than anything a
     *  person planned around. */
    shortDay: (date: string) =>
      `${SHORT_WEEKDAY_NAMES[weekdayIndex(date)]} ${Number(date.slice(8, 10))} ${
        SHORT_MONTH_NAMES[Number(date.slice(5, 7)) - 1]
      }`,
    /** A set of weekdays, in words — "Mon, Wed", from the iCalendar codes a
     *  recurring plan carries. An unknown code is passed through rather than
     *  dropped: it should read a little oddly, never vanish from a sentence
     *  about when to turn up. */
    weekdays: (codes: readonly string[]) =>
      codes.map((c) => WEEKDAY_BY_CODE[c] ?? c).join(", "),
    /** Nothing in it named a time. This is the line that teaches the whole
     *  grammar, so it is worth the extra few words. */
    unclear: (input: string) =>
      `I couldn't tell when "${short(input, 40)}" is. These all work: "in 20 minutes", "tomorrow 9am", "friday", "18:30", "20 aug", "2026-08-20".`,
    /** A slash-or-dot date, refused rather than guessed (when.ts). Names BOTH
     *  punctuations, because `AMBIGUOUS_DATE` matches both and somebody who
     *  typed `20.8` would read a sentence about slashes as an answer to
     *  somebody else's mistake. */
    ambiguousDate: () =>
      'A date written with slashes or dots could be day-then-month or month-then-day, and the two are months apart — so I\'d rather not guess. Try "20 aug" or "2026-08-20".',
    /** A specific moment already behind us. */
    past: () =>
      'That moment\'s already gone. Give me one ahead — "tomorrow 9am", or "friday".',
    tooFar: () =>
      "That's further out than I can hold onto — two years is my limit.",
  },

  remind: {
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
    /** The moment arrives already in the person's own zone. */
    line: (message: string, moment: string) =>
      `• ${short(message, 80)} — ${moment}`,
    dismissButton: "Clear",
    pickPlaceholder: "Pick a reminder",
    dismissed: (message: string) => `Cleared "${short(message, 80)}".`,
    alreadyGone: () => "That one's already cleared.",
  },

  releases: {
    /** The lead over the two groups. Four branches rather than one template:
     *  both bounds can legitimately be zero, and "the last 0 days and the next
     *  0" is a sentence no template avoids producing. The window rules — always
     *  name where it STARTS, and let each side carry its own unit — are
     *  docs/BOT.md § "Naming a window". */
    header: (back: number, ahead: number) => {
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
     * **Counts the whole set, never the page**, and both arguments are bare
     * numbers, so this is the only thing a caller has to go on: on page two the
     * counted rows are precisely NOT the cards below. Which slice you are
     * looking at is {@link general.pagePosition}'s to say. A heading and only a
     * heading — `role: "entry"` means `text` sits OVER the list, and drawing
     * the rows here too says everything twice. Either side is dropped when
     * empty rather than reading "0 coming up".
     */
    split: (aired: number, coming: number) =>
      [
        aired > 0 ? `${aired} out now` : null,
        coming > 0 ? `${coming} coming up` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    /** Nothing in the window. Branches for the same reason {@link header} does
     *  and needs it more, since this line is the WHOLE reply: "nothing's due
     *  just yet" to somebody who asked for `ahead:0` reports on a future they
     *  did not ask about. */
    none: (back: number, ahead: number) => {
      if (back > 0 && ahead > 0)
        return "Nothing out of your playlist landed in that stretch, and nothing's due just yet.";
      if (back > 0)
        return "Nothing out of your playlist landed in that stretch.";
      if (ahead > 0) return "Nothing out of your playlist is due just yet.";
      return "Nothing out of your playlist today.";
    },
    /** Nothing tracked at all — a different sentence from {@link none}, since
     *  there is nowhere for a release to come FROM yet. */
    notTracking: () =>
      "Nothing in your playlist to watch for yet. /playlist add starts it off.",
    pickPlaceholder: "Mark one you've watched",
    /** What one row of that picker does — "Next episode 5". The number the row
     *  will actually advance to, never the release's own label: `+1` marks the
     *  lowest UNMARKED part, which is not necessarily the one that just
     *  aired. */
    nextUp: (kind: string, n: number) => `Next ${unit(kind).one} ${n}`,
    airedField: "Out",
    comingField: "Due",
    /**
     * Everything that aired IN THIS WINDOW is already marked off.
     *
     * **The caller may only draw this where it is literally true**, which is
     * narrower than "no doors on this page": a film or a game that landed
     * yesterday and was never opened also produces no door, and this sentence
     * would then grade somebody on a thing they had not done. See
     * `everyAiredRowIsFinished` (releases.command.ts).
     *
     * **And it names the stretch it looked at**, because the window is not
     * everything either — unqualified, `/releases back:3` tells somebody with a
     * month of unwatched episodes that they are caught up on everything.
     */
    allCaughtUp: (back: number) => {
      if (back === 0) return "You're caught up on everything out today.";
      if (back === 1) return "You're caught up on everything since yesterday.";
      return `You're caught up on everything from the last ${back} days.`;
    },
  },

  project: {
    listEmpty: () =>
      "No projects yet. They're set up in the Pendi app, and they'll show up here once you have one.",
    listHeader: (n: number) =>
      n === 1
        ? "Your projects — just the one:"
        : `Your projects — ${n} of them:`,
    /** Steps done over steps total. Pendi computes a `health` for every project
     *  ("at-risk", "behind") and this deliberately does not print it: the count
     *  is a fact, "behind" is a verdict. */
    progress: (done: number, total: number) => stepsDone(done, total),
    listLine: (title: string, done: number, total: number) =>
      `• ${short(title, 60)} — ${stepsDone(done, total)}`,
    /** The SHELF picker, whose rows open a project. */
    pickPlaceholder: "Open a project",
    /** The STEP picker, whose rows WRITE — never the shelf's word above. */
    stepPickPlaceholder: (op: "done" | "reopen") =>
      op === "done" ? "Mark one done" : "Pick one back up",
    notFound: (query: string) =>
      `I don't see a project called "${short(query, 40)}". /project list shows yours.`,
    ambiguous: (query: string) =>
      `A few projects match "${short(query, 40)}" — which one?`,
    noSteps: (title: string) =>
      `${short(title, 60)} hasn't been broken into steps yet. That's done in the Pendi app, and then you can log against them from here.`,
    allDone: (title: string) =>
      `Every step of ${short(title, 60)} is done. Nice one.`,
    stepHeader: (title: string, open: number) =>
      `${short(title, 60)} — ${open} ${open === 1 ? "step" : "steps"} still open`,
    stepLabel: "Step",
    effortLabel: "Logged",
    dueLabel: "Aiming for",
    logged: (minutes: number) => `${minutes} min so far`,
    loggedNone: () => "Nothing logged yet",
    /** Waiting on an unfinished dependency. */
    waiting: () => "Waiting on an earlier step",
    /** The quick-log button. Names its own amount, so a tap is never a
     *  surprise; the number is the interval `/focus start` defaults to. */
    logButton: (minutes: number) => `Log ${minutes}m`,
    doneButton: "Mark done",
    loggedStep: (step: string, minutes: number) =>
      `${minutes} min on "${short(step, 60)}" ✓`,
    markedDone: (step: string) => `"${short(step, 60)}" — done ✓`,
    alreadyDone: (step: string) => `"${short(step, 60)}" is already done ✓`,
    stepNotFound: (query: string, project: string) =>
      `I don't see a step called "${short(query, 40)}" in ${short(project, 40)}.`,
    /**
     * Several steps match, and the request carried an AMOUNT — so every
     * candidate is a line somebody can retype, carrying their own arguments
     * back.
     *
     * **No picker is possible in this branch**: a select row carries one action
     * and an action carries a verb but no amount, so a menu would silently
     * substitute the button's own constant for the number that was typed. Where
     * the request IS a bare verb, {@link stepAmbiguousPick} gives back the tap.
     */
    stepAmbiguous: (query: string, commands: string[]) =>
      `A few steps match "${short(query, 40)}" — say which:\n${commands.join("\n")}`,
    stepAmbiguousPick: (query: string) =>
      `A few steps match "${short(query, 40)}" — which one?`,
    /** `/project log` with nothing to say. */
    needsSomething: () =>
      "Tell me how long, or whether it's finished — minutes:25, done:true, or done:false to pick one back up. Any mix is fine.",
    reopened: (step: string) =>
      `Picked "${short(step, 60)}" back up — it's on the go again.`,
    /** The way back, offered on the reply that marked something done: the
     *  carousel filters finished steps out, so this button's effect is
     *  invisible on the surface it sits on. */
    undoButton: "Pick it back up",
    /** The step is gone, or the project is. Same event to the person. */
    stepGone: () =>
      "That step isn't there any more — /project list shows what is.",
  },

  hangout: {
    /** No circles yet. Says the genuinely confusing thing out loud — a chat
     *  server is not a Pendi circle — because somebody typing /hangout in one
     *  reasonably expects the channel's members to be the group. */
    noCircles: () =>
      "Hangouts run on your Pendi circles — the people you've actually added, not this channel's members. You can start a circle in the Pendi app, invite whoever you like, and then plan things here.",
    /** Several circles and none named. Lists them rather than picking. */
    pickCircle: (names: string[]) =>
      `Which circle? ${names.join(", ")} — add it to the command, like /hangout when circle:${names[0]}.`,
    circleNotFound: (query: string) =>
      `I don't see a circle called "${short(query, 40)}". /hangout when lists the ones you're in.`,
    nobodySharing: (name: string) =>
      `Nobody in ${short(name, 40)} is sharing their free time yet, so there's no overlap to show. Sharing is a switch each person flips in the app, whenever they want to.`,
    /** A circle of one. Different from {@link nobodySharing} — there is nobody
     *  to share WITH yet, and the fix is an invitation, not a switch. */
    aloneInCircle: (name: string) =>
      `You're the only one in ${short(name, 40)} so far. Invite whoever you'd like from the Pendi app, and their free time will show up here once they share it.`,
    onceWhen: (day: string, clock: string) => `${day} at ${clock}`,
    /** Says "every" out loud, so a weekly and a one-off are never mistaken for
     *  each other at a glance. */
    weeklyWhen: (days: string, clock: string) => `Every ${days} at ${clock}`,
    noWindows: (name: string, days: number) =>
      `No stretch where ${short(name, 40)} is free together in ${window(days)}. Worth trying a wider window?`,
    /** Free time is a LOOKAHEAD (`getCircleAvailability`), so this takes
     *  {@link window} like `noWindows` and `windowCard` either side of it —
     *  all three describe ONE read and must point the same way. */
    windowsHeader: (name: string, days: number) =>
      `When ${short(name, 40)} is free — ${window(days)}:`,
    windowLine: (
      day: string,
      start: string,
      end: string,
      free: number,
      of: number,
    ) => `• ${day} ${start}–${end} — ${free} of ${of} free`,
    windowCard: (name: string, days: number) =>
      `${short(name, 40)} — ${window(days)}`,
    planned: (title: string, moment: string) =>
      `"${short(title, 80)}" is on the board — ${moment}. Everyone in the circle can say whether they're in.`,
    listEmpty: (name: string) =>
      `Nothing planned in ${short(name, 40)} yet. /hangout plan puts something on the board.`,
    /** Several plans match, and one tap settles it: the answer's second value
     *  is a REQUIRED argument, so only the plan was ever ambiguous. */
    rsvpAmbiguous: (query: string) =>
      `A few plans match "${short(query, 40)}" — which one?`,
    rsvpPlaceholder: (going: boolean) =>
      going ? "Pick the one you're in for" : "Pick the one you can't make",
    listHeader: (name: string, n: number) =>
      `Planned in ${short(name, 40)} — ${n} ${n === 1 ? "thing" : "things"}:`,
    whenLabel: "When",
    lengthLabel: "For",
    rsvpLabel: "So far",
    rsvpCounts: (going: number, of: number) => `${going} of ${of} in`,
    goingButton: "I'm in",
    declineButton: "Can't make it",
    going: (title: string) => `You're in for "${short(title, 80)}".`,
    declined: (title: string) =>
      `Noted — you're out for "${short(title, 80)}". No bother.`,
    length: (minutes: number) =>
      minutes % 60 === 0
        ? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`
        : `${minutes} min`,
    /** The hangout is gone, or the circle is. */
    gone: () => "That plan isn't there any more — /hangout list shows what is.",
    notAMember: () =>
      "You're not in that circle any more. /hangout when shows the ones you are.",
  },

  // Shared by every command that draws a picture, because what they have to say
  // is a fact about the PLATFORM rather than about any of them.
  card: {
    /** Said BEFORE anybody can move the picture anywhere — required by
     *  docs/CARD_IMAGES.md, whose fourth point is the whole reason: a channel
     *  keeps its own public copy that nothing here can take back, and a
     *  `watching` card names other people. It is a consequence, not a
     *  mechanism; the link's lifetime is ours to know. Drawn only where a
     *  picture actually arrived. */
    publishes: () =>
      "Sharing this picture into a channel is permanent — everyone there keeps it, and it can't be unshared.",
    /** The mint didn't answer. Everything the picture would have said is
     *  already in the words above it — said out loud all the same, because a
     *  card that silently stops appearing is a thing people assume they
     *  broke. */
    noPicture: () => "(No picture this time — it's all here in words.)",
  },

  // One section for both comparison kinds, under the phrase that belongs to
  // neither feature's brand.
  //
  // **Nothing in here ranks anybody, and that is enforced by shape rather than
  // by tone:** no template takes two people's numbers at once, so every
  // function below is handed ONE person's position and can only describe one
  // person.
  compare: {
    listEmpty: () =>
      "Nothing side by side yet. A metric you track with someone, or a title you're watching together, both start in the Pendi app — and they'll show up here once you have one.",
    listHeader: (n: number) =>
      n === 1 ? "Side by side — just the one:" : `Side by side — ${n} of them:`,
    /** One row of the shelf. `withWhom` is empty for a comparison nobody has
     *  accepted yet, and the row simply ends. */
    listLine: (subject: string, withWhom: string, waiting: boolean) =>
      `• ${short(subject, 60)}${withWhom ? ` — with ${withWhom}` : ""}${
        waiting ? " · waiting on you" : ""
      }`,
    /** The shelf's picker: the rows open something and write nothing. */
    pickPlaceholder: "Open one",
    /** What a shelf row IS. Both names are the app's own adjacent section
     *  headings (`chat-friend-info.svelte`, `circle-detail.svelte`) and may not
     *  be reworded here — docs/BOT.md § "How the bot sounds". */
    rowKind: (title: boolean, withWhom: string) =>
      `${title ? "Watching together" : "Tracking together"}${
        withWhom ? ` · with ${withWhom}` : ""
      }`,
    you: "You",
    /** An accepted, bound participant the per-viewer payload did not carry — a
     *  real state, since the series is capped. They belong on the list (leaving
     *  them out reads as having left) and nothing may be said about numbers
     *  nobody sent. */
    memberOnly: (name: string) => `• ${short(name, 40)}`,
    /** In, and the title is not on their playlist — so there is nothing of
     *  theirs to point at. */
    notOnPlaylist: (name: string) =>
      `• ${short(name, 40)} — not on their playlist yet`,
    /** The viewer's own binding is dangling: untracking a title and adding it
     *  back mints a NEW row, and the membership then points at nothing. */
    yourCopyUnlinked: () =>
      "• You — your copy isn't linked. Adding this title back to your playlist in the Pendi app links it again.",
    notFound: (query: string) =>
      `I don't see "${short(query, 40)}" among the things you have side by side. /compare list shows what's there.`,
    ambiguous: (query: string) =>
      `A few match "${short(query, 40)}" — which one?`,
    gone: () => "That one isn't there any more — /compare list shows what is.",
    /** Who else is in, named from the ACCEPTED members and never from `owner`
     *  — that field is the historical creator and can credit somebody who left
     *  long ago (docs/COMPARISONS.md). */
    withWhom: (names: string[]) => {
      if (names.length === 0) return "";
      if (names.length === 1) return names[0];
      if (names.length === 2) return `${names[0]} and ${names[1]}`;
      const rest = names.length - 2;
      return `${names[0]}, ${names[1]} and ${rest} other${rest === 1 ? "" : "s"}`;
    },

    /** The lead over a tracker comparison. Names the window BACKWARDS, with
     *  {@link pastWindow}: every number under this header has already
     *  happened. */
    metricHeader: (name: string, days: number) =>
      `${short(name, 60)} — ${pastWindow(days)}:`,
    /**
     * One contributor's own days, in their OWN unit, against their OWN goal.
     *
     * **No percentage, in any branch** — mixed units are what make ranking
     * impossible, and a printed share is what puts "Sam's at 120%, you're at
     * 40%" back on the screen. "Typically" rather than "on average" because the
     * figure is a MEDIAN.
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
    /** A contributor who has logged nothing in the window. */
    metricNothing: (name: string) =>
      `• ${short(name, 40)} — nothing logged in this stretch`,
    /** Bound nothing yet. The difference between this and {@link metricNothing}
     *  is the whole reason `hasBound` is on the wire: a surface that cannot
     *  tell them apart quietly accuses somebody of not logging. */
    metricUnbound: (name: string) =>
      `• ${short(name, 40)} — hasn't picked a tracker yet`,

    titleHeader: (title: string) => `${short(title, 60)} — where everyone is:`,
    /**
     * The frontier first, then how much they have marked. Neither implies the
     * other — five marked could be parts 1–5 or 1, 2, 3, 4 and 11 — which is
     * why the pair is printed rather than either alone.
     *
     * A denominator appears only where one is in hand. It is PER-MEMBER and two
     * members may honestly disagree about it, so a difference is never an error
     * here.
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
     *  web use for the same state. */
    positionNothing: (name: string) =>
      `• ${short(name, 40)} — Nothing marked yet`,
    /**
     * A lid. Two readings, because a reader with no point of their own has no
     * "spot" for anything to be past.
     *
     * **Neither says anything about the person behind it.** "Past your spot" is
     * a fact about the READER, identical on every covered row in one message,
     * and that uniformity is what stops a lid from being a disclosure of its
     * own. It is `coverLabel`'s own word; the other branch deliberately is not,
     * because `coverLabel`'s sibling is a BUTTON verb and a text row saying it
     * would instruct rather than describe.
     */
    covered: (name: string, reason: "past" | "unplaced") =>
      reason === "past"
        ? `• ${short(name, 40)} — past your spot`
        : `• ${short(name, 40)} — hidden so nothing gets spoiled`,
    /** The day somebody last marked something. **Absolute, never "12 days
     *  ago"** — a relative phrase is a count of days-since wearing a friendlier
     *  face (docs/BOT.md § "How the bot sounds"). */
    lastWatched: (day: string) => ` · last on ${day}`,
    /** The ask. One deliberate tap: the number is not withheld, it is not
     *  volunteered. */
    revealButton: "Show how far everyone's got",
    /** Said under a message holding a lid, so the ask is discoverable at the
     *  text tier too. */
    revealHint: () => "Some of that is held back until you ask.",
    /** A member who accepted to READ and shows nothing of their own. */
    following: (name: string) => `• ${short(name, 40)} — following along`,
    notInYet: (name: string) => `• ${short(name, 40)} — not in yet`,
    /** An invitation waiting on the viewer. The bot shows it and does not
     *  answer it — docs/BOT.md § "How the bot sounds" for why the one branch a
     *  tap COULD carry is the one it must not offer alone. */
    answerInApp: (subject: string) =>
      `${short(subject, 60)} is waiting on your answer. Joining decides what of yours goes in, so it's a question the Pendi app asks properly.`,
    /** The door beside {@link answerInApp}. **Its own string, though the words
     *  match `track.createButton` exactly** — that one is the tracker-creation
     *  door and every nudge in the product already borrows it (docs/BOT.md), so
     *  sharing a fourth caller in would deepen that knot to save eleven
     *  characters. */
    openButton: "Open Pendi",
    /** A comparison with nobody else in it yet — first-class, never an error. */
    aloneSoFar: () => "Nobody else is in yet.",

    /** `/compare card` against a metric — there is no card for one yet. */
    noMetricCard: (name: string) =>
      `There's no picture for tracking together yet — /compare open ${short(name, 40)} shows it in words.`,
    cardHeader: (title: string) => `${short(title, 60)}, side by side:`,
    /** The picture is drawn to the frontier of WHOEVER ASKED, so a lid in it is
     *  a lid about this reader and nobody else's — see docs/CARD_IMAGES.md,
     *  beside {@link card.publishes}, which it is always drawn with. */
    cardScope: () =>
      "It's drawn to where you are, so anything past your own spot stays covered in it.",
  },

  balance: {
    /** **Tense is fixed by the reader's own date, never by the row data**, and
     *  the picture beside this takes the same value — one disagreeing with the
     *  other is the visible half of that bug. */
    header: (tense: "today" | "past" | "ahead", date: string) => {
      if (tense === "today") return `How today's shaping up — ${date}:`;
      if (tense === "past") return `How ${date} landed:`;
      return `How ${date} is shaped:`;
    },
    /** Both halves are the ENGINE's own, so a bar in the app and a line here
     *  cannot come to describe the same hours two ways. */
    line: (label: string, reading: string) =>
      `• ${short(label, 40)} — ${reading}`,
    /**
     * Nothing shaped in this cycle at all.
     *
     * **Tense-neutral, and deliberately so:** {@link header} branches on tense,
     * this line is reached for the SAME three, so a word that picks one lands
     * as "Nothing shaped for the 3rd yet" about a day that ended a week ago.
     *
     * Not `day.empty` verbatim: that one says "scheduled", about the blocks on
     * a day, and this says "shaped", about how a cycle's hours fell across the
     * quotas somebody tends.
     */
    empty: (date: string) => `Nothing shaped for ${date}. An open day.`,
    cardTitle: (date: string) => `Your hours — ${date}`,
  },

  // **The bound is a LIMIT**, in every string here and in `ai.quota` above —
  // docs/BOT.md § "How the bot sounds". `allowance` is the name of the THING
  // you have, and the card's wire kind, which may never be renamed.
  allowance: {
    /** Metered, with room. The share and the window — never the token counts,
     *  which are a unit nobody thinks in and appear nowhere else. */
    left: (percent: number, periodDays: number) =>
      `${percent}% of your Pendi AI limit left, over the last ${periodDays} days.`,
    /** Spent. The second sentence is the load-bearing half: the window is
     *  ROLLING, so nothing renews on a date and "over the next few days" is the
     *  only honest shape for when it comes back. */
    spent: () =>
      "You've reached your Pendi AI limit for now. It frees up gradually over the next few days as your recent use rolls off.",
    /** Entitled, and nothing is counting. */
    uncapped: () => "No limit on your use.",
    /** Nothing is metered on this deployment at all — NOT the same statement as
     *  {@link uncapped}, and must not be drawn as one. */
    unmetered: () => "Nothing is metered here.",
    /** No Pendi AI on this account. */
    off: () => "All of Pendi's planning, no AI.",
    upgradeButton: "See plans",
    cardTitle: () => "Pendi AI",
  },

  general: {
    /** A button label that names what it acts on: "+1 · Water", "Done ✓ · Buy
     *  milk". **Call `subjectLabel` (commands/labels.ts), not this**, when
     *  building a button — it budgets the subject against the platform's label
     *  limit. */
    withSubject: (verb: string, subject: string) => `${verb} · ${subject}`,
    /** Where a page sits in a longer answer. Adapters call `pagePosition` in
     *  replies.ts, which delegates here: core owns WHERE YOU ARE, each command
     *  owns how to REACH another page in its own syntax. */
    pagePosition: (page: number, pageCount: number) =>
      `Page ${page} of ${pageCount}`,
    /** A 401 mid-handler: the minted session lapsed between resolving it and
     *  using it. We invalidate the cache and ASK rather than retrying — a
     *  handler can be halfway through a mutation, and a blind retry is how one
     *  tap becomes two logged glasses of water. */
    signedOut: () => "We got signed out for a second — try that again?",
    /** A decoded-to-null button. */
    staleButton: () =>
      "That button is from an older Pendi — run the command again and it'll be fresh.",
    /** Anything else. */
    failed: () => "That didn't work, sorry. Worth another try in a moment.",
    /** Bad arguments. The usage line does the teaching, so this stays short. */
    usage: (line: string) => `Not quite — ${line}`,
    /** A command that doesn't resolve. */
    usageOptions: (lead: string, options: string[]) =>
      `${lead}: ${options.join(", ")}.`,
    /** The timezone fallback note, said ONCE per session. */
    noTimezone: () =>
      "I don't know your timezone yet, so I'm using UTC for \"today\" — setting your location in the app fixes it.",
  },
} as const;
