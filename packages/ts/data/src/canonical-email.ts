/**
 * Canonicalize an email into a STABLE identity for the trial ledger, so a user
 * can't mint a fresh free trial by aliasing their own address. It folds together
 * the variants a mail provider already treats as one inbox:
 *   - trims + lowercases,
 *   - drops a `+tag` suffix on the local part (every major provider aliases these),
 *   - strips dots and normalizes googlemail → gmail for Gmail (Gmail ignores dots).
 *
 * It is intentionally conservative: it never rewrites the local part of a
 * non-Gmail address beyond the `+tag` strip, so two genuinely different people on
 * a dotted provider are never collapsed. Used only as the ledger key — never for
 * display, delivery, or auth (those keep the user's real, stored address).
 */
export function canonicalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0) return e; // malformed → best-effort lowercase, still a stable key
  let local = e.slice(0, at);
  const domain = e.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus >= 0) local = local.slice(0, plus); // strip +tag on ALL providers
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replace(/\./g, ""); // Gmail: dots are insignificant
    return `${local}@gmail.com`; // fold googlemail.com into gmail.com
  }
  return `${local}@${domain}`;
}
