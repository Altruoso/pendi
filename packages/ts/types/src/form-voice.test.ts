import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  FORM_VOICE,
  formVoice,
  formVoiceKeys,
  installFormVoice,
  tooLong,
} from "./form-voice";
import {
  CreateCircleRequest,
  CreateProjectCadenceRequest,
  CreateProjectRequest,
  CreateProjectStepRequest,
  CreateTodoRequest,
  OnboardingProfile,
} from "./index";

/**
 * Zod's own words, which none of these fields may ever show a person: "Too big:
 * expected string to have <=500 characters", "Too small: expected number to be
 * >=1".
 *
 * Asserting a sentence is not zod's would be a weak test on its own — a mutant
 * that swaps one warm sentence for another passes it — so every case below pins
 * the exact wording too, and pins the BOUND against the schema that enforces
 * it, so a `.max()` that moves fails here rather than leaving prose that
 * quietly lies.
 */
const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

/**
 * The global map is process-wide, so no test may leave it installed for the
 * next one. The API's whole reason for not calling `installFormVoice` is that it
 * wants zod's precision in its logs; a test file that leaked the install would
 * be quietly asserting the opposite of the thing it is here to check.
 */
afterEach(() => z.config({ customError: undefined }));

type Checkable = {
  safeParse(v: unknown): {
    success: boolean;
    error?: { issues: readonly { path: PropertyKey[]; message: string }[] };
  };
};

/** The message zod raises at one path, in whatever voice is currently in force. */
function refusalAt(
  schema: Checkable,
  candidate: unknown,
  path: string,
): string | undefined {
  const parsed = schema.safeParse(candidate);
  if (parsed.success) return undefined;
  return parsed.error?.issues.find((i) => i.path.join(".") === path)?.message;
}

/**
 * The figure a rule declares, read off the refusal it raises.
 *
 * The `.maxLength` / `.maxValue` getters cover most schemas but not `ZodArray`,
 * which exposes neither — and a test reaching into `_zod.def.checks` for the one
 * awkward case would be pinning an internal rather than the rule. The issue is
 * the public place the bound appears, and it is where the map reads it too.
 */
function declaredBound(
  schema: Checkable,
  wayPast: unknown,
  path: string,
): number | undefined {
  const parsed = schema.safeParse(wayPast);
  if (parsed.success) return undefined;
  const issue = parsed.error?.issues.find((i) => i.path.join(".") === path) as
    | { maximum?: number | bigint; minimum?: number | bigint }
    | undefined;
  const raw = issue?.maximum ?? issue?.minimum;
  return raw === undefined ? undefined : Number(raw);
}

// ── Where the rules live ─────────────────────────────────────────────────────

const chars = (n: number) => "x".repeat(n);
const steps = (n: number) =>
  Array.from({ length: n }, () => ({ title: "s", done: false }));

const ARMS = CreateProjectCadenceRequest.shape.recurrence.options;
const VOLUME = ARMS[0].shape;
const WEEKDAYS = ARMS[1].shape;
const INTERVAL = ARMS[2].shape;

const cadence = (recurrence: unknown, over: Record<string, unknown> = {}) => ({
  projectId: "p1",
  title: "The weekly changelog",
  recurrence,
  ...over,
});
const volume = (over: Record<string, unknown> = {}) =>
  cadence({ kind: "volume", minutesPerPeriod: 120, periodDays: 14, ...over });
const weekdays = (over: Record<string, unknown> = {}) =>
  cadence({
    kind: "weekdays",
    days: ["MO"],
    minutesPerOccurrence: 45,
    ...over,
  });
const interval = (over: Record<string, unknown> = {}) =>
  cadence({
    kind: "interval",
    everyNDays: 3,
    minutesPerOccurrence: 45,
    ...over,
  });

const todo = (over: Record<string, unknown>) => ({
  title: "Register",
  ...over,
});

/** The smallest profile that parses, so `bio` is the only thing under test. */
const A_PROFILE = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  location: { label: "Pune" },
} as const;

const SUBTASK_CAP = declaredBound(
  CreateTodoRequest,
  todo({ subtasks: steps(500) }),
  "subtasks",
);

