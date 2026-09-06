import { escapeHtml } from './escape';

/**
 * The transactional shell every account email is drawn in: a heading, a lede, a
 * button, and the line that tells someone who did not ask for it to ignore it.
 *
 * Every hole is escaped HERE rather than at the call sites, because `intro`
 * carries the account's display name and a caller that forgets is a caller that
 * ships `<img src=x onerror=…>` to whatever the recipient reads mail in.
 */
export function emailHtml(
  heading: string,
  intro: string,
  cta: { url: string; label: string },
): string {
  return `<div style="font-family: 'Inter', system-ui, sans-serif; max-width: 480px; margin: 0 auto; color: #2a2620;">
    <h1 style="font-size: 20px;">${escapeHtml(heading)}</h1>
    <p style="color: #6b645a; line-height: 1.6;">${escapeHtml(intro)}</p>
    <p style="margin: 24px 0;">
      <a href="${escapeHtml(cta.url)}" style="background: #d98a3d; color: #fff; padding: 10px 18px; border-radius: 10px; text-decoration: none;">${escapeHtml(cta.label)}</a>
    </p>
    <p style="color: #9a9186; font-size: 13px;">If you didn't request this, you can safely ignore this email.</p>
  </div>`;
}
