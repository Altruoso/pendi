// Linking a chat-platform account to a Pendi account: the approval handshake,
// the link it leaves behind, and the short-lived sessions a bot exchanges that
// link for. The flow and its security posture are documented in docs/BOT.md.

import { z } from "zod";

/**
 * Which chat platform an integration speaks to.
 *
 * This models the chat-platform AXIS, never one vendor: adding Slack, Telegram
 * or Matrix is a NEW VALUE here plus one adapter, and never a schema change
 * (the provider-agnostic rule in AI.md). Every row, DTO, index and route below
 * keys off this enum, so nothing outside an adapter ever names a brand.
 */
export const ChatPlatformKind = z.enum(["discord"]);
export type ChatPlatformKind = z.infer<typeof ChatPlatformKind>;

/**
 * One approved connection between a platform account and a Pendi account.
 *
 * The identity pair (`platform`, `platformUserId`) is UNIQUE across the
 * deployment: one platform account speaks for exactly one Pendi account, so a
 * bot can resolve "who is this person" without asking. Approving the same
 * platform account onto a second Pendi account MOVES the link rather than
 * duplicating it — the displaced account simply stops being reachable from that
 * platform (`IntegrationLinkRepository.upsertLink` reports who was displaced).
 *
 * Like `Todo` (todos.ts) and the rest of the user-owned wire shapes, this
 * carries NO `user` field: ownership is the server's business, and the stored
 * row adds it.
 */
export const IntegrationLink = z.object({
  id: z.string(),
  platform: ChatPlatformKind,
  /** The platform's OWN id for the account (a Discord snowflake, …). Opaque
   *  here, and deliberately not a handle: display names change hands, ids
   *  don't, so the link survives a rename. */
  platformUserId: z.string().min(1).max(64),
  /** What Settings shows beside the link ("@sam on Discord"). ABSENT = nothing
   *  was captured at link time (the platform gave no display name, or the
   *  bot didn't send one); render the platform and the link's age instead. */
  label: z.string().max(80).optional(),
  /** The IANA zone the approval page observed in the browser, stored so a bot
   *  command lands on the right local day. ABSENT = the approval page captured
   *  none, and callers fall back to `profile.location.timezone`, then UTC. */
  timezone: z.string().max(64).optional(),
  createdAt: z.iso.datetime(),
  /** When a session was last minted against this link — the audit stamp that
   *  answers "is this bot still acting as me". ABSENT = no session has ever
   *  been minted, i.e. the link was approved and never used. */
  lastUsedAt: z.iso.datetime().optional(),
});
export type IntegrationLink = z.infer<typeof IntegrationLink>;

// ── The approval handshake ───────────────────────────────────────────────────
// A bot holding the service secret starts a link; the PERSON approves it in
// their own browser, signed in as themselves. The bot never sees a credential,
// and an unapproved code is worth nothing.

/** Bot → server: "this platform account wants to link". Answered with a URL the
 *  bot hands to the user; nothing is linked until they open it and approve. */
export const StartIntegrationLinkRequest = z.object({
  platform: ChatPlatformKind,
  platformUserId: z.string().min(1).max(64),
  /** A display name for the approval page and the resulting link's `label`, so
   *  the person can see WHICH account they are about to connect. */
  label: z.string().max(80).optional(),
});
export type StartIntegrationLinkRequest = z.infer<
  typeof StartIntegrationLinkRequest
>;

/** Server → bot: where to send the person, and when the offer lapses. The URL
 *  carries the one-time code; the server stores only its hash. */
export const StartIntegrationLinkResponse = z.object({
  approveUrl: z.string(),
  expiresAt: z.iso.datetime(),
});
export type StartIntegrationLinkResponse = z.infer<
  typeof StartIntegrationLinkResponse
>;

/**
 * What the approval page shows BEFORE anybody clicks approve.
 *
 * A person cannot consent to something they cannot see, so the page reads the
 * pending code first and names what is asking: which platform, and the display
 * label the bot sent. That is the whole payload — **no account data, no hint of
 * whose code it is, nothing about the Pendi side of the link** — because at the
 * moment of this read the code has been through nothing but a URL, and a URL
 * gets forwarded, logged and shoulder-surfed.
 *
 * An expired or already-consumed code is a plain 404. The page's answer to that
 * is to ask the person for a fresh link from the bot, never to explain what the
 * code used to be — a 404 that distinguishes "expired" from "never existed"
 * turns the endpoint into an oracle for guessing codes.
 */
export const IntegrationLinkRequestInfo = z.object({
  platform: ChatPlatformKind,
  label: z.string().max(80).optional(),
});
export type IntegrationLinkRequestInfo = z.infer<
  typeof IntegrationLinkRequestInfo
>;