type Case = {
  /** What a person was doing when they met it. */
  what: string;
  /** The schema's own figure. Read off the rule, never written here. */
  limit: number | null | undefined;
  /** `1` where the rule is a ceiling, `-1` where it is a floor. */
  over: 1 | -1;
  schema: Checkable;
  path: string;
  /** A payload whose bounded field holds exactly `n`. */
  at: (n: number) => unknown;
  /** The sentence, in full, built from the schema's figure and nothing else. */
  says: (limit: number) => string;
};

const CASES: Case[] = [
  {
    what: "a long paste into “About your life right now”",
    limit: OnboardingProfile.shape.bio.unwrap().maxLength,
    over: 1,
    schema: OnboardingProfile,
    path: "bio",
    at: (n) => ({ ...A_PROFILE, bio: chars(n) }),
    says: (max) =>
      `That bit about your life is a little long — ${max} characters or fewer.`,
  },
  {
    what: "a project description that ran on",
    limit: CreateProjectRequest.shape.description.unwrap().maxLength,
    over: 1,
    schema: CreateProjectRequest,
    path: "description",
    at: (n) => ({ title: "Thesis", description: chars(n) }),
    says: (max) =>
      `That description is a little long — ${max} characters or fewer.`,
  },
  {
    what: "a note on a project step",
    limit: CreateProjectStepRequest.shape.note.unwrap().maxLength,
    over: 1,
    schema: CreateProjectStepRequest,
    path: "note",
    at: (n) => ({ title: "Draft the outline", note: chars(n) }),
    says: (max) => `That note is a little long — ${max} characters or fewer.`,
  },
  {
    what: "a cadence given a very long name",
    limit: CreateProjectCadenceRequest.shape.title.maxLength,
    over: 1,
    schema: CreateProjectCadenceRequest,
    path: "title",
    at: (n) => cadenceTitled(chars(n)),
    says: (max) => `That title is a little long — ${max} characters or fewer.`,
  },
  {
    what: "a minute or two typed into a cadence's volume",
    limit: VOLUME.minutesPerPeriod.minValue,
    over: -1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.minutesPerPeriod",
    at: (n) => volume({ minutesPerPeriod: n }),
    says: (min) =>
      `${min} minutes is the shortest stretch worth setting aside.`,
  },
  {
    what: "more minutes than a cadence can stand for",
    limit: VOLUME.minutesPerPeriod.maxValue,
    over: 1,
    // Across the longest period the schema allows, so the volume-fits-period
    // refinement is not what refuses this — the ceiling is.
    schema: CreateProjectCadenceRequest,
    path: "recurrence.minutesPerPeriod",
    at: (n) => volume({ minutesPerPeriod: n, periodDays: 365 }),
    says: () =>
      "A year of eight-hour days is as much time as one cadence carries.",
  },
  {
    what: "a period of no days at all",
    limit: VOLUME.periodDays.minValue,
    over: -1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.periodDays",
    at: (n) => volume({ periodDays: n, minutesPerPeriod: 5 }),
    says: () => "A day is the shortest a period gets.",
  },
  {
    what: "a period longer than a year",
    limit: VOLUME.periodDays.maxValue,
    over: 1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.periodDays",
    at: (n) => volume({ periodDays: n }),
    says: () => "A year is as long as a period gets.",
  },
  {
    what: "a sitting of under five minutes",
    limit: WEEKDAYS.minutesPerOccurrence.minValue,
    over: -1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.minutesPerOccurrence",
    at: (n) => weekdays({ minutesPerOccurrence: n }),
    says: (min) =>
      `${min} minutes is the shortest stretch worth setting aside.`,
  },
  {
    what: "more minutes in a day than a day has",
    limit: WEEKDAYS.minutesPerOccurrence.maxValue,
    over: 1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.minutesPerOccurrence",
    at: (n) => weekdays({ minutesPerOccurrence: n }),
    says: () => "A day only has 24 hours' worth of minutes in it.",
  },
  {
    what: "the -3 somebody typed into “Every (days)”",
    limit: INTERVAL.everyNDays.minValue,
    over: -1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.everyNDays",
    at: (n) => interval({ everyNDays: n }),
    says: () => "Every day is as often as this comes round.",
  },
  {
    what: "a gap longer than a year",
    limit: INTERVAL.everyNDays.maxValue,
    over: 1,
    schema: CreateProjectCadenceRequest,
    path: "recurrence.everyNDays",
    at: (n) => interval({ everyNDays: n }),
    says: () => "Once a year is as rare as this gets.",
  },
  {
    what: "a to-do estimated at a minute",
    limit: CreateTodoRequest.shape.estimatedMin.unwrap().minValue,
    over: -1,
    schema: CreateTodoRequest,
    path: "estimatedMin",
    at: (n) => todo({ estimatedMin: n }),
    says: (min) =>
      `${min} minutes is the shortest stretch worth setting aside.`,
  },
  {
    what: "a to-do estimated at more than a working day",
    limit: CreateTodoRequest.shape.estimatedMin.unwrap().maxValue,
    over: 1,
    schema: CreateTodoRequest,
    path: "estimatedMin",
    at: (n) => todo({ estimatedMin: n }),
    says: () =>
      "Eight hours is as long as one sitting goes — longer than that wants to be more than one to-do.",
  },
  {
    what: "an activation step written out in full",
    limit: CreateTodoRequest.shape.firstStep.unwrap().maxLength,
    over: 1,
    schema: CreateTodoRequest,
    path: "firstStep",
    at: (n) => todo({ firstStep: chars(n) }),
    says: (max) =>
      `That first step is a little long — ${max} characters or fewer.`,
  },
  {
    what: "an if-then plan written out in full",
    limit: CreateTodoRequest.shape.ifThen.unwrap().maxLength,
    over: 1,
    schema: CreateTodoRequest,
    path: "ifThen",
    at: (n) => todo({ ifThen: chars(n) }),
    says: (max) =>
      `That if-then plan is a little long — ${max} characters or fewer.`,
  },
  {
    what: "one checklist row that is really a paragraph",
    limit:
      CreateTodoRequest.shape.subtasks.unwrap().element.shape.title.maxLength,
    over: 1,
    schema: CreateTodoRequest,
    path: "subtasks.0.title",
    at: (n) => todo({ subtasks: [{ title: chars(n), done: false }] }),
    says: (max) => `That step is a little long — ${max} characters or fewer.`,
  },
  {
    what: "a to-do broken into more steps than it holds",
    limit: SUBTASK_CAP,
    over: 1,
    schema: CreateTodoRequest,
    path: "subtasks",
    at: (n) => todo({ subtasks: steps(n) }),
    says: (max) =>
      `${max} steps is as many as one to-do holds — the rest want a to-do of their own.`,
  },
  {
    what: "“Create circle” pressed with the name still empty",
    limit: CreateCircleRequest.shape.name.minLength,
    over: -1,
    schema: CreateCircleRequest,
    path: "name",
    at: (n) => ({ name: chars(n) }),
    says: () => "Give it a name.",
  },
  {
    what: "a circle named at length",
    limit: CreateCircleRequest.shape.name.maxLength,
    over: 1,
    schema: CreateCircleRequest,
    path: "name",
    at: (n) => ({ name: chars(n) }),
    says: (max) => `That name is a little long — ${max} characters or fewer.`,
  },
];

