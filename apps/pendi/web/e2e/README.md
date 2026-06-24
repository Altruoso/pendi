# Onboarding & auth E2E (Playwright)

End-to-end tests for the parts of Pendi that regress the most: the onboarding
flow (account → about you → commitments → amenities → hobbies), login, and the
social sign-in start + `/auth/callback` token bridge.

These run against the **real stack** (web + API + SurrealDB + Mailpit) — the
same `docker compose` stack you use for dev — so they catch UI _and_ API
contract breaks together.

## Run it

From the repo root:

```bash
pnpm e2e:up                 # docker compose up -d (api, web, db, mailpit, …)
pnpm test:e2e               # run the suite
pnpm --filter @pendi/web test:e2e:report   # open the HTML report
```

The first `pnpm test:e2e` after a fresh checkout installs the Chromium build:

```bash
pnpm --filter @pendi/web exec playwright install chromium
```

The global setup waits for the web and API to answer and tells you to run
`pnpm e2e:up` if they aren't. Each test makes a **unique account**, so no DB
reset is needed between runs.

## What's covered

| Spec                  | Covers                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------- |
| `onboarding.e2e.ts`   | Full 5-step (3-act + review) happy path; add/edit/remove commitments; validation gates |
| `login.e2e.ts`        | Email + password login; wrong-password error                                           |
| `oauth.e2e.ts`        | Provider button visibility; social hand-off URL; callback routing                      |
| `verify-email.e2e.ts` | Opt-in: the prod email-verification gate (see below)                                   |

## Configuration

Override endpoints via env vars (defaults shown):

- `E2E_WEB_URL` — `http://localhost:5173`
- `E2E_API_URL` — `http://localhost:3000/api`
- `E2E_MAILPIT_URL` — `http://localhost:8025`

`verify-email.e2e.ts` is skipped unless the API runs with
`REQUIRE_EMAIL_VERIFICATION=true` **and** you set `E2E_REQUIRE_VERIFICATION=1`.

## Notes on OAuth

A real Google/Discord login can't be automated in CI. The suite instead asserts
the flow **starts** correctly (the app hands off to the provider with the right
`redirect_uri`) and that the `/auth/callback` bridge **adopts the returned
token** and routes the user (new → onboarding, returning → day view, error →
login). Provider buttons only render when the API has those providers
configured, so the start tests skip themselves when none are.
