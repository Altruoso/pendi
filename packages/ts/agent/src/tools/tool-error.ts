/**
 * Tool-failure text — one legible sentence, never the raw ZodError.
 *
 * Every `*.llm.tool.ts` gates its input with `Input.parse(...)`, and a
 * ZodError's `.message` is the pretty-printed JSON array of its issues. The
 * chat loop used to slice that straight into a `tool_result` AND into the
 * user-visible summary, so one mistyped enum rendered as
 * `Couldn't add_event: [ { "code": "invalid_value", "values": [ "work", …` in
 * the thread — three times, because the model re-read the same wall of JSON
 * and made the same mistake again.
 */
import { z } from "zod";

/** Reads the value the model actually sent at an issue's path, for the
 *  "(got …)" half — Zod 4 issues carry the allowed values but not the
 *  received one. */
function valueAt(input: unknown, path: PropertyKey[]): unknown {
  let cur: unknown = input;
  for (const key of path) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur;
}

function describe(issue: z.core.$ZodIssue, input: unknown): string {
  const field = issue.path.length ? issue.path.join(".") : "input";
  const got = valueAt(input, issue.path);
  const suffix =
    got === undefined ? "" : ` (got ${JSON.stringify(got)?.slice(0, 60)})`;
  if (issue.code === "invalid_value")
    return `${field} must be one of ${issue.values.join(", ")}${suffix}`;
  if (issue.code === "invalid_type" && got === undefined)
    return `${field} is required`;
  return `${field}: ${issue.message}${suffix}`;
}

/** Cap so a many-field failure still reads as a sentence. */
const MAX_ISSUES = 3;

/**
 * One short line naming the fields to fix and their allowed values — read by
 * the model (as the `tool_result` error, so its retry can actually differ)
 * and by the user (as the tool chip's summary).
 */
export function toolFailureReason(err: unknown, input?: unknown): string {
  if (err instanceof z.ZodError) {
    const shown = err.issues
      .slice(0, MAX_ISSUES)
      .map((i) => describe(i, input));
    const rest = err.issues.length - shown.length;
    return `${shown.join("; ")}${rest > 0 ? ` (and ${rest} more)` : ""}`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return message.slice(0, 300) || "something went wrong";
}