/** A cadence whose only unusual field is its title. */
function cadenceTitled(title: string) {
  return cadence(
    { kind: "volume", minutesPerPeriod: 120, periodDays: 14 },
    { title },
  );
}

describe("every bound a Pendi form can reach", () => {
  it("reads the cadence arms in the order this file assumes", () => {
    // The three arms are addressed by index above, because a `.find()` over a
    // discriminated union's options does not narrow. If the union is reordered,
    // every cadence case would silently start testing a different rule.
    expect([
      VOLUME.kind.value,
      WEEKDAYS.kind.value,
      INTERVAL.kind.value,
    ]).toEqual(["volume", "weekdays", "interval"]);
  });

  for (const c of CASES) {
    describe(c.what, () => {
      it("still has a rule behind it", () => {
        // A `.max()` quietly relaxed while tidying a type would leave the
        // sentence below asserting something nothing enforces any more.
        expect(c.limit).toEqual(expect.any(Number));
      });

      it("takes the value exactly at the bound", () => {
        installFormVoice();
        const limit = c.limit as number;
        expect(refusalAt(c.schema, c.at(limit), c.path)).toBeUndefined();
      });

      it("says it in Pendi's words, not the parser's", () => {
        installFormVoice();
        const limit = c.limit as number;
        const said = refusalAt(c.schema, c.at(limit + c.over), c.path);
        expect(said).toBe(c.says(limit));
        expect(said).not.toMatch(STOCK_ZOD);
      });

      it("keeps the parser's words until a client asks for the voice", () => {
        // The other half of the same claim: these sentences are not something
        // the schema grew, they are something a client installs. The API parses
        // the same shapes and keeps the operator and the bound.
        const limit = c.limit as number;
        expect(refusalAt(c.schema, c.at(limit + c.over), c.path)).toMatch(
          STOCK_ZOD,
        );
      });
    });
  }
});

