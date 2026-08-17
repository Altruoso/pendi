// The bot's copy of the `watching` card's shape, and whether it still agrees
// with the two definitions it was copied from.
//
// ## The gap this closes
//
// `@pendi/bot-core` MIRRORS the watching spec rather than importing it, and
// that is the right call rather than a shortcut: `@pendi/card-images` is a Node
// renderer carrying satori, a wasm rasteriser and five typefaces, none of which
// an npm-embedded chat bot has any use for. What the mirror costs is that both
// ends of the wire are `unknown` — `mintCard(ctx, kind, spec: unknown, …)` on
// the way out and `@Body() body: unknown` on the way in — so `satisfies
// WatchingCardSpec` in the bot satisfies BOT-CORE's own interface, and the two
// halves compile independently whether or not they agree with each other.
//
// When they disagree, the failure is silent end to end.
// {@link WatchingCardMintFields} rejects, the mint route answers 403,
// `mintCard` swallows every non-401 into `{ drawn: false }` BY DESIGN — that
// swallow is what lets these commands work against a deployment with no
// renderer at all — and `/compare card` degrades to words permanently with
// nothing logged. It has happened twice: once when `watching` gained the
// identity fields its mint policy checks, once when a `memberIds` list became a
// per-row `id`. Both times a human writing a throwaway proof during a merge
// caught it. No check did.
//
// ## Why the guard is HERE
//
// Three things have to be in one room for the question to be answerable at all,
// and this file is the only room all three are already in:
//
//  - {@link WatchingCardMintFields}, the schema that does the rejecting. It is
//    IMPORTED — not re-read out of this directory's source, not retyped. A
//    retyped schema passes by agreeing with whoever retyped it.
//  - `@pendi/card-images`, the renderer whose `WatchingCardSpec` is the thing
//    being mirrored. Already a dependency of this app.
//  - `packages/ts/bot-core/src/cards.ts`, read as TEXT and parsed with the
//    TypeScript AST. Reading is the only option available: the API must not
//    take a dependency on the bot SDK, which is one of its own clients, and even
//    a type-only import would pull bot-core's module graph into this package's
//    type program.
//
// It could not live in bot-core. A permanent proof there would couple a
// standalone-publishable package's tests to an app's source, and would fail in
// any checkout that predates an API change rather than in the one that made it.
// It could not live in `@pendi/card-images` either: that package owns the card,
// not the schema, so it would have to go source-reading for the very thing that
// does the rejecting. A repo-level script could read all three and belongs to
// none of them, which is how a check gets deleted in a tidy-up. The schema is
// the half that CHANGES when the contract tightens, so the guard sits beside the
// schema and goes red in the same package as the edit that broke it.
//
// ## What it catches
//
//  - A field `@pendi/card-images` requires that the mirror does not declare, or
//    declares optional, or declares at a different type.
//  - `WatchingCardPoint` drifting between the two files in any way at all — it
//    is compared as one printed type with comments stripped, so the covered
//    branch cannot quietly gain a position.
//  - A field {@link WatchingCardMintFields} requires that the spec the bot
//    builds does not carry. The spec below is assembled from the mirror's OWN
//    field list, so the parse runs against the shape bot-core declares rather
//    than against a shape somebody typed here.
//  - This file's own values going stale, in BOTH directions: a field added to
//    the mirror that there is no value for, and a value for a field the mirror
//    no longer declares, each fail loudly instead of being skipped. That is what
//    keeps the fixture from becoming the thing that needs checking.
//
// ## What it does not
//
//  - **Content, as opposed to shape.** `id: string` in the mirror admits `''`,
//    which `z.string().min(1)` refuses. Nothing here reads the bot's producer,
//    so a row built with an empty id is not this file's to see.
//  - **What `compare.command.ts` actually puts in each field.** It builds its
//    object literal `satisfies WatchingCardSpec`, so bot-core's own `tsc` holds
//    it to the mirror; this file holds the MIRROR to the two definitions. The
//    chain is exactly as strong as that `satisfies`, and no stronger.
//  - **Any type name the comparison does not itself walk.** {@link
//    SHARED_INTERFACES} and {@link SHARED_ALIASES} are the whole of what gets
//    compared, and every other name is matched as TEXT: a member typed by a name
//    in neither list compares equal on the NAME while the two names resolve to
//    different things. The mechanism is the text match, not where the name came
//    from — `IsoDay` declared locally in BOTH files, as `string` in one and as a
//    template literal in the other, passes here exactly as an imported one
//    would. Both spec types are self-contained today (`string`, `boolean`,
//    `number`, and `WatchingCardPoint`, which is in the alias list), so nothing
//    is hiding behind this now; a member given a new named type needs that name
//    added to one of the two lists. That is the price of comparing source text
//    rather than types, and it is the only shape-level gap left — an `extends`
//    clause and a second merged declaration of the same interface would each
//    hide members too, so {@link declarationsIn} refuses to read either quietly.
//  - **An extra field — on purpose.** Zod objects ignore unknown keys and the
//    renderer reads only the fields it knows, so a leftover the mirror still
//    sends is not a break. The failure is one-directional and so is this file;
//    the last test says so out loud rather than leaving it to be inferred.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cardTheme, watchingCard } from '@pendi/card-images';
import { DEFAULT_APPEARANCE } from '@pendi/types';
import ts from 'typescript';
import { WatchingCardMintFields } from './card-mint-policy';

