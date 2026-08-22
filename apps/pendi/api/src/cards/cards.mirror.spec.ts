// Whether `@pendi/bot-core`'s mirror of the `watching` card spec still agrees
// with the two definitions it was copied from.
//
// The bot mirrors rather than imports because `@pendi/card-images` carries
// satori, a wasm rasteriser and five typefaces. Both ends of the wire are
// therefore `unknown`, so the two halves compile independently whether or not
// they agree — and when they disagree the failure is silent end to end:
// {@link WatchingCardMintFields} rejects, the mint route answers 403, `mintCard`
// swallows every non-401 into `{ drawn: false }` BY DESIGN (that swallow is what
// lets these commands work against a deployment with no renderer), and
// `/compare card` degrades to words permanently with nothing logged.
//
// bot-core's half is read as TEXT and parsed with the TypeScript AST because the
// API must not depend on the bot SDK, and even a type-only import would pull its
// module graph into this package's type program.
//
// What it deliberately does NOT cover:
//
//  - **Content, as opposed to shape.** `id: string` in the mirror admits `''`,
//    which `z.string().min(1)` refuses.
//  - **What `compare.command.ts` puts in each field.** Its object literal
//    `satisfies WatchingCardSpec`, so bot-core's own `tsc` holds it to the
//    mirror and this file holds the MIRROR to the two definitions. The chain is
//    exactly as strong as that `satisfies`.
//  - **Any type name the comparison does not itself walk.** {@link
//    SHARED_INTERFACES} and {@link SHARED_ALIASES} are the whole of what gets
//    compared; every other name is matched as TEXT, so a member typed by a name
//    in neither list compares equal on the NAME while the two names resolve to
//    different things. Both spec types are self-contained today, so nothing is
//    hiding behind this now; a member given a new named type needs that name
//    added to one of the two lists. An `extends` clause and a merged second
//    declaration would hide members too, so {@link declarationsIn} refuses to
//    read either quietly.
//  - **An extra field — on purpose.** Zod ignores unknown keys and the renderer
//    reads only the fields it knows, so a leftover the mirror still sends is not
//    a break. The last test says so out loud rather than leaving it inferred.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cardTheme, watchingCard } from '@pendi/card-images';
import { DEFAULT_APPEARANCE } from '@pendi/types';
import ts from 'typescript';
import { WatchingCardMintFields } from './card-mint-policy';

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

const MIRROR_PATH = join(ROOT, 'packages/ts/bot-core/src/cards.ts');
const CARD_PATH = join(ROOT, 'packages/ts/card-images/src/cards/watching.ts');

/** Throws rather than shrugging: a source-reading guard whose subject has moved
 *  would report a mirror with no fields and agree with everything. */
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

interface Member {
  optional: boolean;
  /** PRINTED from the AST with comments removed, so two files that document a
   *  field differently still compare equal and two that type it differently do
   *  not. */
  type: string;
}

