import { describe, expect, it } from "vitest";
import { PENDI_IAP_NAMESPACE, uuidV5 } from "./index.js";

describe("PENDI_IAP_NAMESPACE", () => {
  it("is pinned byte-identical to the value the clients ship", () => {
    // Purchases already exist in the wild attributed under UUIDv5(userId,
    // THIS namespace). Changing it would orphan every one of them — the
    // server's mismatch check would 409 legitimate buyers. Never change it.
    expect(PENDI_IAP_NAMESPACE).toBe("9f2c1af4-52fd-4f6b-9a83-6c5c5d9f6c21");
  });
});

describe("uuidV5", () => {
  it("matches the canonical UUIDv5 vector (DNS namespace, www.example.com)", async () => {
    // Independently verifiable: python `uuid.uuid5(uuid.NAMESPACE_DNS,
    // 'www.example.com')` (the RFC 4122 Appendix B value as corrected by its
    // errata — the original printed a wrong digest).
    await expect(
      uuidV5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"),
    ).resolves.toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("is deterministic and shaped like a v5 UUID under the Pendi namespace", async () => {
    const a = await uuidV5("user-123", PENDI_IAP_NAMESPACE);
    const b = await uuidV5("user-123", PENDI_IAP_NAMESPACE);
    expect(a).toBe(b);
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    // Different users never collide onto the same token.
    await expect(uuidV5("user-456", PENDI_IAP_NAMESPACE)).resolves.not.toBe(a);
  });
});
