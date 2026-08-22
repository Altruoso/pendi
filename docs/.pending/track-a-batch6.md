# Track A, batch 6 — reasoning cut from source that may deserve a home

## Target: docs/ARCHITECTURE.md § auth (or a new docs/AUTH.md § "Signup and enumeration")

(source: packages/ts/app-core/src/lib/auth-error.ts, `signupReason`, and
packages/ts/app-core/src/lib/components/account-form.svelte, the signup `catch`)

Whether Pendi's "That email already has a Pendi account — log in instead."
sentence is ever reachable is a **deploy-time** fact, and both source files
argued it at length. The argument, compressed:

- Better Auth's sign-up route gates on
  `shouldReturnGenericDuplicateResponse = requireEmailVerification || autoSignIn === false`.
  Pendi never sets `autoSignIn`, so it reduces to `requireEmailVerification`.
- `better-auth.ts` defaults that to `false` (a dev box), and `auth.module.ts`
  turns it **on** whenever `NODE_ENV === 'production'`.
- So in production a duplicate address gets the anti-enumeration path — a
  synthetic user on a fresh id, HTTP 200, no error at all — and neither
  `signupReason` nor the signup `catch` runs. The remapped sentence is what
  non-production deploys show, where the library throws
  `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` (422) whose own message already
  reaches the form.

The disclosure claim ("no more than the library already disclosed") is pinned by
`auth-error.test.ts`; only the deploy-time half above is unrecoverable from code
on this side of the wire.

## Target: docs/ARCHITECTURE.md § auth, same section

(source: packages/ts/app-core/src/lib/auth-error.ts, module header)

The "`detail` is always identical to `message`" invariant makes auth failures a
strict SUBSET of what could reach a person before — with one recorded
assumption: **no auth-borne string ever opens with `@pendi/client`'s API
prefix.** The pre-`detail` path ran `message.replace(API_PREFIX, …)` before
`errorMessage`'s shape rules; the `detail` path does not strip, so a string
beginning `"Pendi API 400 x: {…}"` would be judged whole rather than by its
stripped tail. That prefix is constructed only when `@pendi/client` wraps a
response, and nothing on an auth path goes through it: Better Auth writes its own
corpus, the two raw-`fetch` routes read a Nest-authored `body.message`, and the
rest is hardcoded copy in this repo. The "always" rests on that fact rather than
on nothing.
