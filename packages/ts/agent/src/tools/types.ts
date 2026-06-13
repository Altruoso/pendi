/**
 * Re-export shim. The tool contract (`ToolCtx`, `LlmTool`, `ToolOutcome`,
 * `DATE`, `CLOCK`) lives in `../ports.ts` as runtime-agnostic ports. Keeping
 * this path lets the 25 `*.llm.tool.ts` files import from `./types` unchanged.
 */
export * from "../ports.js";
