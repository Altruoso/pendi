// @pendi/events — the cross-process event bus (RabbitMQ via @nestjs/microservices)
// shared IN-PROCESS by the hosted API and the admin API. Contracts + a
// fire-and-forget publisher + the hybrid-app consumer-option factories.

export {
  COMMANDS_EXCHANGE,
  EVENTS_CLIENT,
  REALTIME_ADMIN_BINDING,
  REALTIME_EXCHANGE,
  REALTIME_USER_BINDING,
  REALTIME_USER_BROADCAST,
  realtimeAdminKey,
  realtimeUserKey,
} from "./contracts";
export type { RealtimeUserEnvelope } from "./contracts";

export { EventsPublisher } from "./events-publisher";
export { EventsModule } from "./events.module";
export {
  commandConsumerOptions,
  realtimeConsumerOptions,
} from "./consumer-options";
