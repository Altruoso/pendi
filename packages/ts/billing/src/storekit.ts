import { Buffer } from "node:buffer";
import { ConflictException } from "@nestjs/common";
import { PENDI_IAP_NAMESPACE, uuidV5 } from "@pendi/types";

/**
 * Best-effort: pull the `appAccountToken` out of a StoreKit 2 signed
 * transaction (a JWS whose middle segment is a base64url JSON payload). The
 * client stamps every purchase with UUIDv5(userId, PENDI_IAP_NAMESPACE), so
 * the server can verify a submitted receipt was bought by the SIGNED-IN
 * account before attributing it.
 *
 * Returns null whenever there is nothing to verify — a Play purchase token
 * (opaque, not a JWS), a garbled/truncated token, or a StoreKit payload
 * without the field (the token is optional on Apple's side). Null must NEVER
 * reject a purchase: absence of proof is not proof of mismatch.
 */
export function extractAppAccountToken(fetchToken: string): string | null {
  const parts = fetchToken.split(".");
  if (parts.length !== 3) return null; // not a JWS (e.g. a Play token)
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as { appAccountToken?: unknown };
    return typeof payload.appAccountToken === "string" &&
      payload.appAccountToken.length > 0
      ? payload.appAccountToken
      : null;
  } catch {
    return null;
  }
}

/** The `iap/validate` 409 body code for a receipt bought by another account. */
export const IAP_ACCOUNT_MISMATCH = "IAP_ACCOUNT_MISMATCH";

/**
 * Verify a submitted receipt was bought by the SIGNED-IN account, BEFORE it
 * reaches RevenueCat: a receipt whose appAccountToken names a different user
 * was purchased by a different Pendi account (shared device / stale sign-in),
 * and registering it under this user's app_user_id would re-attribute the
 * purchase. Throws 409 `IAP_ACCOUNT_MISMATCH` on a mismatch; a token we can't
 * extract verifies nothing and passes (absence of proof is not proof of
 * mismatch). The purchase is never stranded — it stays attributed to its
 * buyer via RC's app_user_id, and validating from the buying account works.
 */
export async function verifyIapAccountToken(
  fetchToken: string,
  userId: string,
): Promise<void> {
  const token = extractAppAccountToken(fetchToken);
  if (!token) return;
  const expected = await uuidV5(userId, PENDI_IAP_NAMESPACE);
  if (token.toLowerCase() !== expected.toLowerCase()) {
    throw new ConflictException({
      code: IAP_ACCOUNT_MISMATCH,
      message:
        "This purchase is linked to a different Pendi account. Sign in with the account that bought it, then restore purchases there.",
    });
  }
}
