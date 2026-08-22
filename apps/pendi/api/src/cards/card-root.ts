import type { Request } from 'express';
import { apiRootFrom } from '../calendar/calendar-feed.service';

/** The path the mint route hangs off — see {@link apiRootFrom}. */
export const CARDS_ROOT = '/cards';

/**
 * Where a card's picture will be reachable FROM THE INTERNET.
 *
 * ── Why the request cannot answer this one ──────────────────────────────────
 *
 * Every other minted URL in this API is handed to somebody's browser, which
 * reached us on the name it will use again — so deriving the origin from the
 * request is not a guess, it is the most accurate answer available, and
 * {@link apiRootFrom} is right to prefer it.
 *
 * A card image is the exception, and the reason is who asks for it. The chat
 * bot mints on a person's behalf from inside the private network
 * (`PENDI_API_URL=http://api:3000/api`), so the Host it presents is a service
 * name with no meaning outside the compose network. The URL then goes straight
 * into a Discord embed, where the fetch is performed by Discord's image proxy —
 * a stranger on the public internet, which cannot resolve `api:3000`. The
 * result is a card that mints successfully, returns 201, and renders as a
 * broken image for everyone.
 *
 * So a card link is taken from configuration when there is any, and falls back
 * to the request otherwise. `PUBLIC_API_URL` is the variable the clients are
 * already built against — ".env.example": *the API origin the clients target …
 * includes the /api prefix* — which makes it the deployment's existing answer
 * to "what is this API called from outside", rather than a second name for the
 * same thing that can drift from the first.
 *
 * Unset, nothing changes: a deployment that has never needed the distinction
 * keeps the request-derived behaviour, which is correct whenever the caller
 * reached us the way the reader will.
 */
export function cardRootFrom(
  req: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  // Trimmed, because an operator who pastes a trailing slash should not get a
  // double one in every card link they then cannot explain.
  const configured = env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  return configured || apiRootFrom(req, CARDS_ROOT);
}
