import { describe, expect, it } from "vitest";
import { PendiApiError, PendiClient } from "./index";

/**
 * What a `| null` return type in this client actually promises.
 *
 * The signature alone cannot say it, and that ambiguity has been written into a
 * caller before: a store treated `getTracker(...) ?? null` as the deleted-tracker
 * path, which against the API is unreachable — the tracker is a 404, and a 404 is
 * a rejection. The methods below are typed identically and behave in three
 * different ways, so each one's behaviour is pinned here rather than described.
 *
 * A doc sentence would drift the first time somebody added a `res.status === 404`
 * branch. These do not.
 */

/** A client whose every request is answered by `reply`, with the URL recorded. */
function clientAnswering(reply: (url: string) => Response): {
  api: PendiClient;
  urls: string[];
} {
  const urls: string[] = [];
  const api = new PendiClient({
    baseUrl: "https://api.test",
    fetch: (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      urls.push(url);
      return Promise.resolve(reply(url));
    },
  });
  return { api, urls };
}

const notFound = () =>
  new Response(JSON.stringify({ message: "Tracker not found" }), {
    status: 404,
    headers: { "content-type": "application/json" },
  });

/** What Nest puts on the wire for a controller that returned `null`. */
const emptyOk = () => new Response("", { status: 200 });

describe("a 404 is a rejection, not a null", () => {
  it("rejects getTracker with the status, and never resolves null", async () => {
    // The whole point: `.status` is where "it's gone" lives, so a caller can
    // tell a deleted tracker from an offline device. Resolving null here would
    // erase that difference, and the `??` spelling would compile.
    const { api } = clientAnswering(notFound);
    const err = await api.getTracker("t-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PendiApiError);
    expect((err as PendiApiError).status).toBe(404);
  });

  it("keeps that true for the whole non-OK family, not just 404", async () => {
    for (const status of [400, 401, 403, 500, 503]) {
      const { api } = clientAnswering(() => new Response("", { status }));
      const err = await api.getTracker("t-1").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PendiApiError);
      expect((err as PendiApiError).status).toBe(status);
    }
  });
});

describe("the reads that DO resolve null, and why each one may", () => {
  it("resolves null from an empty 200 where the endpoint means 'nothing yet'", async () => {
    // `getLiveFocus` and `getJournal` are backed by endpoints that answer an
    // empty 200 on purpose (focus.controller.ts argues it), so that "no timer is
    // running" / "nothing was written that day" cannot be confused with a bad
    // path. Their null is the real answer, not an error swallowed.
    const { api } = clientAnswering(emptyOk);
    await expect(api.getLiveFocus()).resolves.toBeNull();
    await expect(api.getJournal("2026-08-17")).resolves.toBeNull();
  });

  it("maps a 404 to null ONLY where the method opted in", async () => {
    // These three read a 404 as "not set up yet" / "not visible to you", which
    // is a settled answer rather than a failure — and they say so by handling
    // the status themselves instead of going through the throwing helper.
    const { api } = clientAnswering(notFound);
    await expect(api.getProfile()).resolves.toBeNull();
    await expect(api.getDashboards()).resolves.toBeNull();
    await expect(api.getLibraryItem("l-1")).resolves.toBeNull();
  });

  it("does not extend that opt-in to other failures", async () => {
    // A 500 is not "not set up yet". If these ever swallowed one, a fresh
    // account and a broken server would look identical to the onboarding flow.
    const { api } = clientAnswering(() => new Response("", { status: 500 }));
    await expect(api.getProfile()).rejects.toThrow();
    await expect(api.getDashboards()).rejects.toThrow();
    await expect(api.getLibraryItem("l-1")).rejects.toThrow();
  });
});
