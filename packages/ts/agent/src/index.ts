/**
 * @pendi/agent — the agentic chat layer, shared by the API and the on-device
 * (BYOK) client. A runtime-agnostic `ToolCtx` port + provider ports + a
 * transport-agnostic event sink. The tool definitions, persona, context
 * builder, and streaming loop are added on top of this contract.
 */
export * from "./ports.js";
export * from "./clock.js";
export * from "./events.js";
export * from "./providers.js";
export * from "./persona.js";
export * from "./context.js";
export * from "./loop.js";
export * from "./browser-client.js";
export * from "./refine.js";
export {
  LLM_TOOLS,
  CHAT_TOOLS,
  COMMITTABLE_TOOLS,
  runLlmTool,
} from "./tools/index.js";