describe("the world the number-free sentences describe", () => {
  /**
   * Six sentences state their bound as a fact about the world instead of a
   * figure — "A day only has 24 hours' worth of minutes in it" — which is only
   * true while the schema agrees. Nothing else can notice if it stops: the
   * message keeps rendering, in perfectly warm English, about a rule that has
   * moved. So the arithmetic is asserted rather than assumed.
   */
  it("a day is still 24 hours' worth of minutes", () => {
    expect(WEEKDAYS.minutesPerOccurrence.maxValue).toBe(24 * 60);
    expect(INTERVAL.minutesPerOccurrence.maxValue).toBe(24 * 60);
  });

  it("a sitting is still capped at eight hours", () => {
    expect(CreateTodoRequest.shape.estimatedMin.unwrap().maxValue).toBe(8 * 60);
  });

  it("a cadence's volume is still a year of eight-hour days", () => {
    expect(VOLUME.minutesPerPeriod.maxValue).toBe(365 * 8 * 60);
  });

  it("a period still runs from one day to a year", () => {
    expect(VOLUME.periodDays.minValue).toBe(1);
    expect(VOLUME.periodDays.maxValue).toBe(365);
  });

  it("an interval still runs from every day to once a year", () => {
    expect(INTERVAL.everyNDays.minValue).toBe(1);
    expect(INTERVAL.everyNDays.maxValue).toBe(365);
  });
});

describe("the map itself", () => {
  it("has a sentence for every key and none of them is the parser's", () => {
    const keys = Object.keys(FORM_VOICE);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const said = FORM_VOICE[key]?.(42) ?? "";
      expect(said, key).not.toMatch(STOCK_ZOD);
      expect(said, key).not.toMatch(/NaN|undefined/);
      // A sentence, addressed to a person: it ends like one.
      expect(said, key).toMatch(/[.!?]$/);
    }
  });

  it("is keyed on codes zod actually raises", () => {
    // The keys carry zod's own vocabulary. A version that renamed `too_big`
    // would drop every sentence silently, and this is what would notice —
    // together with the per-case checks above, which run the real parser.
    for (const key of Object.keys(FORM_VOICE)) {
      expect(key, key).toMatch(/:(too_big|too_small)$/);
    }
  });

  it("reads the figure off the rule rather than carrying one", () => {
    // Whichever sentences name a number take it from the issue, so a bound that
    // moves takes its wording with it. The rest state a fact and ignore it —
    // pinned by "the world the number-free sentences describe" above.
    const named = Object.entries(FORM_VOICE).filter(
      ([, say]) => say(11) !== say(22),
    );
    expect(named.length).toBeGreaterThan(0);
    for (const [key, say] of named) {
      expect(say(11), key).toContain("11");
      expect(say(22), key).toContain("22");
    }
  });

  it("keeps the shared length sentence, so an eighth form cannot invent a ninth", () => {
    expect(FORM_VOICE["note:too_big"]?.(500)).toBe(tooLong("note", 500));
  });
});

