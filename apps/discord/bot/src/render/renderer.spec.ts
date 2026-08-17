import {
  ButtonStyle,
  ComponentType,
  TextInputStyle,
  type APIEmbed,
} from 'discord.js';
import {
  buttonBudget,
  capLimit,
  CONSERVATIVE_LIMITS,
  decodeAction,
  DISCORD_LIMITS,
  MemoryPendingActionStore,
  PAGE_CONTROL_SLOTS,
  type BotButton,
  type Reply,
} from '@pendi/bot-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  contrastRatio,
  ensureContrast,
  extractTokens,
  formatRgba,
  resolveRgba,
} from '@pendi/engine';
import { AppearanceAccent } from '@pendi/types';
import { CHOICE_MENU_ID } from './custom-id';
import { DISCORD_LAYOUT, DISCORD_TEXT_LIMITS } from './discord-limits';
import {
  capabilitiesFor,
  CLEMENTINE,
  DISCORD_GROUND,
  EDGE_FLOOR,
  EMBED_EDGE,
  MAX_BUTTONS,
  renderModal,
  renderReply,
} from './renderer';

const store = () => new MemoryPendingActionStore();
const caps = capabilitiesFor(true);

/** app.css, the source of truth for every accent, read from the package that
 *  owns it — the same move `card-images/theme-tokens.test.ts` makes. */
const APP_CSS = resolve(
  __dirname,
  '../../../../../packages/ts/ui/src/lib/app.css',
);

const button = (
  label: string,
  style: BotButton['style'] = 'secondary',
): BotButton => ({
  label,
  style,
  action: { kind: 'pomodoro.ctl', op: 'stop' },
  textFallback: `/focus stop`,
});

/** What Discord counts against ONE message's 6000-character embed budget. */
const size = (embeds: APIEmbed[]): number =>
  embeds.reduce(
    (n, e) =>
      n +
      (e.title?.length ?? 0) +
      (e.description?.length ?? 0) +
      (e.footer?.text.length ?? 0) +
      (e.fields ?? []).reduce((k, f) => k + f.name.length + f.value.length, 0),
    0,
  );

describe('capabilitiesFor', () => {
  it('is ephemeral in a guild and not in a DM', () => {
    expect(capabilitiesFor(true).ephemeral).toBe(true);
    expect(capabilitiesFor(false).ephemeral).toBe(false);
  });

  it('reserves a row for a select menu, so a full message always fits', () => {
    // Twenty buttons is four rows; a select takes the fifth. Five is the cap.
    expect(MAX_BUTTONS).toBe(
      (DISCORD_LAYOUT.actionRows - 1) * DISCORD_LAYOUT.buttonsPerRow,
    );
    expect(caps.tier).toBe('rich');
    expect(caps.edits).toBe(true);
  });

  it('hands the core Discord limits, never letting it fall back', () => {
    // Omitting `limits` is not neutral: the core would use CONSERVATIVE_LIMITS,
    // a cramped floor meant for a caller with no platform in hand, and draw ten
    // select rows where twenty-five fit.
    expect(caps.limits).toBe(DISCORD_LIMITS);
    expect(caps.limits?.choiceOptions).toBe(25);
    expect(caps.limits?.cardFields).toBe(25);
    expect(caps.limits?.formFields).toBe(5);
    expect(capLimit(caps, 'choiceOptions')).toBe(25);
    expect(capLimit(caps, 'choiceOptions')).not.toBe(
      CONSERVATIVE_LIMITS.choiceOptions,
    );
  });

  it('keeps maxButtons and limits.buttons deliberately different', () => {
    // `limits.buttons` is Discord's raw ceiling; `maxButtons` is this adapter's
    // composition of it, and the core clamps to the composed one.
    expect(caps.limits?.buttons).toBe(25);
    expect(caps.maxButtons).toBe(20);
    expect(buttonBudget(caps)).toBe(20);
  });
});

describe('renderReply — text', () => {
  it('puts the answer in content and nothing else', async () => {
    const rendered = await renderReply({ text: 'All done ✓' }, caps, store());
    expect(rendered.primary).toEqual({
      content: 'All done ✓',
      embeds: [],
      components: [],
    });
    expect(rendered.followUps).toEqual([]);
  });

  it('continues a long answer in follow-up messages, in order', async () => {
    const text = `${'word '.repeat(600)}`.trim();
    const rendered = await renderReply({ text }, caps, store());
    expect(rendered.primary.content.length).toBeLessThanOrEqual(2000);
    expect(rendered.followUps.length).toBeGreaterThan(0);
    for (const message of rendered.followUps) {
      expect(message.content.length).toBeLessThanOrEqual(2000);
    }
  });

  it('renders the core follow-ups after the text continuation', async () => {
    const reply: Reply = {
      text: 'Here are the first few:',
      followUps: [{ text: '…and more:', actions: [button('Done ✓')] }],
    };
    const rendered = await renderReply(reply, caps, store());
    expect(rendered.followUps).toHaveLength(1);
    expect(rendered.followUps[0]?.content).toBe('…and more:');
    expect(rendered.followUps[0]?.components).toHaveLength(1);
  });
});

