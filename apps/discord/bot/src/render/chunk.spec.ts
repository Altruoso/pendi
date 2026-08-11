import { chunkText, chunkWithHead, cutAtBoundary } from './chunk';

/** Every non-whitespace character survives, once, in order. This is the
 *  property that actually matters: a chunker that eats the last word of every
 *  message is invisible until somebody reads carefully. */
function assertLossless(text: string, chunks: string[]): void {
  const strip = (s: string) => s.replace(/\s+/g, '');
  expect(chunks.join('').replace(/\s+/g, '')).toBe(strip(text));
}

describe('chunkText', () => {
  it('leaves text that fits alone', () => {
    expect(chunkText('Short and sweet.', 100)).toEqual(['Short and sweet.']);
  });

  it('returns nothing for empty or blank text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n  ')).toEqual([]);
  });

  it('prefers a paragraph break over a line or a sentence', () => {
    const text = 'One. Two.\nThree.\n\nFour. Five.';
    const chunks = chunkText(text, 24);
    expect(chunks[0]).toBe('One. Two.\nThree.');
    expect(chunks[1]).toBe('Four. Five.');
    assertLossless(text, chunks);
  });

  it('falls back to a line break when no paragraph fits', () => {
    const text = 'aaaa bbbb\ncccc dddd eeee';
    const chunks = chunkText(text, 12);
    expect(chunks[0]).toBe('aaaa bbbb');
    assertLossless(text, chunks);
  });

  it('cuts after a sentence, including its closing quote', () => {
    const text = 'He said "stop." Then everybody stopped for a while.';
    const chunks = chunkText(text, 20);
    expect(chunks[0]).toBe('He said "stop."');
    assertLossless(text, chunks);
  });

  it('falls back to a space, then to a hard cut', () => {
    expect(chunkText('alpha beta gamma', 11)).toEqual(['alpha beta', 'gamma']);
    // No whitespace anywhere: the limit is the only boundary there is.
    const solid = 'x'.repeat(25);
    const chunks = chunkText(solid, 10);
    expect(chunks).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
    assertLossless(solid, chunks);
  });

  it('never exceeds the limit, over many shapes', () => {
    const words = ['alpha', 'beta.', 'gamma\n', 'delta\n\n', 'epsilon!', 'z'];
    for (let seed = 1; seed <= 40; seed++) {
      let text = '';
      for (let i = 0; i < seed * 3; i++) {
        text += `${words[(seed * i) % words.length]} `;
      }
      const limit = 20 + (seed % 60);
      const chunks = chunkText(text, limit);
      for (const chunk of chunks)
        expect(chunk.length).toBeLessThanOrEqual(limit);
      assertLossless(text, chunks);
    }
  });

  it('closes a code fence a cut fell inside, and reopens it', () => {
    const text = `Here you go:\n\n\`\`\`\n${'line\n'.repeat(20)}\`\`\`\n`;
    const chunks = chunkText(text, 60);
    expect(chunks.length).toBeGreaterThan(1);
    // Every chunk has balanced fences, so none of them renders as half a block.
    for (const chunk of chunks) {
      expect((chunk.split('```').length - 1) % 2).toBe(0);
    }
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(60);
  });
});

describe('cutAtBoundary', () => {
  it('reports null when the text already fits', () => {
    expect(cutAtBoundary('short', 10)).toBeNull();
  });

  it('reports the RAW characters consumed, whitespace included', () => {
    const text = 'alpha beta gamma';
    const cut = cutAtBoundary(text, 11);
    expect(cut).not.toBeNull();
    // "alpha beta" trimmed, but "alpha beta " consumed — the space belongs to
    // the seam, and a caller tracking a prefix needs to know it went.
    expect(cut?.head).toBe('alpha beta');
    expect(cut?.consumed).toBe(11);
    expect(text.slice(0, cut?.consumed)).toBe('alpha beta ');
  });

  it('always consumes at least one character', () => {
    const cut = cutAtBoundary('xxxx', 1);
    expect(cut?.consumed).toBeGreaterThanOrEqual(1);
  });
});

describe('chunkWithHead', () => {
  it('cuts the head at its own budget and the rest at the other', () => {
    // The whole point: an embed description and a message answer to different
    // ceilings, so one call cannot be `chunkText` with a single limit.
    const text = 'word '.repeat(400).trim();
    const { head, rest } = chunkWithHead(text, 1000, 200);
    expect(head.length).toBeGreaterThan(200);
    expect(head.length).toBeLessThanOrEqual(1000);
    for (const piece of rest) expect(piece.length).toBeLessThanOrEqual(200);
    expect([head, ...rest].join('').replace(/\s+/g, '')).toBe(
      text.replace(/\s+/g, ''),
    );
  });

  it('keeps the whole text as the head when it fits', () => {
    expect(chunkWithHead('short', 1000)).toEqual({ head: 'short', rest: [] });
  });

  it('is nothing at all for text with nothing in it', () => {
    expect(chunkWithHead('   ', 1000)).toEqual({ head: '', rest: [] });
  });

  it('repairs a fence across the seam, leaving every piece balanced', () => {
    const text = `${'a '.repeat(100)}\`\`\`\n${'code\n'.repeat(40)}\`\`\``;
    const { head, rest } = chunkWithHead(text, 220, 100);
    expect(head.endsWith('```')).toBe(true);
    expect(rest[0]?.startsWith('```')).toBe(true);
    // An odd count is a fence left hanging — the failure this guards against.
    for (const piece of [head, ...rest]) {
      expect((piece.split('```').length - 1) % 2).toBe(0);
    }
  });

  it('refuses a limit that cannot make progress', () => {
    expect(() => chunkWithHead('x', 0)).toThrow(RangeError);
    expect(() => chunkWithHead('x', 10, 0)).toThrow(RangeError);
  });
});