describe("formVoiceKeys", () => {
  it("reads a flat field as itself", () => {
    expect(formVoiceKeys(["bio"])).toEqual(["bio"]);
  });

  it("offers the nested rule first and the bare field second", () => {
    // `recurrence.minutesPerPeriod` is the same rule as a flat
    // `minutesPerPeriod`, so the bare key is what an entry is written on — but a
    // field that needs different words inside one parent can still say so.
    expect(formVoiceKeys(["recurrence", "minutesPerPeriod"])).toEqual([
      "recurrence.minutesPerPeriod",
      "minutesPerPeriod",
    ]);
  });

  it("drops the row number, because a rule is not per row", () => {
    expect(formVoiceKeys(["subtasks", 0, "title"])).toEqual([
      "subtasks.title",
      "title",
    ]);
    expect(formVoiceKeys(["subtasks", 7, "title"])).toEqual(
      formVoiceKeys(["subtasks", 0, "title"]),
    );
  });

  it("has nothing to say about a whole-object refusal", () => {
    expect(formVoiceKeys([])).toEqual([]);
  });
});

describe("formVoice", () => {
  it("prefers the sentence written for the field inside its parent", () => {
    // A to-do's own title and one of its checklist rows are both `title`, and
    // they are not the same thing to a reader.
    expect(
      formVoice({
        code: "too_big",
        path: ["subtasks", 2, "title"],
        maximum: 200,
      }),
    ).toBe(tooLong("step", 200));
    expect(formVoice({ code: "too_big", path: ["title"], maximum: 200 })).toBe(
      tooLong("title", 200),
    );
  });

  it("says nothing about a rule nobody has worded", () => {
    expect(
      formVoice({ code: "too_big", path: ["nickname"], maximum: 3 }),
    ).toBeUndefined();
  });

  it("says nothing about a refusal that carries no bound", () => {
    // An empty field and a wrong one are one code in zod, and telling them apart
    // needs the candidate — which is `form-copy.ts`'s job, not this map's.
    // Without this guard a sentence keyed onto a boundless code would print
    // "NaN characters or fewer".
    expect(formVoice({ code: "invalid_type", path: ["bio"] })).toBeUndefined();
    expect(formVoice({ code: "too_big", path: ["bio"] })).toBeUndefined();
  });

  it("reads a bigint bound as a number", () => {
    expect(formVoice({ code: "too_big", path: ["note"], maximum: 500n })).toBe(
      tooLong("note", 500),
    );
  });
});

describe("installFormVoice", () => {
  const Note = z.object({ note: z.string().max(3) });

  it("changes nothing until it is called, and everything after", () => {
    expect(refusalAt(Note, { note: "abcd" }, "note")).toMatch(STOCK_ZOD);
    installFormVoice();
    expect(refusalAt(Note, { note: "abcd" }, "note")).toBe(tooLong("note", 3));
  });

  it("never overwrites a sentence somebody wrote", () => {
    // The property that makes an app-wide install safe: a global error map is
    // the LOWEST-priority source of a message in zod, so it can only ever
    // replace the parser's own words. The circle emoji box depends on this — its
    // ceiling counts UTF-16 units against a box showing one glyph, so its
    // sentence deliberately carries no number, and the shared one would put the
    // count back.
    const Emoji = z.object({
      emoji: z
        .string()
        .max(8, "Too much for this little box — try a simpler emoji."),
    });
    installFormVoice();
    const said = refusalAt(Emoji, { emoji: chars(9) }, "emoji");
    expect(said).toBe("Too much for this little box — try a simpler emoji.");
    expect(said).not.toMatch(/\d/);
  });

  it("yields to a per-parse map, and catches what that map lets through", () => {
    // How `todoFormError` and its siblings in @pendi/widgets keep working: they
    // word the two refusals only they can place, return undefined for the rest,
    // and the rest land here.
    const Todo = z.object({
      title: z.string().min(1),
      note: z.string().max(3),
    });
    installFormVoice();
    const parsed = Todo.safeParse(
      { title: "", note: "abcd" },
      {
        error: (issue) =>
          issue.path?.[0] === "title" ? "Say what needs doing." : undefined,
      },
    );
    expect(parsed.success).toBe(false);
    expect(
      parsed.success
        ? []
        : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    ).toEqual(["title: Say what needs doing.", `note: ${tooLong("note", 3)}`]);
  });

  it("is safe to call twice — the native shell re-inits its runtime", () => {
    installFormVoice();
    installFormVoice();
    expect(refusalAt(Note, { note: "abcd" }, "note")).toBe(tooLong("note", 3));
  });
});
