import { NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ServiceAuthGuard } from './service-auth.guard';

/**
 * The gate on the bot's three routes. What is pinned here is the REFUSAL
 * POSTURE, because it is the whole security property: an unconfigured
 * deployment and a wrong guess must be indistinguishable, and both must look
 * like a route that does not exist.
 */

const SECRET = 'a-shared-secret-of-some-length';

function guardWith(configured: string | undefined) {
  return new ServiceAuthGuard({
    get: (key: string) =>
      key === 'INTEGRATION_SERVICE_SECRET' ? configured : undefined,
  } as never);
}

function ctxWith(header?: string | string[]): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: header === undefined ? {} : { 'x-integration-secret': header },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('ServiceAuthGuard', () => {
  it('lets the right secret through', () => {
    expect(guardWith(SECRET).canActivate(ctxWith(SECRET))).toBe(true);
  });

  it('404s a wrong secret — never 401, which would confirm the route', () => {
    expect(() => guardWith(SECRET).canActivate(ctxWith('nope'))).toThrow(
      NotFoundException,
    );
  });

  it('404s a secret of the right LENGTH but the wrong bytes', () => {
    const nearMiss = `${SECRET.slice(0, -1)}X`;
    expect(nearMiss).toHaveLength(SECRET.length);
    expect(() => guardWith(SECRET).canActivate(ctxWith(nearMiss))).toThrow(
      NotFoundException,
    );
  });

  it('404s when no secret is configured, so doing nothing is the safe default', () => {
    expect(() => guardWith(undefined).canActivate(ctxWith('anything'))).toThrow(
      NotFoundException,
    );
  });

  it('404s an unconfigured deployment even when the caller sends nothing', () => {
    // The empty-string comparison must not be allowed to "match" an absent
    // secret — that would open the routes on every deployment that never set
    // the env var, which is most of them.
    expect(() => guardWith(undefined).canActivate(ctxWith(undefined))).toThrow(
      NotFoundException,
    );
    expect(() => guardWith('').canActivate(ctxWith(''))).toThrow(
      NotFoundException,
    );
  });

  it('404s a missing header against a configured secret', () => {
    expect(() => guardWith(SECRET).canActivate(ctxWith(undefined))).toThrow(
      NotFoundException,
    );
  });

  it('404s a repeated header rather than reading the first value', () => {
    // Express hands back an array when a header arrives twice; treating that
    // as a string would compare "[object Object]"-ish garbage, and treating
    // the first element as the answer would let a caller smuggle one past a
    // proxy that inspects only the last.
    expect(() =>
      guardWith(SECRET).canActivate(ctxWith([SECRET, 'other'])),
    ).toThrow(NotFoundException);
  });
});
