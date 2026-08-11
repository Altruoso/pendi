// @pendi/events — the cross-process event bus (RabbitMQ via @nestjs/microservices)
// shared IN-PROCESS by the hosted API and the admin API. Contracts + one
// publisher per tier (best-effort realtime fan-out, durable commands) + the
// hybrid-app consumer-option factories.

export {
  CHAT_NUDGE_TTL_MS,
  chatNudgeKey,
  chatNudgeQueue,
  COMMANDS_CLIENT,
  COMMANDS_EXCHANGE,
  EVENTS_CLIENT,
  REALTIME_ADMIN_BINDING,
  REALTIME_EXCHANGE,
  REALTIME_USER_BINDING,
  REALTIME_USER_BROADCAST,
  realtimeAdminKey,
  realtimeUserKey,
  toChatNudgeData,
} from "./contracts";
export type {
  ChatNudgeData,
  ChatNudgeEnvelope,
  RealtimeUserEnvelope,
} from "./contracts";

export { CommandsPublisher } from "./commands-publisher";
export { EventsPublisher } from "./events-publisher";
export { EventsModule } from "./events.module";
export {
  commandConsumerOptions,
  realtimeConsumerOptions,
} from "./consumer-options";