// ── Finding the two source files ────────────────────────────────────────────

/**
 * The monorepo root, found by walking up for `pnpm-workspace.yaml`.
 *
 * A walk rather than a count of `..` segments, so this survives the API moving
 * inside the tree — and it throws naming the directory it started from, because
 * a guard that cannot find its subject must say so rather than quietly assert
 * nothing.
 */
function workspaceRoot(): string {
  let dir = __dirname;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) {
      throw new Error(
        `cards.mirror.spec.ts: walked up from ${__dirname} without finding pnpm-workspace.yaml, so it cannot locate the sources it compares. Fix the walk; do not delete the check.`,
      );
    }
    dir = up;
  }
}

const ROOT = workspaceRoot();

/** The mirror. A sibling package's file, read and never written. */
const MIRROR_PATH = join(ROOT, 'packages/ts/bot-core/src/cards.ts');
/** The definition it mirrors. */
const CARD_PATH = join(ROOT, 'packages/ts/card-images/src/cards/watching.ts');

/**
 * Parse one file, or fail in a way that names it.
 *
 * **This is the loud-when-it-moves half.** A guard that reads source by path
 * has one failure mode worse than being wrong, which is finding nothing and
 * passing: if `cards.ts` is renamed or `watching.ts` moves under `cards/`, an
 * extractor that shrugged would report a mirror with no fields and agree with
 * everything. So a missing file throws here, before any test runs, with the path
 * it looked for and what to do about it.
 */
function parse(path: string, what: string): ts.SourceFile {
  if (!existsSync(path)) {
    throw new Error(
      `cards.mirror.spec.ts: expected ${what} at ${path} and found nothing. If the file moved, point this guard at it — the two shapes still have to agree, and a check that cannot read one of them proves nothing.`,
    );
  }
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
}

// ── Reading a declared shape out of source ──────────────────────────────────

/** One property of a declared interface, as written. */
interface Member {
  optional: boolean;
  /** The type, PRINTED from the AST with comments removed — so two files that
   *  document the same field differently still compare equal, and two that type
   *  it differently do not. */
  type: string;
}

interface Declarations {
  interfaces: Map<string, Map<string, Member>>;
  /** `type X = …`, printed the same way. */
  aliases: Map<string, string>;
  /**
   * Everything this extractor declined to read, and therefore everything the
   * comparison below is NOT covering. Asserted empty before anything else runs.
   *
   * Three ways a member can go missing from a map built out of
   * `node.members`, and all three are surfaced rather than handled — a
   * comparison that quietly covers less than it appears to is the exact failure
   * this whole file exists to prevent:
   *
   *  - a member that is not a plain property (a method, an index signature);
   *  - a member inherited through an `extends` clause, which lives on the base
   *    and never appears here at all;
   *  - a member of a second declaration of the same interface, which TypeScript
   *    MERGES and this map would overwrite.
   *
   * Handling them would mean resolving types across files, which is the job of
   * a type checker and not of this file. Refusing them keeps the guard honest:
   * a `watching.ts` that grows a base interface fails here, loudly, until
   * somebody teaches the comparison to follow it.
   */
  unread: string[];
}

const PRINTER = ts.createPrinter({ removeComments: true });

