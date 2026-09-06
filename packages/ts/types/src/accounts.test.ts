import { describe, expect, it } from "vitest";
import { MAX_NAME_LEN, SignupRequest, displayName } from "./accounts.js";

// A display name is the one free-text field an unauthenticated caller can put
// into an account, and it comes back out in an email subject, a push title and
// a one-line header slot.

describe("displayName", () => {
  it("folds a name onto one line", () => {
    expect(displayName("Sam\r\nBcc: everyone@example.com")).toBe(
      "Sam Bcc: everyone@example.com",
    );
    expect(displayName("  Ana   María  ")).toBe("Ana María");
  });

  it("bounds it", () => {
    expect(displayName("x".repeat(500))).toHaveLength(MAX_NAME_LEN);
  });

  it("answers for a name that is not a string at all", () => {
    expect(displayName(undefined)).toBe("");
    expect(displayName(null)).toBe("");
    expect(displayName({ toString: () => "<script>" })).toBe("");
  });

  it("keeps markup as TEXT — escaping is the renderer's job, not a filter's", () => {
    expect(displayName("<script>alert(1)</script>")).toBe(
      "<script>alert(1)</script>",
    );
  });

  it("is idempotent, so a re-save never drifts", () => {
    for (const raw of ["  Sam\n\tRobin ", "x".repeat(500), "", "Ana María"]) {
      expect(displayName(displayName(raw))).toBe(displayName(raw));
    }
  });
});

describe("SignupRequest.name", () => {
  const req = (name: string) =>
    SignupRequest.safeParse({
      name,
      email: "a@example.com",
      password: "correct-horse-battery",
    });

  it("trims before deciding a name is present", () => {
    expect(req("   ").success).toBe(false);
    expect(req("  Sam  ").data?.name).toBe("Sam");
  });

  it("refuses an unbounded one, so the form can say so", () => {
    expect(req("x".repeat(MAX_NAME_LEN)).success).toBe(true);
    expect(req("x".repeat(MAX_NAME_LEN + 1)).success).toBe(false);
  });
});
