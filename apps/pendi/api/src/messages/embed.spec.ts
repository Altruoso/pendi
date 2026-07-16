import { resolveVideoEmbed, isPublicIp } from './embed.service';

/**
 * The embed provider rules and the SSRF guard are the load-bearing, pure parts
 * of link previews — the rest is a network fetch + cache. These are hermetic.
 */
describe('resolveVideoEmbed (provider rules)', () => {
  it.each([
    [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    ['https://vimeo.com/123456789', 'https://player.vimeo.com/video/123456789'],
    [
      'https://www.dailymotion.com/video/x8abcd',
      'https://www.dailymotion.com/embed/video/x8abcd',
    ],
    ['https://streamable.com/abcd12', 'https://streamable.com/e/abcd12'],
    [
      'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
      'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT',
    ],
  ])('%s → %s', (input, expected) => {
    expect(resolveVideoEmbed(input)).toBe(expected);
  });

  it('passes the host through for Twitch (parent= requirement)', () => {
    expect(
      resolveVideoEmbed('https://clips.twitch.tv/FunnyClip', 'pendi.io'),
    ).toBe('https://clips.twitch.tv/embed?clip=FunnyClip&parent=pendi.io');
  });

  it('returns undefined for a non-video link', () => {
    expect(
      resolveVideoEmbed('https://example.com/article/123'),
    ).toBeUndefined();
  });
});

describe('isPublicIp (SSRF guard)', () => {
  it('rejects private / loopback / link-local / metadata / ULA', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.10',
      '172.16.5.4',
      '172.31.255.255',
      '169.254.169.254', // cloud metadata
      '100.64.0.1', // CGNAT
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      // IPv4-mapped / embedded IPv6 forms must decode to the inner v4 + reject
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1', // hex form of 127.0.0.1
      '::127.0.0.1',
      '2002:a9fe:a9fe::', // 6to4 wrapping 169.254.169.254
      '64:ff9b::a9fe:a9fe', // NAT64 wrapping 169.254.169.254
    ]) {
      expect(isPublicIp(ip)).toBe(false);
    }
  });

  it('allows genuinely public addresses', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '142.250.72.14',
      '2606:4700::1111',
    ]) {
      expect(isPublicIp(ip)).toBe(true);
    }
  });
});