function declarationsIn(source: ts.SourceFile): Declarations {
  const interfaces = new Map<string, Map<string, Member>>();
  const aliases = new Map<string, string>();
  const unread: string[] = [];
  const print = (node: ts.Node): string =>
    PRINTER.printNode(ts.EmitHint.Unspecified, node, source);

  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node)) {
      // Both of these produce an interface whose real shape is WIDER than
      // `node.members`, and both would otherwise pass every test in this file
      // while hiding the fields they added. See {@link Declarations.unread}.
      if (node.heritageClauses?.length) {
        unread.push(
          `${node.name.text}: extends a base, whose members this guard does not read`,
        );
      }
      if (interfaces.has(node.name.text)) {
        unread.push(
          `${node.name.text}: declared more than once, and this guard reads only one block`,
        );
      }
      const members = new Map<string, Member>();
      for (const member of node.members) {
        if (!ts.isPropertySignature(member) || !member.type) {
          unread.push(`${node.name.text}.${member.name?.getText(source)}`);
          continue;
        }
        members.set(member.name.getText(source), {
          optional: member.questionToken !== undefined,
          type: print(member.type),
        });
      }
      interfaces.set(node.name.text, members);
    } else if (ts.isTypeAliasDeclaration(node)) {
      aliases.set(node.name.text, print(node.type));
    }
  });

  return { interfaces, aliases, unread };
}

const MIRROR = declarationsIn(parse(MIRROR_PATH, "bot-core's mirrored spec"));
const CARD = declarationsIn(parse(CARD_PATH, "the watching card's definition"));

/**
 * The names both files must declare.
 *
 * Listed rather than derived from either side, so DELETING a type from one file
 * is a failure here instead of a comparison that quietly has nothing left to do.
 */
const SHARED_INTERFACES = ['WatchingCardSpec', 'WatchingCardPerson'] as const;
const SHARED_ALIASES = ['WatchingCardPoint'] as const;

/** The array of rows, by the name both files give it. A rename shows up as a
 *  missing member in the comparison below and as a failed parse further down. */
const PEOPLE = 'people';

// ── The spec the bot builds, as this file can model it ──────────────────────

const VIEWER = 'user:robin';

/**
 * One value per field the bot sends, keyed by the field's own name.
 *
 * **The keys are audited against the mirror, which is what stops this being a
 * fixture that rots.** Two rules run before it is used: every field the mirror
 * REQUIRES must have a value here, and every value here must name a field the
 * mirror still declares. So a field added to the card is a loud failure asking
 * for a value, and a field removed from it is a loud failure pointing at the
 * leftover — neither is a silent skip.
 *
 * Optional fields are covered when the bot actually sends them. `unit` is here
 * because `/compare card` passes the part word; `note` is absent because the
 * command deliberately sends none.
 */
const SPEC_VALUES: Readonly<Record<string, unknown>> = {
  comparisonId: 'media_comparison:deep-space',
  viewerId: VIEWER,
  title: 'Deep Space',
  unit: 'episodes',
  [PEOPLE]: rows(),
};

/**
 * Three rows, deliberately NOT in join order.
 *
 * The card sorts by `joinedAt` itself — that is how it refuses to rank — so an
 * array already in join order would draw correctly even with `joinedAt` missing
 * entirely, and the picture assertion below would pass on a spec that had lost
 * the field. Join order is Alex, Sam, Robin; the array is Robin, Alex, Sam.
 *
 * The viewer is at 14 with Alex behind at 6 and Sam covered, so the drawing has
 * one of each branch the gate can produce and none of them coincide.
 */
function rows(): Array<Record<string, unknown>> {
  return [
    {
      id: VIEWER,
      name: 'Robin',
      joinedAt: '2026-03-03T09:00:00.000Z',
      point: { kind: 'open', furthest: 14 },
      you: true,
    },
    {
      id: 'user:alex',
      name: 'Alex',
      joinedAt: '2026-01-01T09:00:00.000Z',
      point: { kind: 'open', furthest: 6 },
    },
    {
      id: 'user:sam',
      name: 'Sam',
      joinedAt: '2026-02-02T09:00:00.000Z',
      point: { kind: 'covered', lastWatched: 'Aug 3, 2026' },
    },
  ];
}

/** The ids the rows above are attributed to, in array order — what the mint
 *  route must come back having seen. */
const ROW_IDS = rows().map((row) => row.id);

/** One spec, freshly built. The rows are rebuilt rather than shared, so a test
 *  that adds a field to a row cannot reach the next test — and `SPEC_VALUES`'s
 *  own copy of them is there to be audited against the mirror, not to be sent. */
function botSpec(): Record<string, unknown> {
  return { ...SPEC_VALUES, [PEOPLE]: rows() };
}

/** The element interface `people` is an array of, taken from the mirror's own
 *  declaration rather than assumed, so a rename lands as a problem rather than
 *  as a row check against the wrong type. */
