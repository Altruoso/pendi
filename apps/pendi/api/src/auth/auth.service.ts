import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Minimal account auth: scrypt password hashing + an HMAC-signed bearer token
 * (a compact JWT-like `payload.signature`). Dev-grade — real production hardening
 * (rotation, email verification, rate limiting) is a follow-up. See ARCHITECTURE.md.
 */
@Injectable()
export class AuthService {
  private readonly secret: string;
  private readonly ttlMs = 30 * 24 * 60 * 60 * 1000; // 30 days

  constructor(config: ConfigService) {
    this.secret =
      config.get<string>('JWT_SECRET') ?? 'pendi-dev-secret-change-me';
  }

  hashPassword(password: string): string {
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64);
    return `${salt.toString('hex')}:${hash.toString('hex')}`;
  }

  verifyPassword(password: string, stored: string): boolean {
    const [saltHex, hashHex] = stored.split(':');
    if (!saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
    return (
      expected.length === actual.length && timingSafeEqual(expected, actual)
    );
  }

  sign(userId: string): string {
    const payload = Buffer.from(
      JSON.stringify({ sub: userId, exp: Date.now() + this.ttlMs }),
    ).toString('base64url');
    return `${payload}.${this.hmac(payload)}`;
  }

  verify(token: string): string | null {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = this.hmac(payload);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
        sub: string;
        exp: number;
      };
      if (Date.now() > data.exp) return null;
      return data.sub;
    } catch {
      return null;
    }
  }

  private hmac(payload: string): string {
    return createHmac('sha256', this.secret)
      .update(payload)
      .digest('base64url');
  }
}
