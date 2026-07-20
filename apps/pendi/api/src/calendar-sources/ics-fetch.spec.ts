import {
  IcsFetchError,
  isBlockedAddress,
  normalizeCalendarUrl,
} from './ics-fetch';

describe('normalizeCalendarUrl', () => {
  it('rewrites webcal to https', () => {
    expect(normalizeCalendarUrl('webcal://cal.example.com/x.ics')).toBe(
      'https://cal.example.com/x.ics',
    );
    expect(normalizeCalendarUrl('WEBCALS://cal.example.com/x.ics')).toBe(
      'https://cal.example.com/x.ics',
    );
  });

  it('accepts http and https', () => {
    expect(normalizeCalendarUrl('https://a.example.com/c.ics')).toBe(
      'https://a.example.com/c.ics',
    );
    expect(normalizeCalendarUrl('http://a.example.com/c.ics')).toBe(
      'http://a.example.com/c.ics',
    );
  });

  it.each([
    'file:///etc/passwd',
    'gopher://a.example.com/1',
    'data:text/calendar,BEGIN:VCALENDAR',
    'ftp://a.example.com/c.ics',
    'jar:http://a.example.com/!/c.ics',
  ])('rejects %s', (bad) => {
    expect(() => normalizeCalendarUrl(bad)).toThrow(IcsFetchError);
  });

  it('rejects blank and unparseable input', () => {
    expect(() => normalizeCalendarUrl('   ')).toThrow(IcsFetchError);
    expect(() => normalizeCalendarUrl('not a url')).toThrow(IcsFetchError);
  });
});

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '127.1.2.3',
    '0.0.0.0',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata — the reason this file exists
    '169.254.1.1',
    '100.64.0.1', // CGNAT
    '192.0.0.1',
    '198.18.0.1',
    '224.0.0.1', // multicast
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '64:ff9b::7f00:1', // NAT64
  ])('blocks %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '2606:4700::1111',
  ])('allows %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it('blocks anything that is not an IP at all', () => {
    expect(isBlockedAddress('example.com')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });

  it('blocks 172.16/12 without over-blocking its neighbours', () => {
    expect(isBlockedAddress('172.15.0.1')).toBe(false);
    expect(isBlockedAddress('172.32.0.1')).toBe(false);
  });
});
