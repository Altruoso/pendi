// @pendi/bot-core — the public surface.
//
// Everything an adapter needs and nothing it doesn't. If a symbol is not here,
// it is an implementation detail and will change without a major bump; if it IS
// here, it is covered by the semver promise in the README.

// ── The runtime ────────────────────────────────────────────────────────────
export { createBotRuntime } from "./pipeline";
export type {
  ActionInvocation,
  BotRuntime,
  BotRuntimeOptions,
  CommandInvocation,
} from "./pipeline";

// ── Commands ───────────────────────────────────────────────────────────────
export {
  BOT_COMMANDS,
  BOT_COMMAND_DESCRIPTORS,
  dispatchCommand,
  findCommand,
  resolveLeaf,
  unknownCommandReply,
  usageLine,
} from "./commands";
export {
  defineCommand,
  defineSubcommand,
  describeCommand,
  requiresLink,
} from "./spec";
export type {
  ActionSpec,
  ArgsSchema,
  CommandDescriptor,
  CommandSpec,
  ParsedArgs,
  SubcommandSpec,
} from "./spec";

// ── Arguments ──────────────────────────────────────────────────────────────
export { arg, UserRef, walkArgs } from "./args";
export type { ArgDescriptor, ArgKind, BotArgMeta } from "./args";

// ── Actions ────────────────────────────────────────────────────────────────
export { BOT_ACTIONS, dispatchAction } from "./actions";
export {
  ACTION_ID_BUDGET,
  ActionTooLargeError,
  decodeAction,
  encodeAction,
  encodeActionRef,
  pageCursorBudget,
} from "./actions/codec";
export type {
  BotAction,
  BotActionKind,
  PomodoroOp,
  ProgressPickSubject,
} from "./actions/types";

// ── Replies and rendering ──────────────────────────────────────────────────
export {
  buttonBudget,
  capLimit,
  cardToLines,
  degrade,
  PAGE_CONTROL_SLOTS,
  pagePosition,
  replyCards,
} from "./replies";

// ── Platform limits ────────────────────────────────────────────────────────
// The numbers that belong to a vendor rather than to us. An adapter passes its
// own on `ReplyCapabilities.limits`; the Discord adapter passes DISCORD_LIMITS.
export { CONSERVATIVE_LIMITS, DISCORD_LIMITS, limit } from "./limits";
export type { PlatformLimits } from "./limits";
export type {
  BotButton,
  BotCard,
  BotCardField,
  BotCardImage,
  BotCardRole,
  BotChoiceOption,
  BotChoices,
  BotForm,
  BotFormField,
  BotImageProminence,
  BotPaging,
  ButtonStyle,
  Reply,
  ReplyAudience,
  ReplyCapabilities,
} from "./replies";

// ── Ports ──────────────────────────────────────────────────────────────────
export {
  DEFAULT_PENDING_TTL_SEC,
  MemoryPendingActionStore,
  SILENT_LOG,
} from "./ports";
export type {
  BotLog,
  LinkResolution,
  LogFields,
  PendingActionStore,
  ReplyPort,
  TokenBroker,
} from "./ports";

// ── Brokers ────────────────────────────────────────────────────────────────
export { createHttpTokenBroker } from "./brokers/http";
export type { HttpTokenBrokerOptions } from "./brokers/http";
export {
  createDeviceAuthTokenBroker,
  MemoryDeviceGrantStore,
} from "./brokers/device-auth";
export type {
  DeviceAuthTokenBrokerOptions,
  DeviceGrantStore,
} from "./brokers/device-auth";

// ── Context ────────────────────────────────────────────────────────────────
export type {
  BotCtx,
  LinkContext,
  PlatformContext,
  RuntimeLinks,
  ZoneContext,
} from "./ctx";

// ── Sessions ───────────────────────────────────────────────────────────────
export { REFRESH_MARGIN_MS, SessionCache, isAuthLapse } from "./session";

// ── The AI turn ────────────────────────────────────────────────────────────
export { commitStored, dismissStored, runAiTurn } from "./ai/bridge";
export { FLUSH_INTERVAL_MS, UpdateThrottle } from "./ai/throttle";

// ── The live timer ─────────────────────────────────────────────────────────
export { FocusWatcher } from "./pomodoro/watcher";
export type { FocusChangeHandler } from "./pomodoro/watcher";
export { renderFocus } from "./commands/focus.command";

// ── Time ───────────────────────────────────────────────────────────────────
export {
  addDays,
  clockAt,
  nowMinutes,
  offsetMinutesFor,
  resolveZone,
  today,
} from "./time";

// ── Copy ───────────────────────────────────────────────────────────────────
// Exported so an adapter can reuse a line rather than inventing a second
// wording for the same event — and so a fork can audit every string the bot
// can say from one import.
export { copy } from "./copy";

// ── Matching ───────────────────────────────────────────────────────────────
export { matchByName } from "./match";
export type { MatchResult } from "./match";

// ── Re-exported vocabulary ─────────────────────────────────────────────────
// The platform axis lives in @pendi/types; re-exported here so an adapter
// depends on this package alone.
export { ChatPlatformKind } from "@pendi/types";
// The accent axis, for the same reason: `Reply.accent` carries this enum and an
// adapter has to map it into its own palette (an embed colour, a terminal
// sequence, nothing at all). Re-exported so writing that mapping does not mean
// reaching past this package for the one type it is a mapping FROM.
export type { AppearanceAccent } from "@pendi/types";
