import { ExpiringSet } from './expiring-set';

const MINUTE = 60_000;

describe('ExpiringSet — the window', () => {
  it('remembers a key inside the window and forgets it after', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    set.add('tag', 0);
    expect(set.has('tag', 5 * MINUTE)).toBe(true);
    // Exactly at the boundary the entry has lapsed: `expiresAt > now` is the
    // test, so a key added at 0 with a ten-minute window is gone at ten.
    expect(set.has('tag', 10 * MINUTE)).toBe(false);
  });

  it('never claims a key it was never given', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    expect(set.has('nope')).toBe(false);
  });

  it('drops a lapsed key as it is read, so a set nobody adds to empties', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    set.add('tag', 0);
    expect(set.size).toBe(1);
    set.has('tag', 11 * MINUTE);
    expect(set.size).toBe(0);
  });

  it('refreshes a key that is added again', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    set.add('tag', 0);
    set.add('tag', 9 * MINUTE);
    // Would have lapsed at 10 on the first add; the second moved it to 19.
    expect(set.has('tag', 15 * MINUTE)).toBe(true);
    expect(set.size).toBe(1);
  });
});

describe('ExpiringSet — giving a key back', () => {
  it('forgets a key before its window is up', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    set.add('tag', 0);
    set.delete('tag');
    expect(set.has('tag', MINUTE)).toBe(false);
    expect(set.size).toBe(0);
  });

  it('shrugs at a key it never held', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    expect(() => set.delete('nope')).not.toThrow();
    expect(set.size).toBe(0);
  });

  it('frees the key for a later claim', () => {
    const set = new ExpiringSet(10 * MINUTE, 100);
    set.add('tag', 0);
    set.delete('tag');
    set.add('tag', MINUTE);
    expect(set.has('tag', 2 * MINUTE)).toBe(true);
  });
});

describe('ExpiringSet — the ceiling', () => {
  it('never grows past its cap, even when nothing has expired', () => {
    const set = new ExpiringSet(10 * MINUTE, 3);
    for (let i = 0; i < 10; i++) set.add(`tag-${i}`, 0);
    expect(set.size).toBe(3);
  });

  it('evicts the oldest first, keeping the most recent', () => {
    const set = new ExpiringSet(10 * MINUTE, 3);
    set.add('a', 0);
    set.add('b', 0);
    set.add('c', 0);
    set.add('d', 0);
    expect(set.has('a', 0)).toBe(false);
    expect(set.has('b', 0)).toBe(true);
    expect(set.has('c', 0)).toBe(true);
    expect(set.has('d', 0)).toBe(true);
  });

  it('treats a refreshed key as the newest, not the oldest', () => {
    // The bug this guards: `Map.set` on an existing key keeps its ORIGINAL
    // insertion position, so a key re-added a moment ago would be the first one
    // evicted — which is exactly backwards.
    const set = new ExpiringSet(10 * MINUTE, 3);
    set.add('a', 0);
    set.add('b', 0);
    set.add('c', 0);
    set.add('a', MINUTE);
    set.add('d', MINUTE);
    expect(set.has('a', MINUTE)).toBe(true);
    expect(set.has('b', MINUTE)).toBe(false);
  });

  it('sweeps expired entries before evicting live ones', () => {
    const set = new ExpiringSet(10 * MINUTE, 3);
    set.add('old-1', 0);
    set.add('old-2', 0);
    set.add('fresh', 11 * MINUTE);
    // Both `old-*` lapsed by 11 minutes, so the set holds one entry, not three.
    expect(set.size).toBe(1);
    expect(set.has('fresh', 11 * MINUTE)).toBe(true);
  });
});
