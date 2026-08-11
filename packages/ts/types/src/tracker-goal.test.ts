import { describe, expect, it } from "vitest";
import {
  CreateReaderFolderRequest,
  CreateTrackerRequest,
  SubscribeFeedRequest,
  UpdateTrackerRequest,
} from "./index";

/**
 * A tracker's daily goal has three states on the wire, and until now it had
 * two.
 *
 * `UpdateTrackerRequest` is a MERGE: an absent meta key leaves the stored value
 * alone. That is the right default for a name or a colour, and it made the
 * daily goal **unremovable** — the editor sent `target: undefined` for an
 * emptied field, which is indistinguishable from "I didn't touch it", so the
 * old goal survived every attempt to delete it. It matters beyond one form: a
 * bound tracker's goal is the denominator every comparison draws that member
 * against, and the editor now tells people so. Telling somebody a number is
 * shared while making it permanent is the bug.
 *
 * Absent / `null` / a number is therefore a THREE-way distinction, and this
 * file pins all three at the shape level — plus the second trap in the same
 * field, that `0` is a goal OF zero and not the eraser, so clamping a typed
 * negative with `Math.max(0, …)` invents a goal nobody set.
 */
describe("UpdateTrackerRequest.target — absent vs null vs a number", () => {
  it("leaves the key absent when the field is not mentioned", () => {
    const parsed = UpdateTrackerRequest.parse({ name: "Water" });
    // Not merely `undefined` — the KEY must be missing, because the service
    // spreads this straight into a MERGE and a present `target: undefined`
    // would reach SurrealDB as a write.
    expect("target" in parsed).toBe(false);
  });

  it("carries an explicit null through, which is the clear", () => {
    const parsed = UpdateTrackerRequest.parse({ target: null });
    expect(parsed.target).toBeNull();
  });

  it("carries a number through, which replaces the goal", () => {
    expect(UpdateTrackerRequest.parse({ target: 12 }).target).toBe(12);
  });

  it("keeps 0 as a goal of zero, never as the eraser", () => {
    const parsed = UpdateTrackerRequest.parse({ target: 0 });
    expect(parsed.target).toBe(0);
    // The distinction the three call sites currently destroy: 0 is a real
    // statement and is NOT null.
    expect(parsed.target).not.toBeNull();
  });

  it("rejects a negative instead of clamping it to a goal of zero", () => {
    // `Math.max(0, -5)` turns a typo into a goal the user never typed and
    // never sees flagged. The shape refuses it so the form can say so.
    expect(UpdateTrackerRequest.safeParse({ target: -5 }).success).toBe(false);
    expect(
      CreateTrackerRequest.safeParse({ name: "W", target: -5 }).success,
    ).toBe(false);
  });

  it("layers nullability onto the create schema, so the sign limit cannot drift", () => {
    // Nullable, but still non-negative — the update path must not become the
    // loose door into a negative goal.
    expect(UpdateTrackerRequest.safeParse({ target: -0.5 }).success).toBe(
      false,
    );
  });

  it("does not make the create shape nullable — there is nothing to clear yet", () => {
    expect(
      CreateTrackerRequest.safeParse({ name: "Water", target: null }).success,
    ).toBe(false);
  });
});

/**
 * The reader's two write shapes. They had none: the page posted ad-hoc object
 * literals and the client took loose arguments, so nothing checked a feed URL
 * until the server tried to fetch it.
 */
describe("reader write shapes", () => {
  it("requires a real URL to subscribe", () => {
    expect(SubscribeFeedRequest.safeParse({ url: "not a url" }).success).toBe(
      false,
    );
    expect(
      SubscribeFeedRequest.parse({ url: "https://example.com/feed.xml" }),
    ).toEqual({ url: "https://example.com/feed.xml" });
  });

  it("treats an absent folder as the top level", () => {
    const parsed = SubscribeFeedRequest.parse({ url: "https://e.com/f.xml" });
    expect(parsed.folderId).toBeUndefined();
  });

  it("trims a folder name before deciding it is empty", () => {
    expect(CreateReaderFolderRequest.safeParse({ name: "   " }).success).toBe(
      false,
    );
    expect(CreateReaderFolderRequest.parse({ name: "  News  " }).name).toBe(
      "News",
    );
  });

  it("bounds a folder name at the same 80 every other name in this file uses", () => {
    expect(
      CreateReaderFolderRequest.safeParse({ name: "n".repeat(80) }).success,
    ).toBe(true);
    expect(
      CreateReaderFolderRequest.safeParse({ name: "n".repeat(81) }).success,
    ).toBe(false);
  });
});