interface Declarations {
  interfaces: Map<string, Map<string, Member>>;
  aliases: Map<string, string>;
  /**
   * Everything this extractor declined to read, and therefore everything the
   * comparison below is NOT covering. Asserted empty before anything else runs:
   * following an `extends` clause or a merged second declaration would mean
   * resolving types across files, which is a type checker's job, so they are
   * refused loudly instead of being covered quietly.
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

/** Listed rather than derived from either side, so DELETING a type from one
 *  file fails here instead of leaving a comparison with nothing left to do. */
const SHARED_INTERFACES = ['WatchingCardSpec', 'WatchingCardPerson'] as const;
const SHARED_ALIASES = ['WatchingCardPoint'] as const;

const PEOPLE = 'people';

const VIEWER = 'user:robin';

/**
 * One value per field the bot sends. Optional fields appear only where the bot
 * really sends them: `unit` because `/compare card` passes the part word, `note`
 * not at all because the command deliberately sends none.
 */
const SPEC_VALUES: Readonly<Record<string, unknown>> = {
  comparisonId: 'media_comparison:deep-space',
  viewerId: VIEWER,
  title: 'Deep Space',
  unit: 'episodes',
  [PEOPLE]: rows(),
};

/**
 * Join order is Alex, Sam, Robin; the array is deliberately Robin, Alex, Sam.
 * The card sorts by `joinedAt` itself, so an array already in join order would
 * draw correctly with the field missing entirely and the picture assertion below
 * would pass on a spec that had lost it. The viewer at 14, Alex behind at 6 and
 * Sam covered give the drawing one of each branch the gate can produce.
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

const ROW_IDS = rows().map((row) => row.id);

/** Rows are rebuilt rather than shared, so a test that adds a field to one
 *  cannot reach the next test. */
function botSpec(): Record<string, unknown> {
  return { ...SPEC_VALUES, [PEOPLE]: rows() };
}

/** The element interface `people` is an array of, read from the mirror rather
 *  than assumed, so a rename lands as a problem rather than as a row check
 *  against the wrong type. */
function rowInterfaceName(): string | null {
  const declared = MIRROR.interfaces.get('WatchingCardSpec')?.get(PEOPLE)?.type;
  if (!declared?.endsWith('[]')) return null;
  return declared.slice(0, -2);
}

describe('the watching card, and bot-core’s mirror of its spec', () => {
  it('reads both files, rather than finding nothing and agreeing', () => {
    // Everything below compares sets of members, and an empty set compares clean
    // against anything.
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
          problems.push(
            `${name}.${field}: the card declares it, bot-core's mirror does not`,
          );
          continue;
        }
        // One-directional: a field the mirror requires and the card has made
        // optional is harmless (the bot simply always sends it), the reverse is
        // a required value the producer may omit.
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
      // A field the mirror declares and the card does not is deliberately not
      // reported — the last test proves why.
    }

    for (const name of SHARED_ALIASES) {
      // Compared whole, because the branches are where the spoiler defence
      // lives: `covered` carries no position, and a mirror whose covered branch
      // gained a `furthest` would let the bot send one.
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

    // Guarded BEFORE the parse: an empty array satisfies `z.array(...)`, so a
    // fixture that produced `people: []` would parse clean on a spec naming
    // nobody at all.
    expect(Array.isArray(spec[PEOPLE])).toBe(true);
    expect((spec[PEOPLE] as unknown[]).length).toBe(ROW_IDS.length);
    expect(ROW_IDS.length).toBeGreaterThan(1);

    const parsed = WatchingCardMintFields.safeParse(spec);
    // Asserted as the issue list rather than as `success`, so a failure prints
    // WHICH field the schema wanted and the bot did not send.
    expect(
      parsed.success
        ? []
        : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    ).toEqual([]);

    // `WatchingCardMintPolicy` filters consent over exactly these ids, so a
    // parse holding fewer rows than the picture draws would be a picture drawing
    // rows nobody checked.
    expect(parsed.success && parsed.data.people.map((p) => p.id)).toEqual(
      ROW_IDS,
    );
  });

  it('draws the picture it asked for, from the same spec', () => {
    // The renderer takes `unknown` at this seam for the same reason the route
    // does — a stored spec is JSON — so this cast is the seam and not a way
    // around the check.
    const spec = botSpec() as never;
    const alt = watchingCard.alt(spec);

    // `alt` reads every field of the spec the bot sends, so a field the mirror
    // dropped lands in this string rather than needing a pixel read.
    expect(alt).toContain('Deep Space');
    expect(alt).toContain('in episodes');
    expect(alt).toContain('Alex on 6');
    expect(alt).toContain('Sam past your spot');
    expect(alt).toContain('last watched Aug 3, 2026');
    expect(alt).toContain('you on 14');
    // A missing string field reaches the sentence as the word itself, and a lost
    // `you` collapses the viewer's own boundary, at which point every row is
    // covered and the card says so in its closing clause.
    expect(alt).not.toContain('undefined');
    expect(alt).not.toContain('Nothing marked on your side');

    expect(alt.indexOf('Alex')).toBeLessThan(alt.indexOf('Sam'));
    expect(alt.indexOf('Sam')).toBeLessThan(alt.indexOf('you on 14'));

    expect(() =>
      watchingCard.draw(spec, cardTheme(DEFAULT_APPEARANCE)),
    ).not.toThrow();
  });

  it('is not troubled by a field the card no longer reads', () => {
    // Stated as a test rather than left implicit: tightening the comparison to
    // catch this direction too would turn every future field removal into a
    // broken bot for anyone on an older SDK.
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
