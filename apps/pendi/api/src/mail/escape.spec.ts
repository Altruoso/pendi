import { escapeHtml, headerLine } from './escape';
import { emailHtml } from './templates';

// A display name is free text, and every account email interpolates it into a
// markup string. These pin the property that the string cannot become markup —
// not the particular characters today's implementation happens to replace.

/** What someone types into "Your name" to try it on. */
const PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror="alert(1)">',
  '</p><a href="https://evil.example">Reset here</a><p>',
  '\'"><svg onload=alert(1)>',
  'Sam & Robin <sam@example.com>',
];

/** The characters that can END an attribute or a tag; none may survive. */
const CAN_ESCAPE_MARKUP = /[<>"']/;

describe('escapeHtml', () => {
  it.each(PAYLOADS)('leaves no markup-capable character in %p', (payload) => {
    expect(escapeHtml(payload)).not.toMatch(CAN_ESCAPE_MARKUP);
  });

  it('escapes the ampersand first, so an entity cannot be smuggled in', () => {
    expect(escapeHtml('&lt;script&gt;')).toBe('&amp;lt;script&amp;gt;');
  });

  it('leaves text with nothing to escape exactly as it was', () => {
    expect(escapeHtml('Ana María O’Donnell 田中')).toBe(
      'Ana María O’Donnell 田中',
    );
  });
});

describe('headerLine', () => {
  it('folds a newline away, so a subject cannot grow headers of its own', () => {
    const subject = headerLine(
      'Pendi reminder: pay rent\r\nBcc: everyone@example.com',
    );
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe('Pendi reminder: pay rent Bcc: everyone@example.com');
  });

  it('bounds the line', () => {
    expect(headerLine('x'.repeat(500))).toHaveLength(120);
  });
});

describe('emailHtml', () => {
  const CTA = {
    url: 'https://pendi.io/verify?t=abc&x=1',
    label: 'Verify email',
  };
  /** Every tag the string opens or closes, attributes included. */
  const tags = (html: string): string[] =>
    html.match(/<\/?[a-z][^>]*>/gi) ?? [];

  it.each(PAYLOADS)('renders %p as text, never as markup', (payload) => {
    // The property: what the shell draws does not depend on what the name says.
    // Any tag or attribute the payload manages to open shows up as a difference
    // against the same email addressed to somebody with a quiet name.
    expect(
      tags(emailHtml('Welcome to Pendi', `Hi ${payload}, confirm.`, CTA)),
    ).toEqual(tags(emailHtml('Welcome to Pendi', 'Hi Sam, confirm.', CTA)));
  });

  it('still says the name, escaped', () => {
    expect(
      emailHtml('Welcome to Pendi', 'Hi <b>Sam</b>, confirm.', CTA),
    ).toContain('Hi &lt;b&gt;Sam&lt;/b&gt;, confirm.');
  });

  it('escapes the CTA url as an attribute value without breaking it', () => {
    const html = emailHtml('Reset your password', 'Hi Sam, tap below.', {
      url: 'https://pendi.io/reset?token=a"b&callbackURL=/login',
      label: 'Reset password',
    });
    expect(html).toContain(
      'href="https://pendi.io/reset?token=a&quot;b&amp;callbackURL=/login"',
    );
  });
});
