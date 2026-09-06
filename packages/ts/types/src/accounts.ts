// Accounts and auth, plus the two profile facts a person states about
// themselves: cycle and home location.

import { z } from "zod";

/**
 * How long a display name may be. A name is free text that comes back out in an
 * email subject, a push notification title and a one-line header slot, none of
 * which has a second line to give it.
 */
export const MAX_NAME_LEN = 80;

/**
 * A display name as it may be STORED. {@link SignupRequest} rejects an
 * over-long one so the form can say so; this one takes whatever actually
 * arrives — an OAuth provider's idea of a name, a direct POST to the auth
 * route — and makes it storable, because a door that cannot refuse still must
 * not write a newline into an email subject.
 *
 * It does NOT filter markup. `<` is a character in a name, and every surface
 * that renders one escapes it.
 */
export const displayName = (name: unknown): string =>
  typeof name === "string"
    ? name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LEN)
    : "";

/** A public user account (never includes the password hash). */
export const User = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string().min(1),
});
export type User = z.infer<typeof User>;

/** Login credentials. */
export const Credentials = z.object({
  email: z.email(),
  password: z.string().min(8, "At least 8 characters"),
  /** "Keep me signed in": true → a long (30-day) session, false → a short
   *  (7-day) one. Defaults on — gentler for a daily-use companion. */
  rememberMe: z.boolean().default(true),
});
export type Credentials = z.infer<typeof Credentials>;

/** Sign-up request (account step of onboarding). */
export const SignupRequest = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LEN),
  email: z.email(),
  password: z.string().min(8, "At least 8 characters"),
});
export type SignupRequest = z.infer<typeof SignupRequest>;

/** Response from signup/login: a bearer token + the user. */
export const AuthResponse = z.object({
  token: z.string(),
  user: User,
});
export type AuthResponse = z.infer<typeof AuthResponse>;

/**
 * Which social sign-in providers the server has configured (both client id +
 * secret present). Drives button visibility — the UI only offers a provider the
 * backend can actually complete, so no one sees a button that just errors.
 * Email/password is always available and isn't listed here.
 */
export const AuthProviders = z.object({
  discord: z.boolean(),
  google: z.boolean(),
  github: z.boolean(),
  apple: z.boolean(),
  /** Whether this server requires a verified email before it grants a session
   *  (production, or REQUIRE_EMAIL_VERIFICATION=true). Lets the app show a
   *  "verify your email" nudge only where verification actually applies, so dev
   *  builds (verification off) never nag. */
  emailVerificationRequired: z.boolean(),
});
export type AuthProviders = z.infer<typeof AuthProviders>;

/** "Forgot password" form: which account to email a reset link to. */
export const ForgotPasswordRequest = z.object({
  email: z.email(),
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequest>;

/** "Reset password" form: the new password (token comes from the email link). */
export const ResetPasswordForm = z.object({
  password: z.string().min(8, "At least 8 characters"),
});
export type ResetPasswordForm = z.infer<typeof ResetPasswordForm>;

/** Opt-in menstrual-cycle info; modulates predicted energy (docs/ENERGY_MODEL.md §2). */
export const CycleInfo = z.object({
  enabled: z.boolean().default(false),
  lastPeriodStart: z.iso.date().optional(),
  avgCycleLength: z.number().int().min(20).max(40).default(28),
});
export type CycleInfo = z.infer<typeof CycleInfo>;

/** A general geographic location; lat/lon/timezone are resolved from `label`. */
export const GeoLocation = z.object({
  label: z.string().min(1),
  lat: z.number().optional(),
  lon: z.number().optional(),
  timezone: z.string().optional(),
});
export type GeoLocation = z.infer<typeof GeoLocation>;
