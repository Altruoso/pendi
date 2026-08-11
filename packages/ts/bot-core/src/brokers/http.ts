// The first-party broker: the one that holds the deployment's service secret.
//
// This speaks the three service routes and nothing else (docs/BOT.md
// § "Service auth"). That shortness is the security argument, not an
// implementation detail: nothing reachable from here can enumerate identities,
// resolve a person, or read anybody's data. The secret buys the ability to ASK
// for a session for an identity that has ALREADY approved, and buys it only
// from inside your own network — the routes should be firewalled at the proxy.
//
// The secret enters this factory and never leaves it. It is not on the context,
// not on the client, not in a reply. `PendiClient` deliberately has no methods
// for these routes, so that a secret can never end up one careless import away
// from a browser bundle; this file is the counterpart of that decision.

import { PendiClient } from "@pendi/client";
import type { ChatPlatformKind } from "@pendi/types";
import type { LinkResolution, TokenBroker } from "../ports";

export interface HttpTokenBrokerOptions {
  /** The Pendi API root — the same base a `PendiClient` takes, e.g.
   *  `https://pendi.example/api`. */
  apiBaseUrl: string;
  /** `INTEGRATION_SERVICE_SECRET`, sent as `x-integration-secret`. */
  serviceSecret: string;
  fetch?: typeof fetch;
  /** What the approval page shows beside the request, so the person can see
   *  WHICH account is asking. Given the platform identity, return a display
   *  name — the adapter knows the handle, this package doesn't. */
  label?: (
    platform: ChatPlatformKind,
    platformUserId: string,
  ) => string | undefined;
}

/**
 * Build the service-secret broker.
 *
 * `resolve` is a status check followed by a mint, in that order and not the
 * other way round. Minting first would work and would be worse: a mint stamps
 * `lastUsedAt`, which is the audit line Settings shows as "last acted for you
 * 4 minutes ago". Stamping it for somebody who has not linked — or on a
 * command that is about to be refused — makes that line a lie.
 */
export function createHttpTokenBroker(
  opts: HttpTokenBrokerOptions,
): TokenBroker {
  const base = opts.apiBaseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? globalThis.fetch;

  async function service(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("x-integration-secret", opts.serviceSecret);
    headers.set("accept", "application/json");
    return doFetch(`${base}${path}`, { ...init, headers });
  }

  async function serviceJson(
    path: string,
    init: RequestInit,
  ): Promise<unknown> {
    const res = await service(path, init);
    if (!res.ok) {
      // A 404 here is worth naming: with the secret unset the routes do not
      // exist at all (they 404 rather than 401, so a deployment cannot be
      // probed for whether a bot is configured). An operator seeing this has
      // almost always forgotten INTEGRATION_SERVICE_SECRET on the API side.
      throw new Error(
        res.status === 404
          ? `Pendi service route ${path} answered 404 — is INTEGRATION_SERVICE_SECRET set on the API?`
          : `Pendi service route ${path} answered ${res.status} ${res.statusText}`,
      );
    }
    const text = await res.text();
    return text.trim() ? JSON.parse(text) : null;
  }

  async function startLink(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<{ approveUrl: string }> {
    const label = opts.label?.(platform, platformUserId);
    const body = await serviceJson("/integrations/service/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        platform,
        platformUserId,
        ...(label ? { label } : {}),
      }),
    });
    return body as { approveUrl: string };
  }

  return {
    async resolve(platform, platformUserId): Promise<LinkResolution> {
      const q = `platform=${encodeURIComponent(platform)}&platformUserId=${encodeURIComponent(platformUserId)}`;
      const status = (await serviceJson(`/integrations/service/link?${q}`, {
        method: "GET",
      })) as { linked?: boolean } | null;

      if (!status?.linked) {
        const { approveUrl } = await startLink(platform, platformUserId);
        return { linked: false, linkUrl: approveUrl };
      }

      const minted = (await serviceJson("/integrations/service/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform, platformUserId }),
      })) as {
        token: string;
        expiresAt: string;
        userId: string;
        timezone?: string;
      };

      return {
        linked: true,
        token: minted.token,
        expiresAt: minted.expiresAt,
        pendiUserId: minted.userId,
        ...(minted.timezone ? { timezone: minted.timezone } : {}),
      };
    },

    /**
     * Disconnect this identity.
     *
     * There is no service route for this, and there should not be: revocation
     * is the PERSON's, and the secret must never be able to sever somebody's
     * link on its own. So we do it the way the person would — mint their
     * session, find the link for this platform identity among their own links,
     * and delete it as them. Every step is a route they could have driven from
     * Settings.
     */
    async unlink(platform, platformUserId): Promise<void> {
      const res = await this.resolve(platform, platformUserId);
      if (!res.linked) return; // already disconnected — the wanted state
      const api = new PendiClient({
        baseUrl: base,
        token: res.token,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      });
      const links = await api.listIntegrations();
      const mine = links.find(
        (l) => l.platform === platform && l.platformUserId === platformUserId,
      );
      if (mine) await api.deleteIntegrationLink(mine.id);
    },
  };
}
