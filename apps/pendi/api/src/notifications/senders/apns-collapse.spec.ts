import { collapseId } from './apns.sender';

/** The shape that broke it: `dm:` + two 32-character user ids = 68 bytes. */
const dmId = (a: string, b: string) => `dm:${[a, b].sort().join(':')}`;
const uid = (seed: string) => seed.repeat(32).slice(0, 32);

describe('collapseId', () => {
  it('passes a short key through untouched', () => {
    expect(collapseId('circle-abc')).toBe('circle-abc');
  });

  it('passes a key of exactly 64 bytes through untouched', () => {
    const exact = 'x'.repeat(64);
    expect(collapseId(exact)).toBe(exact);
  });

  it('hashes at 65 bytes', () => {
    const over = 'x'.repeat(65);
    expect(collapseId(over)).not.toBe(over);
  });

  // The live failure: every DM push came back InvalidCollapseId.
  it('brings a real DM conversation id under the APNs limit', () => {
    const id = dmId(
      'kCi4ZYGVvlJcd0dItXzgsIgNOvLWDA00',
      'uyzkUf2YMkBWiZXbajTWytoJjsEJxuzi',
    );
    expect(Buffer.byteLength(id)).toBe(68);
    expect(Buffer.byteLength(collapseId(id))).toBeLessThanOrEqual(64);
  });

  // Why hashing and not truncation: these agree on their first 64 bytes, so a
  // truncating fix would collapse one conversation's notifications onto another's.
  it('keeps conversations sharing a first participant distinct', () => {
    const shared = uid('a');
    const one = dmId(shared, `${'b'.repeat(31)}1`);
    const two = dmId(shared, `${'b'.repeat(31)}2`);
    expect(one.slice(0, 64)).toBe(two.slice(0, 64));
    expect(collapseId(one)).not.toBe(collapseId(two));
  });

  it('is stable, so a repeat send collapses onto the first', () => {
    const id = dmId(uid('a'), uid('b'));
    expect(collapseId(id)).toBe(collapseId(id));
  });

  // Byte length, not character count — a multi-byte key can pass a length check
  // and still be rejected by APNs.
  it('measures bytes rather than characters', () => {
    const emoji = '🙂'.repeat(17); // 17 chars, 68 bytes
    expect(emoji.length).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(emoji)).toBeGreaterThan(64);
    expect(Buffer.byteLength(collapseId(emoji))).toBeLessThanOrEqual(64);
  });
});