/** Browser → server, as the signed-in user: "yes, that's me". Single-use — the
 *  code is consumed by the first approval, whether or not it succeeds. */
export const ApproveIntegrationLinkRequest = z.object({
  code: z.string().min(1),
  /** The browser's own IANA zone (`Intl.DateTimeFormat().resolvedOptions()`),
   *  captured here because it is the one moment a real browser is present.
   *  Optional so a caller without one can still approve — see
   *  {@link IntegrationLink.timezone} for what absent means downstream. */
  timezone: z.string().max(64).optional(),
  /**
   * "…and Pendi may message me here." The `NotificationPrefs.chatNudges` switch,
   * asked at the one moment a person is actually looking at the connection they
   * are making (docs/BOT.md § Nudges).
   *
   * **Turns the channel ON and never off.** `chatNudges` is one account-wide
   * switch qualifying every category, while this page is about one link — so a
   * `false` here means "don't switch it on for me", not "silence the channel I
   * already enabled from somewhere else". Absent and `false` are therefore the
   * same request, and the API only ever writes `true`.
   *
   * **This field is inert without two surfaces in `@pendi/app-core`, and
   * neither is optional.** The approval page has to put the question on the
   * consent card and send the answer, or the channel can never be switched on
   * at all; the Settings notification screen has to render `chatNudges` as its
   * own row, or somebody who says yes here has no way to ever say no — which
   * would make this an on-only switch on a channel that speaks first, the one
   * shape docs/BOT.md § Nudges refuses. The switch is named, global and
   * revocable THERE; the API is only the door that records the yes. Read this
   * as a contract with those surfaces, not as a description of this package.
   */
  chatNudges: z.boolean().optional(),
});
export type ApproveIntegrationLinkRequest = z.infer<
  typeof ApproveIntegrationLinkRequest
>;

/**
 * The BOT's poll, keyed by platform identity: has this account been linked yet?
 *
 * This answers `GET /integrations/service/link` — a service route, authed by the
 * shared secret and asked about an identity the bot already knows, because it is
 * the one that started the link. It is how a bot stops saying "I'm still waiting"
 * without minting a session it may not be entitled to.
 *
 * Deliberately two fields. `linked` is the only bit the bot acts on, and `label`
 * is the name IT supplied coming back — so a "you're all set, @sam" message can
 * be written. Nothing about the Pendi account reaches the bot here: not a user
 * id, not a display name, not whether some OTHER identity is linked to the same
 * person. A service caller learns the state of the link it asked for, and no
 * more.
 */
export const IntegrationLinkStatusResponse = z.object({
  linked: z.boolean(),
  label: z.string().max(80).optional(),
});
export type IntegrationLinkStatusResponse = z.infer<
  typeof IntegrationLinkStatusResponse
>;

// ── Minting a session ────────────────────────────────────────────────────────

/** Bot → server (service-authed): "give me a short-lived session for this
 *  platform account". Refused unless the identity resolves to a live link. */
export const MintIntegrationSessionRequest = z.object({
  platform: ChatPlatformKind,
  platformUserId: z.string().min(1).max(64),
});
export type MintIntegrationSessionRequest = z.infer<
  typeof MintIntegrationSessionRequest
>;

/** A bearer token scoped to the linked user, valid for minutes rather than
 *  days: the bot re-mints per burst of work instead of holding a session. */
export const MintIntegrationSessionResponse = z.object({
  token: z.string(),
  expiresAt: z.iso.datetime(),
  userId: z.string(),
  /** The link's stored zone, so the bot can bucket "today" without a round
   *  trip. ABSENT means the link carries none — see
   *  {@link IntegrationLink.timezone} for the fallback chain. */
  timezone: z.string().max(64).optional(),
});
export type MintIntegrationSessionResponse = z.infer<
  typeof MintIntegrationSessionResponse
>;

/**
 * Who a platform id belongs to — "the person I just tagged, is that someone I
 * can plan with?".
 *
 * **User-authed, never a service route.** It is called with the INVOKER's own
 * minted session — a linked person acting as themselves, exactly as they would
 * in the app — and answered only when the target has linked that platform
 * account AND has an accepted friendship with the caller. Anything else is a
 * miss that says nothing about whether the account exists.
 *
 * Both gates carry weight, because of what the route really does: it maps a
 * third-party handle to a person's real name. Behind the service secret, with no
 * friendship gate, that is a people-search primitive — paste ids, collect names.
 * Behind a session and an existing friendship, it is the app telling you the
 * name of somebody you already know. See docs/BOT.md § "Resolving somebody a
 * person tagged".
 */
export const IntegrationLookupResponse = z.object({
  userId: z.string(),
  name: z.string(),
});
export type IntegrationLookupResponse = z.infer<
  typeof IntegrationLookupResponse
>;
