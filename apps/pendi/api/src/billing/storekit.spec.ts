import { ConflictException } from '@nestjs/common';
import {
  extractAppAccountToken,
  IAP_ACCOUNT_MISMATCH,
  verifyIapAccountToken,
} from '@pendi/billing';
import { PENDI_IAP_NAMESPACE, uuidV5 } from '@pendi/types';

/** Fabricate a StoreKit-2-shaped JWS (header.payload.signature, base64url). */
const jwsWith = (payload: Record<string, unknown>): string => {
  const b64 = (o: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'ES256' })}.${b64(payload)}.c2ln`;
};

describe('extractAppAccountToken', () => {
  it('pulls appAccountToken out of a StoreKit JWS payload', () => {
    const token = '2ed6657d-e927-568b-95e1-2665a8aea6a2';
    expect(
      extractAppAccountToken(
        jwsWith({ transactionId: '1', appAccountToken: token }),
      ),
    ).toBe(token);
  });

  it('returns null for a payload WITHOUT the field (Apple makes it optional)', () => {
    expect(extractAppAccountToken(jwsWith({ transactionId: '1' }))).toBeNull();
  });

  it('returns null for a Play purchase token (opaque, not a JWS)', () => {
    expect(
      extractAppAccountToken('opjelmcahibhkgblmglknnnl.AO-J1OxGarbage'),
    ).toBeNull();
  });

  it('returns null for garbage that only LOOKS like a JWS', () => {
    expect(extractAppAccountToken('a.not-base64-json!!.c')).toBeNull();
    expect(extractAppAccountToken('')).toBeNull();
  });
});

/**
 * The iap/validate account check (called BEFORE the receipt reaches
 * RevenueCat): a receipt whose appAccountToken names a DIFFERENT user must be
 * refused — registering it under the signed-in user's app_user_id would
 * re-attribute someone else's purchase. The purchase itself is never stranded
 * (it stays attributed to its buyer at RC; validating from that account works).
 */
describe('verifyIapAccountToken', () => {
  it("409s IAP_ACCOUNT_MISMATCH on another user's token", async () => {
    const foreign = await uuidV5('someone-else', PENDI_IAP_NAMESPACE);
    const attempt = verifyIapAccountToken(
      jwsWith({ appAccountToken: foreign }),
      'me',
    );
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    const err = (await attempt.catch((e: unknown) => e)) as ConflictException;
    expect((err.getResponse() as { code?: string }).code).toBe(
      IAP_ACCOUNT_MISMATCH,
    );
  });

  it('passes a MATCHING token (case-insensitively — UUIDs compare caseless)', async () => {
    const mine = await uuidV5('me', PENDI_IAP_NAMESPACE);
    await expect(
      verifyIapAccountToken(jwsWith({ appAccountToken: mine }), 'me'),
    ).resolves.toBeUndefined();
    await expect(
      verifyIapAccountToken(
        jwsWith({ appAccountToken: mine.toUpperCase() }),
        'me',
      ),
    ).resolves.toBeUndefined();
  });

  it('passes when no token can be extracted (Play tokens, tokenless StoreKit)', async () => {
    await expect(
      verifyIapAccountToken('opaque-play-token', 'me'),
    ).resolves.toBeUndefined();
    await expect(
      verifyIapAccountToken(jwsWith({ transactionId: '1' }), 'me'),
    ).resolves.toBeUndefined();
  });
});