describe('renderReply — cards', () => {
  it('draws a card as one clementine embed, and says the answer once', async () => {
    const reply: Reply = {
      text: 'Focusing — 12 min left',
      card: {
        title: 'Focusing',
        subtitle: '12 min left',
        fields: [
          { label: 'Phase', value: 'Focusing' },
          { label: 'Intervals', value: '2' },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    // The text is IN the embed, not beside it — and the subtitle, which the
    // text already contains word for word, is not repeated under it.
    expect(rendered.primary.content).toBe('');
    expect(rendered.primary.embeds).toEqual([
      {
        title: 'Focusing',
        description: 'Focusing — 12 min left',
        color: CLEMENTINE,
        fields: [
          { name: 'Phase', value: 'Focusing', inline: true },
          { name: 'Intervals', value: '2', inline: true },
        ],
      },
    ]);
  });

  it('moves the edge with the accent — seven accents, seven edges', async () => {
    // The trap this is written against, named in bot-core's own compare.test:
    // an assertion pinning clementine passes on a build that never reads
    // `reply.accent`, because clementine is exactly what such a build draws.
    // So the property asserted here is that the edge FOLLOWS the accent, which
    // one constant cannot satisfy however carefully it is chosen.
    const edges = new Map<AppearanceAccent, number | undefined>();
    for (const accent of AppearanceAccent.options) {
      const rendered = await renderReply(
        { text: 'Where your hours went', card: { title: 'Balance' }, accent },
        caps,
        store(),
      );
      edges.set(accent, rendered.primary.embeds[0]?.color);
    }
    expect(edges.size).toBe(AppearanceAccent.options.length);
    // Distinctness rather than seven pinned numbers: a build that read the
    // accent and mapped every value onto one colour would be just as broken,
    // and no amount of pinning individual values would notice.
    expect(new Set(edges.values()).size).toBe(AppearanceAccent.options.length);
    for (const [accent, drawn] of edges) {
      expect(drawn).toBe(EMBED_EDGE[accent]);
    }
  });

  it('draws the same edge for no accent as for the default one', async () => {
    // replies.ts: "Absent is not 'no colour' — it is 'no opinion', and an
    // adapter's own constant answers it." Every reply written before the field
    // existed says nothing, and must keep drawing what it drew.
    const card = { title: 'Balance' };
    const silent = await renderReply({ text: 'Hours', card }, caps, store());
    const explicit = await renderReply(
      { text: 'Hours', card, accent: 'clementine' },
      caps,
      store(),
    );
    expect(silent.primary.embeds[0]?.color).toBe(CLEMENTINE);
    expect(explicit.primary.embeds[0]?.color).toBe(CLEMENTINE);
  });

  it('re-derives every edge from app.css, so the table cannot drift', async () => {
    // The table in renderer.ts is a constant because the bot has no app.css at
    // runtime. This is what keeps a constant honest: the same derivation, run
    // against the real stylesheet, on every test run. Without it the table is
    // seven transcribed numbers — right the day they were copied, and unable to
    // notice app.css moving underneath them, or a hand-edit swapping two of
    // them for each other.
    const tokens = extractTokens(readFileSync(APP_CSS, 'utf8'));
    const ground = {
      light: resolveRgba(DISCORD_GROUND.light, () => undefined),
      dark: resolveRgba(DISCORD_GROUND.dark, () => undefined),
    };

    // Every accent app.css defines has an edge, and no edge names an accent it
    // does not define — checked as sets, so neither side can quietly grow.
    expect(new Set(Object.keys(EMBED_EDGE))).toEqual(
      new Set(tokens.accentNames),
    );

    for (const accent of tokens.accentNames) {
      const base = resolveRgba(
        tokens.accents[accent].light.primary,
        () => undefined,
      );
      // The floor applies against whichever ground the colour reads worst on,
      // because a channel shows the embed on both.
      const worse =
        contrastRatio(base, ground.light) < contrastRatio(base, ground.dark)
          ? ground.light
          : ground.dark;
      const want = Number.parseInt(
        formatRgba(ensureContrast(base, worse, EDGE_FLOOR)).slice(1),
        16,
      );
      expect({ accent, edge: EMBED_EDGE[accent as AppearanceAccent] }).toEqual({
        accent,
        edge: want,
      });
    }
  });

  it('clears 3:1 on both of Discord default grounds, every accent', async () => {
    // The property the floor exists for, asserted on the shipped table rather
    // than on the derivation that produced it — so a table edited by hand is
    // caught here even if somebody also edited the derivation to match.
    for (const [accent, edge] of Object.entries(EMBED_EDGE)) {
      const c = resolveRgba(
        `#${edge.toString(16).padStart(6, '0')}`,
        () => undefined,
      );
      for (const g of Object.values(DISCORD_GROUND)) {
        const ratio = contrastRatio(
          c,
          resolveRgba(g, () => undefined),
        );
        expect({ accent, g, ok: ratio >= EDGE_FLOOR }).toEqual({
          accent,
          g,
          ok: true,
        });
      }
    }
  });

  it('draws an instant as a Discord timestamp, so it counts down unedited', async () => {
    const rendered = await renderReply(
      {
        text: 'Focusing',
        card: {
          title: 'Focusing',
          fields: [{ label: 'Ends', value: '2026-08-11T14:32:00.000Z' }],
        },
      },
      caps,
      store(),
    );
    const unix = Math.floor(Date.parse('2026-08-11T14:32:00.000Z') / 1000);
    expect(rendered.primary.embeds[0]?.fields?.[0]?.value).toBe(
      `<t:${unix}:t> (<t:${unix}:R>)`,
    );
  });

  it('leaves a value that is not an instant alone', async () => {
    const rendered = await renderReply(
      {
        text: 'x',
        card: {
          title: 'x',
          fields: [
            { label: 'Day', value: '2026-08-11' },
            { label: 'Remaining', value: '12 min left' },
          ],
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.map((f) => f.value)).toEqual([
      '2026-08-11',
      '12 min left',
    ]);
  });

  it('never emits an empty field value, which Discord rejects outright', async () => {
    const rendered = await renderReply(
      {
        text: 'x',
        card: { title: 'x', fields: [{ label: 'Note', value: '' }] },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.[0]?.value).toBe('—');
  });
});

describe('renderReply — the fold', () => {
  // What `/day` actually sends: the text carries the WHOLE answer, heading
  // included, because the poorest surface gets `text` and nothing else. The
  // card then re-says the heading as its title. Drawn beside each other those
  // were two boxes saying one thing; folded naively they stack into a title
  // with the identical line directly under it, which is the same duplication
  // one row further down.
  const day: Reply = {
    text: 'Monday 11 August\n09:00 Deep work\n11:00 Walk\n13:00 Lunch with Sam',
    card: {
      title: 'Monday 11 August',
      subtitle: 'A calm one — three things and space between them.',
    },
  };

  it('folds the text into the card and says the heading once', async () => {
    const rendered = await renderReply(day, caps, store());
    expect(rendered.primary.content).toBe('');
    expect(rendered.primary.embeds).toHaveLength(1);
    expect(rendered.primary.embeds[0]).toEqual({
      title: 'Monday 11 August',
      description:
        'A calm one — three things and space between them.\n\n09:00 Deep work\n11:00 Walk\n13:00 Lunch with Sam',
      color: CLEMENTINE,
    });
    expect(rendered.followUps).toEqual([]);
  });

  it('drops a first line only when it is EXACTLY the title', async () => {
    // Partial overlap has to survive: the body carries a number the title does
    // not, and dropping it would lose the answer rather than a repeat.
    const rendered = await renderReply(
      {
        text: 'Focusing — 12 min left',
        card: { title: 'Focusing' },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.description).toBe(
      'Focusing — 12 min left',
    );
  });

  it('keeps the repeated line when the title is too long to survive whole', async () => {
    // The strip is lossless only while the title is drawn intact. Past 256 the
    // title is clamped, so dropping the body line that said the whole thing
    // would take the missing tail with it — those characters would be nowhere.
    const heading = 'z'.repeat(300);
    const rendered = await renderReply(
      {
        text: `${heading}\n09:00 Deep work`,
        card: { title: heading },
      },
      caps,
      store(),
    );
    const embed = rendered.primary.embeds[0];
    expect(embed?.title).toHaveLength(256);
    expect(embed?.description).toContain(heading);
    expect(embed?.description).toContain('09:00 Deep work');
  });

  it('keeps the card when the text was nothing but the heading', async () => {
    const rendered = await renderReply(
      { text: 'Nothing planned', card: { title: 'Nothing planned' } },
      caps,
      store(),
    );
    expect(rendered.primary.content).toBe('');
    expect(rendered.primary.embeds[0]?.title).toBe('Nothing planned');
    expect(rendered.primary.embeds[0]?.description).toBeUndefined();
  });

  it('leaves a reply with no card exactly as it was', async () => {
    const rendered = await renderReply({ text: 'All done ✓' }, caps, store());
    expect(rendered.primary.content).toBe('All done ✓');
    expect(rendered.primary.embeds).toEqual([]);
  });

  it('links the title where the card points, and nowhere else', async () => {
    const rendered = await renderReply(
      { text: 'Tracking it.', card: { title: 'The Bear', url: 'https://x/1' } },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.url).toBe('https://x/1');
  });

  it('spends the description, then continues in messages', async () => {
    // A description holds 4096 and a message holds 2000, so the ceilings the
    // two cuts answer to are different numbers. The alternative — refusing to
    // fold anything over 4096 — would give the fullest days the bare-text
    // layout this change exists to remove.
    const text = 'word '.repeat(1400).trim();
    const rendered = await renderReply(
      { text, card: { title: 'A long one' } },
      caps,
      store(),
    );
    const description = rendered.primary.embeds[0]?.description ?? '';
    expect(description.length).toBeGreaterThan(2000);
    expect(description.length).toBeLessThanOrEqual(4096);
    expect(rendered.followUps.length).toBeGreaterThan(0);
    for (const message of rendered.followUps) {
      expect(message.content.length).toBeLessThanOrEqual(2000);
      expect(message.embeds).toEqual([]);
    }
    // Nothing but whitespace is dropped across the seam.
    const drawn = [description, ...rendered.followUps.map((m) => m.content)];
    expect(drawn.join('').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
  });

  it('repairs a code fence the description cut in half', async () => {
    // Without this the embed ends on an unterminated fence and the message
    // after it renders the rest of the block as prose — the same answer, shown
    // two different ways, for no reason the reader can see.
    const text = `${'a '.repeat(2020)}\`\`\`\n${'code line\n'.repeat(60)}\`\`\``;
    const rendered = await renderReply(
      { text, card: { title: 'Fenced' } },
      caps,
      store(),
    );
    const description = rendered.primary.embeds[0]?.description ?? '';
    expect(description.endsWith('```')).toBe(true);
    expect(rendered.followUps[0]?.content.startsWith('```')).toBe(true);
  });

  it('keeps the text as a heading when there is more than one card', async () => {
    // With several cards the text is the sentence over the LIST, not any one
    // row's body; folding it into row one would caption a single title with the
    // whole list's summary.
    const rendered = await renderReply(
      {
        text: "Two things you're watching",
        card: { title: 'The Bear' },
        cards: [{ title: 'Andor' }],
      },
      caps,
      store(),
    );
    expect(rendered.primary.content).toBe("Two things you're watching");
    expect(rendered.primary.embeds).toHaveLength(2);
    expect(rendered.primary.embeds[0]?.description).toBeUndefined();
  });

  it('never lets a CONTINUATION absorb its own lead-in, image or not', async () => {
    // `degrade` builds card overflow as `{ text: "…and more:", card }`, so any
    // tail of exactly one card lands in the fold — and an imageless card is the
    // majority case, where `prominence` has no opinion to offer. Folded in, the
    // lead-in becomes the last line INSIDE the final embed of the answer,
    // promising rows that are not coming.
    const titles = Array.from({ length: 11 }, (_, i) => `t${i}`);
    const rendered = await renderReply(
      {
        text: '11 things',
        card: { title: titles[0] },
        cards: titles.slice(1).map((title) => ({ title })),
      },
      caps,
      store(),
    );
    const tail = rendered.followUps.at(-1);
    expect(tail?.embeds).toHaveLength(1);
    expect(tail?.content).toBe('…and more:');
    expect(tail?.embeds[0]?.description).toBeUndefined();
  });

  it('does not let a lone list ROW swallow the message it arrived in', async () => {
    // The eleventh tracked title, pushed to a follow-up by itself. `entry` says
    // "I am a row", and a row is a row whether or not it has siblings — so
    // "…and more:" stays a message rather than becoming that title's blurb.
    const rendered = await renderReply(
      {
        text: '…and more:',
        card: {
          title: 'Andor',
          role: 'entry',
          image: { url: 'https://img/andor.jpg', prominence: 'inset' },
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.content).toBe('…and more:');
    expect(rendered.primary.embeds[0]?.description).toBeUndefined();
  });

  it('keeps the heading off a row that has no picture to be recognised by', async () => {
    // The case the old `inset` proxy could not see, and the case a carousel
    // makes ordinary: one entry, no poster. Inferring the role from the image
    // captioned this title with the whole list's heading — the reader was told
    // that Andor is called "In your playlist:".
    const rendered = await renderReply(
      { text: 'In your playlist:', card: { title: 'Andor', role: 'entry' } },
      caps,
      store(),
    );
    expect(rendered.primary.content).toBe('In your playlist:');
    expect(rendered.primary.embeds[0]?.description).toBeUndefined();
  });

  it('still folds an ANSWER that happens to carry a small picture', async () => {
    // The other half of dropping the proxy, and the reason it was worth
    // dropping: `inset` is a fact about how much room a picture claims, not
    // about what the card IS. A one-card answer with a thumbnail keeps its own
    // words inside it.
    const rendered = await renderReply(
      {
        text: 'Tracking it.',
        card: {
          title: 'The Bear',
          image: { url: 'https://img/bear.jpg', prominence: 'inset' },
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.content).toBe('');
    expect(rendered.primary.embeds[0]?.description).toBe('Tracking it.');
    expect(rendered.primary.embeds[0]?.thumbnail?.url).toBe(
      'https://img/bear.jpg',
    );
  });
});

describe('renderReply — lists and pictures', () => {
  const row = (title: string): NonNullable<Reply['cards']>[number] => ({
    title,
    subtitle: 'Season 2 · 4 of 10',
    url: `https://pendi.io/m/${title}`,
    image: { url: `https://img/${title}.jpg`, prominence: 'inset', alt: title },
  });

  it('draws a list as one embed per row, each with its own poster', async () => {
    const titles = ['The Bear', 'Andor', 'Severance'];
    const rendered = await renderReply(
      {
        text: "Three things you're watching",
        card: row(titles[0]),
        cards: titles.slice(1).map(row),
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds).toHaveLength(3);
    expect(rendered.primary.embeds.map((e) => e.title)).toEqual(titles);
    for (const embed of rendered.primary.embeds) {
      // Small and right-aligned, so three rows still read as three rows.
      expect(embed.thumbnail?.url).toBe(`https://img/${embed.title}.jpg`);
      expect(embed.image).toBeUndefined();
      expect(embed.color).toBe(CLEMENTINE);
    }
  });

  it('draws a hero as the full-width image, not a thumbnail', async () => {
    const rendered = await renderReply(
      {
        text: 'Tracking it.',
        card: {
          title: 'The Bear',
          image: { url: 'https://img/poster.jpg', prominence: 'hero' },
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.image?.url).toBe(
      'https://img/poster.jpg',
    );
    expect(rendered.primary.embeds[0]?.thumbnail).toBeUndefined();
  });

  it('draws every row a platform admits to, and loses none of the rest', async () => {
    const titles = Array.from({ length: 14 }, (_, i) => `t${i}`);
    const rendered = await renderReply(
      {
        text: '14 things',
        card: row(titles[0]),
        cards: titles.slice(1).map(row),
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds).toHaveLength(DISCORD_LIMITS.cards);
    const drawn = [
      ...rendered.primary.embeds,
      ...rendered.followUps.flatMap((m) => m.embeds),
    ];
    expect(drawn.map((e) => e.title)).toEqual(titles);
  });

  it('keeps every message under the aggregate embed budget', async () => {
    // Discord sums every character of every embed on a message and refuses the
    // whole message over 6000 — the person sees NOTHING, which is the one
    // failure mode this adapter trades clipped strings to avoid. Ten rows of
    // four hundred characters is fine; ten of six hundred is over.
    const titles = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const wordy = (title: string) => ({ title, subtitle: 'x'.repeat(600) });
    const rendered = await renderReply(
      {
        text: 'Ten wordy things',
        card: wordy(titles[0]),
        cards: titles.slice(1).map(wordy),
      },
      caps,
      store(),
    );
    const messages = [rendered.primary, ...rendered.followUps];
    for (const message of messages) {
      expect(size(message.embeds)).toBeLessThanOrEqual(6000);
    }
    // Spilled, never dropped — the seventh row is not less real than the sixth.
    expect(rendered.primary.embeds.length).toBeLessThan(10);
    expect(messages.flatMap((m) => m.embeds).map((e) => e.title)).toEqual(
      titles,
    );
  });

  it('clips a card that would be refused even alone on a message', async () => {
    // Reachable only through rows: twenty-five of them, each clamped to
    // Discord's own 1024, is 25000 before anything unusual has happened.
    const rendered = await renderReply(
      {
        text: 'x',
        card: {
          title: 'x',
          fields: Array.from({ length: 25 }, (_, i) => ({
            label: `f${i}`,
            value: 'v'.repeat(1024),
          })),
        },
      },
      caps,
      store(),
    );
    expect(size(rendered.primary.embeds)).toBeLessThanOrEqual(6000);
    const fields = rendered.primary.embeds[0]?.fields ?? [];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.length).toBeLessThan(25);
    expect(rendered.primary.embeds[0]?.title).toBe('x');
    // And the clip is VISIBLE. Every other cut in this file is marked, and a
    // row is more load-bearing than a character: a reader who cannot see that
    // rows went is a reader who thinks this is the whole card.
    expect(fields.at(-1)?.value.endsWith('…')).toBe(true);
    expect(fields.slice(0, -1).every((f) => !f.value.endsWith('…'))).toBe(true);
  });

  it('puts a short row beside its neighbours and a long one on its own line', async () => {
    const rendered = await renderReply(
      {
        text: 'x',
        card: {
          title: 'x',
          fields: [
            { label: 'Phase', value: 'Focusing' },
            {
              label: 'Why',
              value: 'Because the afternoon is where this one always slips',
            },
          ],
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.map((f) => f.inline)).toEqual([
      true,
      false,
    ]);
  });

  it('keeps an instant inline however it was spelled', async () => {
    // Same instant, three spellings, one rendered width. Keying off LENGTH made
    // the 24-character Z form inline by a zero-margin coincidence and dropped
    // the 29-character offset form full width, for markup Discord draws
    // identically.
    const rendered = await renderReply(
      {
        text: 'x',
        card: {
          title: 'x',
          fields: [
            { label: 'Ends', value: '2026-08-11T14:32:00.000Z' },
            { label: 'Also', value: '2026-08-11T20:02:00.000+05:30' },
            { label: 'Then', value: '2026-08-11T14:32:00Z' },
          ],
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.map((f) => f.inline)).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe('renderReply — page controls', () => {
  const paged = (page: number, pageCount: number): Reply => ({
    text: 'Your playlist',
    card: { title: `Page ${page}` },
    paging: { page, pageCount, cursor: 'c1', textFallback: '/playlist list' },
  });

  const labels = (rendered: { primary: { components: unknown[] } }) =>
    (
      rendered.primary.components as {
        components: { label?: string; custom_id?: string }[];
      }[]
    ).flatMap((r) => r.components.map((c) => c.label));

  const idFor = (
    rendered: { primary: { components: unknown[] } },
    label: string,
  ) =>
    (
      rendered.primary.components as {
        components: { label?: string; custom_id?: string }[];
      }[]
    )
      .flatMap((r) => r.components)
      .find((c) => c.label === label)?.custom_id ?? '';

  it('offers only Next on the first page', async () => {
    const rendered = await renderReply(paged(1, 5), caps, store());
    expect(labels(rendered)).toEqual(['Next']);
    // Unbounded `page - 1` here would encode page 0, which `decodeAction`
    // refuses — a freshly drawn button answering "that button is from an older
    // Pendi".
    expect(decodeAction(idFor(rendered, 'Next'))).toEqual({
      kind: 'page.turn',
      cursor: 'c1',
      page: 2,
    });
  });

  it('offers only Previous on the last page', async () => {
    const rendered = await renderReply(paged(5, 5), caps, store());
    expect(labels(rendered)).toEqual(['Previous']);
    expect(decodeAction(idFor(rendered, 'Previous'))).toEqual({
      kind: 'page.turn',
      cursor: 'c1',
      page: 4,
    });
  });

  it('offers both in the middle', async () => {
    const rendered = await renderReply(paged(3, 5), caps, store());
    expect(labels(rendered)).toEqual(['Previous', 'Next']);
    expect(decodeAction(idFor(rendered, 'Previous'))).toMatchObject({
      page: 2,
    });
    expect(decodeAction(idFor(rendered, 'Next'))).toMatchObject({ page: 4 });
  });

  it('draws no controls at all for a list that fits on one page', async () => {
    // `degrade` drops the affordance at a pageCount of 1, so no dead button is
    // ever drawn — the same rule the bounds above apply one step in.
    const rendered = await renderReply(paged(1, 1), caps, store());
    expect(rendered.primary.components).toEqual([]);
    expect(rendered.primary.embeds[0]?.footer).toBeUndefined();
  });

  it('draws no navigation for a reply that cannot describe its own list', async () => {
    // An empty cursor encodes to an id `decodeAction` refuses, so the buttons
    // would be dead the moment they were drawn — the same failure the bounds
    // prevent, arriving by a different door. `degrade` sanitises page and
    // pageCount but cannot judge a cursor, since only the command that minted
    // it knows what it says.
    const rendered = await renderReply(
      {
        text: 'Your playlist',
        paging: { page: 2, pageCount: 5, cursor: '', textFallback: '/x' },
      },
      caps,
      store(),
    );
    expect(rendered.primary.components).toEqual([]);
  });

  it('says where you are in the footer, under the last row', async () => {
    const rendered = await renderReply(
      { ...paged(3, 5), cards: [{ title: 'second' }] },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.footer).toBeUndefined();
    expect(rendered.primary.embeds[1]?.footer).toEqual({ text: 'Page 3 of 5' });
  });

  it('keeps the position on the message holding the buttons when rows pack', async () => {
    // Attached before the deal, the footer travelled with the LAST row of the
    // whole answer — so the first message carried Previous and Next with no
    // idea where they led, and a trailing message ended "Page 2 of 4" with
    // nothing to act on. The earlier footer spec used two small cards that
    // never packed, so it could not see this.
    const titles = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const wordy = (title: string) => ({ title, subtitle: 'x'.repeat(600) });
    const rendered = await renderReply(
      {
        text: 'Ten wordy things',
        card: wordy(titles[0]),
        cards: titles.slice(1).map(wordy),
        paging: {
          page: 2,
          pageCount: 4,
          cursor: 'c1',
          textFallback: '/playlist list',
        },
      },
      caps,
      store(),
    );

    // It packed, or this proves nothing — and nothing was lost doing it.
    const spilled = rendered.followUps.filter((m) => m.embeds.length > 0);
    expect(spilled.length).toBeGreaterThan(0);
    expect(
      [rendered.primary, ...spilled]
        .flatMap((m) => m.embeds)
        .map((e) => e.title),
    ).toEqual(titles);

    // The position sits on the primary — the only message with components.
    const primaryEmbeds = rendered.primary.embeds;
    expect(primaryEmbeds.at(-1)?.footer).toEqual({ text: 'Page 2 of 4' });
    expect(labels(rendered)).toEqual(['Previous', 'Next']);
    for (const message of spilled) {
      for (const embed of message.embeds) expect(embed.footer).toBeUndefined();
      expect(message.components).toEqual([]);
    }
    // Said once, and the footer's characters were paid for by the packer.
    const footers = [rendered.primary, ...rendered.followUps]
      .flatMap((m) => m.embeds)
      .filter((e) => e.footer);
    expect(footers).toHaveLength(1);
    for (const message of [rendered.primary, ...rendered.followUps]) {
      expect(size(message.embeds)).toBeLessThanOrEqual(6000);
    }
  });

  it('pays for the footer out of the budget it is attached after', async () => {
    // The footer is attached AFTER packing, so its characters have to be held
    // back during. Ten rows of exactly 600 is exactly 6000 — the packer would
    // otherwise keep all ten, and the eleven characters of "Page 2 of 4" would
    // push the finished message to 6011 and be refused whole.
    const titles = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const exact = (title: string) => ({ title, subtitle: 'x'.repeat(598) });
    const rendered = await renderReply(
      {
        text: 'Exactly six thousand',
        card: exact(titles[0]),
        cards: titles.slice(1).map(exact),
        paging: {
          page: 2,
          pageCount: 4,
          cursor: 'c1',
          textFallback: '/playlist list',
        },
      },
      caps,
      store(),
    );
    expect(size(rendered.primary.embeds)).toBeLessThanOrEqual(6000);
    expect(rendered.primary.embeds).toHaveLength(9);
    expect(rendered.primary.embeds.at(-1)?.footer).toEqual({
      text: 'Page 2 of 4',
    });
  });

  it('withholds the position too when it cannot offer the turn', async () => {
    // Half the affordance is not a kindness: core names "page 2 of 5 for
    // somebody with no way to reach page 3" as its own failure mode.
    const rendered = await renderReply(
      {
        text: 'Your playlist',
        card: { title: 'Row' },
        paging: { page: 2, pageCount: 5, cursor: '   ', textFallback: '/x' },
      },
      caps,
      store(),
    );
    expect(rendered.primary.components).toEqual([]);
    expect(rendered.primary.embeds[0]?.footer).toBeUndefined();
    expect(rendered.primary.content).not.toContain('Page 2 of 5');
  });

  it('says where you are in subtext when there is no embed to hold it', async () => {
    const rendered = await renderReply(
      {
        text: 'Your to-dos',
        paging: {
          page: 2,
          pageCount: 4,
          cursor: 'c1',
          textFallback: '/todo list',
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds).toEqual([]);
    expect(rendered.primary.content).toBe('Your to-dos\n-# Page 2 of 4');
  });

  it('leaves room for that line rather than overflowing the message', async () => {
    const rendered = await renderReply(
      {
        text: 'word '.repeat(600).trim(),
        paging: {
          page: 2,
          pageCount: 4,
          cursor: 'c1',
          textFallback: '/todo list',
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.content.length).toBeLessThanOrEqual(2000);
    expect(rendered.primary.content.endsWith('\n-# Page 2 of 4')).toBe(true);
  });

  it('survives row packing beside a select and a full set of buttons', async () => {
    // `degrade` holds PAGE_CONTROL_SLOTS back out of maxButtons when paging
    // survives, so eighteen actions plus two controls is twenty — four rows,
    // which is what a select leaves.
    const rendered = await renderReply(
      {
        ...paged(3, 5),
        actions: Array.from({ length: MAX_BUTTONS }, (_, i) => button(`b${i}`)),
        choices: {
          placeholder: 'Pick a to-do',
          options: [
            {
              label: 'Buy milk',
              action: { kind: 'todo.done', todoId: 'todo:1' },
              textFallback: '/todo done buy milk',
            },
          ],
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.components).toHaveLength(DISCORD_LAYOUT.actionRows);
    for (const row of rendered.primary.components) {
      expect(row.components.length).toBeLessThanOrEqual(
        DISCORD_LAYOUT.buttonsPerRow,
      );
    }
    const drawn = labels(rendered);
    expect(drawn).toContain('Previous');
    expect(drawn).toContain('Next');
    // Eighteen of the reply's own buttons, plus the two controls.
    expect(drawn.filter((l) => l?.startsWith('b'))).toHaveLength(
      MAX_BUTTONS - PAGE_CONTROL_SLOTS,
    );
  });

  it('drops a verb rather than the navigation when the budget is overspent', async () => {
    // A guard, not a policy: with caps composed correctly this cannot happen.
    // If it does, a missing verb is an inconvenience and a missing "next" is a
    // list you cannot reach the end of.
    const roomy = { ...caps, maxButtons: 60 };
    const rendered = await renderReply(
      {
        ...paged(3, 5),
        actions: Array.from({ length: 58 }, (_, i) => button(`b${i}`)),
      },
      roomy,
      store(),
    );
    expect(rendered.primary.components).toHaveLength(DISCORD_LAYOUT.actionRows);
    const drawn = labels(rendered);
    expect(drawn.slice(-2)).toEqual(['Previous', 'Next']);
    expect(drawn).toHaveLength(
      DISCORD_LAYOUT.actionRows * DISCORD_LAYOUT.buttonsPerRow,
    );
  });
});

// ── The carousel ───────────────────────────────────────────────────────────
//
// One card in view, and Previous/Next moving through the list. A different
// SHAPE flowing through this renderer rather than a different renderer: the
// fold rules, the packer and the footer all still apply, and what follows is
// what they compose into when a reply carries exactly one entry.

describe('renderReply — a carousel page', () => {
  const rowActions = ['+1 ep', 'Finished', 'Drop'].map((l) => button(l));

  /** Where a page sits, for a list twelve pages long. */
  const pagingFor = (current: number): NonNullable<Reply['paging']> => ({
    page: current,
    pageCount: 12,
    cursor: 'c1',
    textFallback: `/playlist list page:${current}`,
  });

  const EPISODE_SELECT: NonNullable<Reply['choices']> = {
    placeholder: 'Pick an episode',
    options: [
      {
        label: 'Episode 13',
        action: { kind: 'todo.done', todoId: 'todo:1' },
        textFallback: '/todo done ep13',
      },
    ],
  };

  /** One page of `/playlist list`: the heading, the entry, where it sits. */
  const page = (over: Partial<Reply> = {}): Reply => ({
    text: 'In your playlist:',
    card: {
      title: 'Frieren: Beyond Journey’s End',
      role: 'entry',
      subtitle: 'Season 1 · 12 of 28',
      url: 'https://pendi.io/m/frieren',
      image: { url: 'https://img/frieren.jpg', prominence: 'hero' },
      fields: [
        { label: 'Next up', value: 'Episode 13' },
        { label: 'Runtime', value: '24 min' },
      ],
    },
    paging: {
      page: 3,
      pageCount: 12,
      cursor: 'c1',
      textFallback: '/playlist list page:3',
    },
    ...over,
  });

  const labels = (rendered: { primary: { components: unknown[] } }) =>
    (
      rendered.primary.components as { components: { label?: string }[] }[]
    ).flatMap((r) => r.components.map((c) => c.label));

  const rowsOf = (rendered: { primary: { components: unknown[] } }) =>
    (rendered.primary.components as { components: { label?: string }[] }[]).map(
      (r) => r.components.map((c) => c.label),
    );

  it('draws the whole page as ONE message with ONE card', async () => {
    // The developer's complaint, restated as a test: eight stacked embeds
    // become one. It also protects the mechanism underneath — a follow-up is
    // sent through the relay's `send`, which posts a NEW message, so a page
    // that rendered any follow-up would leave a trail of them behind every
    // turn. A carousel page has to render to exactly one message or paging in
    // place is impossible however the relay behaves.
    const rendered = await renderReply(page(), caps, store());
    expect(rendered.primary.embeds).toHaveLength(1);
    expect(rendered.followUps).toEqual([]);
  });

  it('keeps the list heading above the entry instead of inside it', async () => {
    // The proxy flip, seen from the carousel. `role: "entry"` is what stops
    // "In your playlist:" becoming this title's blurb — and the page carries a
    // hero, so no image-shaped guess could have got here.
    const rendered = await renderReply(page(), caps, store());
    expect(rendered.primary.content).toBe('In your playlist:');
    expect(rendered.primary.embeds[0]?.description).toBe('Season 1 · 12 of 28');
  });

  it('gives the poster the full width, and links the title out', async () => {
    const embed = (await renderReply(page(), caps, store())).primary.embeds[0];
    expect(embed?.image?.url).toBe('https://img/frieren.jpg');
    expect(embed?.thumbnail).toBeUndefined();
    expect(embed?.url).toBe('https://pendi.io/m/frieren');
    expect(embed?.color).toBe(CLEMENTINE);
  });

  it('draws an inset page as a thumbnail, so both prominences stay honest', async () => {
    // `role` and `prominence` are independent axes and the renderer must not
    // conflate them again: an entry can ask for either amount of room, and a
    // carousel that assumed `hero` would draw a list's own thumbnails wrong.
    const rendered = await renderReply(
      page({
        card: {
          title: 'Frieren',
          role: 'entry',
          image: { url: 'https://img/frieren.jpg', prominence: 'inset' },
        },
      }),
      caps,
      store(),
    );
    const embed = rendered.primary.embeds[0];
    expect(embed?.thumbnail?.url).toBe('https://img/frieren.jpg');
    expect(embed?.image).toBeUndefined();
    expect(rendered.primary.content).toBe('In your playlist:');
  });

  it('reads its fields as a compact row', async () => {
    const embed = (await renderReply(page(), caps, store())).primary.embeds[0];
    expect(embed?.fields?.map((f) => f.inline)).toEqual([true, true]);
    expect(embed?.fields?.map((f) => f.name)).toEqual(['Next up', 'Runtime']);
  });

  it('says where you are in the footer, right above the controls', async () => {
    // One card, so the footer sits on it — the position and the buttons it
    // describes end up on the same message, which is the whole point of
    // attaching it to the message that carries components.
    const rendered = await renderReply(page(), caps, store());
    expect(rendered.primary.embeds[0]?.footer).toEqual({
      text: 'Page 3 of 12',
    });
    expect(labels(rendered)).toEqual(['Previous', 'Next']);
  });

  it('stays bounded at both ends of the list', async () => {
    const first = await renderReply(
      page({ paging: { ...page().paging!, page: 1 } }),
      caps,
      store(),
    );
    const last = await renderReply(
      page({ paging: { ...page().paging!, page: 12 } }),
      caps,
      store(),
    );
    expect(labels(first)).toEqual(['Next']);
    expect(labels(last)).toEqual(['Previous']);
    expect(
      decodeAction(
        (
          first.primary.components as { components: { custom_id?: string }[] }[]
        ).flatMap((r) => r.components)[0]?.custom_id ?? '',
      ),
    ).toMatchObject({ kind: 'page.turn', page: 2 });
  });

  it('keeps Previous and Next on ONE row beside the entry own actions', async () => {
    // Three per-item actions and two controls is five — one row, controls last.
    const rendered = await renderReply(
      page({ actions: rowActions }),
      caps,
      store(),
    );
    expect(rowsOf(rendered)).toEqual([
      ['+1 ep', 'Finished', 'Drop', 'Previous', 'Next'],
    ]);
  });

  it('moves the pair to a fresh row rather than splitting it', async () => {
    // Four actions plus two controls is six, and Discord breaks every five. Cut
    // straight, that strands Previous at the end of row one and leaves Next
    // alone underneath — one control drawn as two unrelated buttons, on the one
    // surface where navigation is the entire interface.
    const rendered = await renderReply(
      page({ actions: [...rowActions, button('Open')] }),
      caps,
      store(),
    );
    expect(rowsOf(rendered)).toEqual([
      ['+1 ep', 'Finished', 'Drop', 'Open'],
      ['Previous', 'Next'],
    ]);
  });

  it('never spends a row it does not have to keep them together', async () => {
    // The jump must not cost capacity, or it would drop a verb to tidy a row.
    // Eighteen actions is the fullest a paged reply can be (degrade holds the
    // two control slots back), and that still lands in four rows beside a
    // select — with the controls sharing the last one rather than opening a
    // sixth that Discord would refuse.
    const rendered = await renderReply(
      page({
        actions: Array.from(
          { length: MAX_BUTTONS - PAGE_CONTROL_SLOTS },
          (_, i) => button(`b${i}`),
        ),
        choices: {
          placeholder: 'Pick an episode',
          options: [
            {
              label: 'Episode 13',
              action: { kind: 'todo.done', todoId: 'todo:1' },
              textFallback: '/todo done ep13',
            },
          ],
        },
      }),
      caps,
      store(),
    );
    const rows = rowsOf(rendered);
    expect(rows).toHaveLength(DISCORD_LAYOUT.actionRows);
    for (const row of rows) {
      expect(row.length).toBeLessThanOrEqual(DISCORD_LAYOUT.buttonsPerRow);
    }
    expect(rows.at(-1)?.slice(-2)).toEqual(['Previous', 'Next']);
    expect(labels(rendered).filter((l) => l?.startsWith('b'))).toHaveLength(
      MAX_BUTTONS - PAGE_CONTROL_SLOTS,
    );
  });

  it('drops a per-item verb before it drops the navigation', async () => {
    // A guard rather than a policy, as one row up: a missing "+1 ep" is an
    // inconvenience, a missing "Next" is a list you cannot reach the end of.
    const roomy = { ...caps, maxButtons: 60 };
    const rendered = await renderReply(
      page({ actions: Array.from({ length: 58 }, (_, i) => button(`b${i}`)) }),
      roomy,
      store(),
    );
    expect(rowsOf(rendered)).toHaveLength(DISCORD_LAYOUT.actionRows);
    expect(labels(rendered).slice(-2)).toEqual(['Previous', 'Next']);
  });

  it.each([
    ['first page, alone on the message', 1, ['Next'], false],
    ['first page, beside a select', 1, ['Next'], true],
    ['middle page, alone on the message', 3, ['Previous', 'Next'], false],
    ['middle page, beside a select', 3, ['Previous', 'Next'], true],
    ['last page, alone on the message', 12, ['Previous'], false],
    ['last page, beside a select', 12, ['Previous'], true],
  ] as const)('packs every action count without splitting or dropping a control (%s)', async (_name, current, controls, withSelect) => {
    // The strong form of the claim the packer's docstring makes, rather than
    // the handful of counts that happen to be interesting.
    //
    // Every regime a real carousel passes through, because the ONE-control
    // ends are not the exotic case — every list opens on page 1 and every
    // list read to the end finishes on the last, so the two of them are more
    // travelled than the middle. An earlier version of this sweep only ever
    // rendered page 3 of 12 and therefore never drew a lone Next at all.
    //
    // `maxButtons` is set far above anything `degrade` would leave standing,
    // so what is under test is THIS file's own guard rather than the core's
    // clamp — the counts past `room` are the ones that prove navigation is
    // never what gets dropped.
    const rowsForButtons = DISCORD_LAYOUT.actionRows - (withSelect ? 1 : 0);
    const room =
      rowsForButtons * DISCORD_LAYOUT.buttonsPerRow - controls.length;

    for (let count = 0; count <= 30; count += 1) {
      const rendered = await renderReply(
        page({
          paging: { ...pagingFor(current) },
          actions: Array.from({ length: count }, (_, i) => button(`b${i}`)),
          ...(withSelect ? { choices: EPISODE_SELECT } : {}),
        }),
        { ...caps, maxButtons: 500 },
        store(),
      );

      const rows = rowsOf(rendered);
      expect(rows.length).toBeLessThanOrEqual(DISCORD_LAYOUT.actionRows);
      for (const row of rows) {
        expect(row.length).toBeLessThanOrEqual(DISCORD_LAYOUT.buttonsPerRow);
      }
      // The controls survive whatever else does not — together, on one row,
      // and in reading order.
      const controlRow = rows.find((r) => r.includes(controls[0]));
      expect(controlRow).toBeDefined();
      const at = controlRow?.indexOf(controls[0]) ?? -1;
      expect(controlRow?.slice(at, at + controls.length)).toEqual([
        ...controls,
      ]);
      // And a verb is dropped only once there is genuinely no room for it.
      expect(labels(rendered).filter((l) => l?.startsWith('b'))).toHaveLength(
        Math.min(count, room),
      );
    }
  });

  it('spills a long heading at 2000, where an answer would have had 4096', async () => {
    // What being an `entry` costs, and a contract for whoever writes the
    // heading. An answer's text folds into the embed description and gets 4096
    // characters; an entry's stays in the message content and gets 2000. Past
    // that it chunks into follow-ups — and a follow-up on a carousel is a fresh
    // message under the card after every single turn.
    const rendered = await renderReply(
      page({ text: 'word '.repeat(500).trim() }),
      caps,
      store(),
    );
    expect(rendered.primary.content.length).toBeLessThanOrEqual(
      DISCORD_TEXT_LIMITS.message,
    );
    expect(rendered.followUps.length).toBeGreaterThan(0);
  });

  it('never spills the CARD, however wordy one entry gets', async () => {
    // The other half of that contract, and the reason it is about the heading
    // alone: a single card is CLIPPED to fit rather than dealt across messages,
    // so `trimToTotal` absorbs even a card built far past the 6000-character
    // message budget. A page can only ever grow a sibling through its text.
    const rendered = await renderReply(
      page({
        card: {
          title: 'Frieren',
          role: 'entry',
          fields: Array.from({ length: 25 }, (_, i) => ({
            label: `Field ${i}`,
            value: 'x'.repeat(DISCORD_TEXT_LIMITS.fieldValue),
          })),
        },
      }),
      caps,
      store(),
    );
    expect(rendered.primary.embeds).toHaveLength(1);
    expect(rendered.followUps).toEqual([]);
    expect(size(rendered.primary.embeds)).toBeLessThanOrEqual(6000);
  });
});

describe('renderReply — buttons', () => {
  it('maps every style, and gives a URL button no custom id', async () => {
    const reply: Reply = {
      text: 'Connect first',
      actions: [
        button('Go', 'primary'),
        button('Wait', 'secondary'),
        button('Disconnect', 'danger'),
        {
          label: 'Connect Pendi',
          style: 'primary',
          url: 'https://pendi.io/link/abc',
          textFallback: 'Connect Pendi: https://pendi.io/link/abc',
        },
      ],
    };
    const rendered = await renderReply(reply, caps, store());
    const row = rendered.primary.components[0];
    expect(row?.type).toBe(ComponentType.ActionRow);
    const buttons = row?.components as {
      style: number;
      custom_id?: string;
      url?: string;
    }[];
    expect(buttons.map((b) => b.style)).toEqual([
      ButtonStyle.Primary,
      ButtonStyle.Secondary,
      ButtonStyle.Danger,
      ButtonStyle.Link,
    ]);
    // A link carries no custom id and never comes back to us.
    expect(buttons[3]?.custom_id).toBeUndefined();
    expect(buttons[3]?.url).toBe('https://pendi.io/link/abc');
    expect(decodeAction(buttons[0]?.custom_id ?? '')).toEqual({
      kind: 'pomodoro.ctl',
      op: 'stop',
    });
  });

  it('breaks buttons into rows of five and never exceeds five rows', async () => {
    const actions = Array.from({ length: 40 }, (_, i) => button(`b${i}`));
    const rendered = await renderReply(
      { text: 'Lots', actions },
      caps,
      store(),
    );

    expect(rendered.primary.components.length).toBeLessThanOrEqual(
      DISCORD_LAYOUT.actionRows,
    );
    for (const row of rendered.primary.components) {
      expect(row.components.length).toBeLessThanOrEqual(
        DISCORD_LAYOUT.buttonsPerRow,
      );
    }
    // Nothing is dropped: `degrade` moved the overflow into follow-ups.
    const drawn =
      rendered.primary.components.reduce((n, r) => n + r.components.length, 0) +
      rendered.followUps.reduce(
        (n, m) => n + m.components.reduce((k, r) => k + r.components.length, 0),
        0,
      );
    expect(drawn).toBe(40);
  });

  it('fits a select AND a full button set inside five rows', async () => {
    const reply: Reply = {
      text: 'Pick one',
      actions: Array.from({ length: MAX_BUTTONS }, (_, i) => button(`b${i}`)),
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    expect(rendered.primary.components).toHaveLength(DISCORD_LAYOUT.actionRows);
    expect(rendered.primary.components[0]?.components[0]?.type).toBe(
      ComponentType.StringSelect,
    );
  });
});

describe('renderReply — select menus', () => {
  it('puts the action on the OPTION, and a marker on the menu', async () => {
    const reply: Reply = {
      text: 'Which one?',
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            description: 'from the corner shop',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    const menu = rendered.primary.components[0]?.components[0] as {
      type: number;
      custom_id: string;
      placeholder: string;
      options: { label: string; value: string; description?: string }[];
    };
    expect(menu.type).toBe(ComponentType.StringSelect);
    expect(menu.custom_id).toBe(CHOICE_MENU_ID);
    expect(menu.placeholder).toBe('Pick a to-do');
    expect(menu.options[0]?.description).toBe('from the corner shop');
    // One menu, many actions: the routing is the value.
    expect(decodeAction(menu.options[0]?.value ?? '')).toEqual({
      kind: 'todo.done',
      todoId: 'todo:1',
    });
  });
});

describe('renderModal', () => {
  const form: Reply = {
    text: 'How much?',
    form: {
      title: 'Log progress',
      fields: [
        { key: 'amount', label: 'How much', kind: 'number' },
        { key: 'note', label: 'A note', kind: 'text', required: false },
      ],
    },
  };

  it('identifies the modal by the action that drew it', async () => {
    const modal = renderModal(form, '1|progress.pick|pursuit|p1|');
    expect(modal?.custom_id).toBe('1|progress.pick|pursuit|p1|');
    expect(modal?.title).toBe('Log progress');
    expect(modal?.components).toHaveLength(2);
  });

  it('draws a number as a short text input that says so', () => {
    const modal = renderModal(form, 'id');
    const first = modal?.components[0] as {
      components: { style: number; required: boolean; placeholder?: string }[];
    };
    expect(first.components[0]?.style).toBe(TextInputStyle.Short);
    expect(first.components[0]?.required).toBe(true);
    expect(first.components[0]?.placeholder).toBe('A number');
    const second = modal?.components[1] as {
      components: { required: boolean }[];
    };
    expect(second.components[0]?.required).toBe(false);
  });

  it('is nothing at all for a reply with no form', () => {
    expect(renderModal({ text: 'hi' }, 'id')).toBeUndefined();
  });

  it('stays silent about a message when the caller can open a modal', async () => {
    const rendered = await renderReply(form, caps, store(), {
      modalId: 'action-id',
    });
    expect(rendered.modal).toBeDefined();
    // The form is still a form: it was NOT folded into the text, because it is
    // about to be drawn properly.
    expect(rendered.primary.content).toBe('How much?');
  });

  it('folds a form nobody can open into the CORE the wording', async () => {
    // No modal id means the interaction is already acknowledged, so the ask has
    // to survive as words. The sentence comes from bot-core's own `degrade`, so
    // it is the same one every text-only surface shows.
    const asMessage = await renderReply(form, caps, store());
    expect(asMessage.modal).toBeUndefined();
    expect(asMessage.primary.content).toContain('How much?');
    expect(asMessage.primary.content).toContain(
      'Log progress — tell me: How much, A note (optional)',
    );
  });

  it('adds the caller note naming the doors that work', async () => {
    const asMessage = await renderReply(form, caps, store(), {
      formNote: 'Or pass amount: on the command.',
    });
    expect(asMessage.primary.content).toContain(
      'Or pass amount: on the command.',
    );
  });

  it('does not fold a select menu away while folding a form', async () => {
    // The fold runs on a reply carrying only the text and the form, precisely
    // so a select — which Discord draws perfectly well — survives it.
    const withBoth: Reply = {
      ...form,
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(withBoth, caps, store());
    expect(rendered.primary.components[0]?.components[0]?.type).toBe(
      ComponentType.StringSelect,
    );
  });
});