function rowInterfaceName(): string | null {
  const declared = MIRROR.interfaces.get('WatchingCardSpec')?.get(PEOPLE)?.type;
  if (!declared?.endsWith('[]')) return null;
  return declared.slice(0, -2);
}

describe('the watching card, and bot-core’s mirror of its spec', () => {
  it('reads both files, rather than finding nothing and agreeing', () => {
    // The extractor's own floor. Everything below compares sets of members, and
    // an empty set compares clean against anything — so the sets are proved
    // non-empty before they are trusted, and any member the extractor could not
    // read as a plain property is surfaced instead of dropped.
    expect(MIRROR.unread).toEqual([]);
    expect(CARD.unread).toEqual([]);
    for (const name of SHARED_INTERFACES) {
      expect(MIRROR.interfaces.get(name)?.size ?? 0).toBeGreaterThan(0);
      expect(CARD.interfaces.get(name)?.size ?? 0).toBeGreaterThan(0);
    }
    for (const name of SHARED_ALIASES) {
      expect(MIRROR.aliases.get(name)).toBeTruthy();
      expect(CARD.aliases.get(name)).toBeTruthy();
    }
  });

  it('mirrors every field the card definition requires, at the same type', () => {
    const problems: string[] = [];

    for (const name of SHARED_INTERFACES) {
      const card = CARD.interfaces.get(name);
      const mirror = MIRROR.interfaces.get(name);
      if (!card || !mirror) {
        const where = card
          ? 'the card only'
          : mirror
            ? "bot-core's mirror only"
            : 'neither file';
        problems.push(
          `${name}: declared in ${where} — the two files no longer describe the same shape`,
        );
        continue;
      }
      for (const [field, want] of card) {
        const got = mirror.get(field);
        if (!got) {
          // The failure that has bitten twice, in the direction it bites: the
          // card grows a field, the mirror does not, every mint 403s in silence.
          problems.push(
            `${name}.${field}: the card declares it, bot-core's mirror does not`,
          );
          continue;
        }
        // One-directional on purpose. A field the mirror requires and the card
        // has made optional is harmless — the bot simply always sends it — but a
        // field the CARD requires and the mirror has made optional is a value
        // the producer may omit.
        if (!want.optional && got.optional) {
          problems.push(
            `${name}.${field}: required by the card, optional in bot-core's mirror`,
          );
        }
        if (want.type !== got.type) {
          problems.push(
            `${name}.${field}: the card types it \`${want.type}\`, the mirror \`${got.type}\``,
          );
        }
      }
      // A field the mirror declares and the card does not is NOT reported. Zod
      // ignores unknown keys and the renderer reads the fields it knows, so a
      // leftover costs a few bytes on the wire and breaks nothing — see the last
      // test, which proves that rather than asserting it here.
    }

    for (const name of SHARED_ALIASES) {
      // Compared whole, because the branches are where the spoiler defence
      // lives: `covered` carries no position, and a mirror whose covered branch
      // gained a `furthest` would let the bot send one. Printed from the AST
      // with comments removed, so the two files' very different docblocks do not
      // enter into it.
      if (CARD.aliases.get(name) !== MIRROR.aliases.get(name)) {
        problems.push(
          `${name}: the card declares \`${CARD.aliases.get(name)}\`, the mirror \`${MIRROR.aliases.get(name)}\``,
        );
      }
    }

    expect(problems).toEqual([]);
  });

  it('builds its spec out of the mirror’s own field list', () => {
    const problems: string[] = [];
    const spec = MIRROR.interfaces.get('WatchingCardSpec');
    const rowType = rowInterfaceName();
    const row = rowType ? MIRROR.interfaces.get(rowType) : undefined;

    if (!spec) {
      problems.push("WatchingCardSpec: not declared in bot-core's mirror");
    } else {
      for (const [field, member] of spec) {
        if (!member.optional && !(field in SPEC_VALUES)) {
          problems.push(
            `WatchingCardSpec.${field}: the mirror requires it and this guard has no value for it — teach it one, or the shapes have genuinely diverged`,
          );
        }
      }
      for (const field of Object.keys(SPEC_VALUES)) {
        if (!spec.has(field)) {
          problems.push(
            `WatchingCardSpec.${field}: this guard still sends it and the mirror no longer declares it`,
          );
        }
      }
    }

    if (!row) {
      problems.push(
        `${PEOPLE}: the mirror does not declare it as an array of a type declared beside it, so the rows below are checked against nothing`,
      );
    } else {
      for (const [index, values] of rows().entries()) {
        for (const [field, member] of row) {
          if (!member.optional && !(field in values)) {
            problems.push(
              `${rowType}.${field}: required by the mirror, missing from row ${index}`,
            );
          }
        }
        for (const field of Object.keys(values)) {
          if (!row.has(field)) {
            problems.push(
              `${rowType}.${field}: row ${index} still sends it and the mirror no longer declares it`,
            );
          }
        }
      }
    }

    expect(problems).toEqual([]);
  });

  it('clears the mint route’s parse, with every row still in it', () => {
    const spec = botSpec();

    // Guarded BEFORE the parse, and this is not ceremony. An earlier throwaway
    // version of this proof passed vacuously: a wrong fixture shape produced
    // `people: []`, an empty array satisfies `z.array(...)`, and `safeParse`
    // came back successful on a spec naming nobody at all.
    expect(Array.isArray(spec[PEOPLE])).toBe(true);
    expect((spec[PEOPLE] as unknown[]).length).toBe(ROW_IDS.length);
    expect(ROW_IDS.length).toBeGreaterThan(1);

    const parsed = WatchingCardMintFields.safeParse(spec);
    // Asserted as the issue list rather than as `success`, so a failure prints
    // WHICH field the schema wanted and the bot did not send — the whole
    // diagnosis, instead of "expected false to be true".
    expect(
      parsed.success
        ? []
        : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    ).toEqual([]);

    // The contents, not the parse. `WatchingCardMintPolicy` filters consent over
    // exactly these ids, so a parse that came back holding fewer rows than the
    // picture draws would be a picture drawing rows nobody checked.
    expect(parsed.success && parsed.data.people.map((p) => p.id)).toEqual(
      ROW_IDS,
    );
  });

  it('draws the picture it asked for, from the same spec', () => {
    // The renderer takes `unknown` at this seam for the same reason the route
    // does — a stored spec is JSON — so this cast is the seam and not a way
    // around the check. Everything asserted below is read back out of the words
    // the card produces.
    const spec = botSpec() as never;
    const alt = watchingCard.alt(spec);

    // `alt` is the surface that reads every field of the spec the bot sends —
    // title, unit, each row's name, `you`, and each point — so a field the
    // mirror dropped lands in this string rather than needing a pixel read.
    expect(alt).toContain('Deep Space');
    expect(alt).toContain('in episodes');
    expect(alt).toContain('Alex on 6');
    expect(alt).toContain('Sam past your spot');
    expect(alt).toContain('last watched Aug 3, 2026');
    expect(alt).toContain('you on 14');
    // A missing string field reaches the sentence as the word itself, and a lost
    // `you` collapses the viewer's own boundary — at which point every row is
    // covered and the card says so in its closing clause. Both are shape drift
    // arriving as a sentence rather than as an error.
    expect(alt).not.toContain('undefined');
    expect(alt).not.toContain('Nothing marked on your side');

    // Join order — Alex, Sam, Robin — against an array ordered Robin, Alex, Sam.
    // Without `joinedAt` the sort is a no-op and the sentence comes back in
    // array order, which is the only assertion here that would notice.
    expect(alt.indexOf('Alex')).toBeLessThan(alt.indexOf('Sam'));
    expect(alt.indexOf('Sam')).toBeLessThan(alt.indexOf('you on 14'));

    // And the tree builds. `alt` reads the fields; this proves the layout half
    // does not throw on the same spec, which is how a missing `point` would show
    // up if the sentence somehow survived it.
    expect(() =>
      watchingCard.draw(spec, cardTheme(DEFAULT_APPEARANCE)),
    ).not.toThrow();
  });

  it('is not troubled by a field the card no longer reads', () => {
    // The failure is ONE-DIRECTIONAL, and this is the direction that is not a
    // failure. Zod objects ignore unknown keys and the renderer reads the fields
    // it knows, so a mirror still sending something the card has dropped costs
    // bytes and nothing else. Stated as a test because "we only check one
    // direction" is exactly the kind of claim that gets tightened by somebody
    // being helpful, and tightening it would turn every future field removal
    // into a broken bot for anyone on an older SDK.
    const spec = {
      ...botSpec(),
      memberIds: [VIEWER],
      [PEOPLE]: rows().map((row) => ({ ...row, total: 26 })),
    };

    const parsed = WatchingCardMintFields.safeParse(spec);
    expect(parsed.success && parsed.data.people.map((p) => p.id)).toEqual(
      ROW_IDS,
    );
    expect(watchingCard.alt(spec as never)).toEqual(
      watchingCard.alt(botSpec() as never),
    );
  });
});
