import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toolFailureReason } from "./tool-error";

/**
 * What a tester saw, three times in a row, for one mistyped enum:
 *
 *   Couldn't add_event: [ { "code": "invalid_value", "values": [ "work",
 *   "rest", "movement", "break", "connection", "personal" ], "path": [ "kind" ]
 *   …
 *
 * A ZodError's `.message` IS that JSON, and the chat loop sliced it into both
 * the tool_result the model reads and the chip the user reads. Neither could
 * use it: the model retried the same call, and the user got a stack trace in a
 * conversation.
 */

describe("toolFailureReason", () => {
  it("turns a rejected enum into one line the model can act on", () => {
    const schema = z.object({
      kind: z.enum(["work", "rest", "personal"]),
      durationMin: z.number().int().min(5),
    });
    const input = { kind: "focus", durationMin: 45 };

    const reason = toolFailureReason(schema.safeParse(input).error, input);
    expect(reason).toBe(
      'kind must be one of work, rest, personal (got "focus")',
    );
    // The JSON dump the chat used to render is gone.
    expect(reason).not.toContain("invalid_value");
    expect(reason.split("\n")).toHaveLength(1);
  });

  it("names a missing required field plainly", () => {
    const schema = z.object({ date: z.string() });
    const input = {};
    expect(toolFailureReason(schema.safeParse(input).error, input)).toBe(
      "date is required",
    );
  });

  it("caps a many-field failure so it still reads as a sentence", () => {
    const schema = z.object({
      a: z.string(),
      b: z.string(),
      c: z.string(),
      d: z.string(),
    });
    const reason = toolFailureReason(schema.safeParse({}).error, {});
    expect(reason).toContain("(and 1 more)");
  });

  it("passes a plain Error through", () => {
    expect(toolFailureReason(new Error("no such block"))).toBe("no such block");
  });
});
