import type { Request } from 'express';
import { apiRootFrom } from '../calendar/calendar-feed.service';

export const CARDS_ROOT = '/cards';

/**
 * Where a card's picture will be reachable FROM THE INTERNET — configuration
 * first, and only then the request.
 *
 * **The one minted URL {@link apiRootFrom} cannot answer.** Every other one is
 * handed to the browser that just reached us, so the request IS the most
 * accurate origin. A card link is not: the chat bot mints it from inside the
 * private network, so the Host it presents is a service name, and the URL then
 * goes into an embed fetched by a proxy on the public internet. The card mints,
 * returns 201, and renders broken for everyone.
 *
 * Unset, nothing changes — a deployment whose callers reach us the way readers
 * will keeps the request-derived behaviour.
 */
export function cardRootFrom(
  req: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  // An operator who pastes a trailing slash should not get a double one in
  // every card link they then cannot explain.
  const configured = env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  return configured || apiRootFrom(req, CARDS_ROOT);
}
