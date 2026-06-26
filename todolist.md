# Privacy Policy — claims to satisfy

Internal checklist. The public privacy policy (`apps/pendi/web/src/routes/privacy/+page.svelte`)
makes promises that the code, infra, and Play Console config must actually back up.
Each item below is something to do/verify so a claim isn't an overstatement.

Last reviewed: 2026-06-19

> **Update (2026-06-19, PR #27):** age 16+ floor, signup consent checkboxes, a Terms of
> Service page, in-app Privacy/Terms links, and a complete deletion purge are now implemented.
> The privacy policy now lives at `@pendi/app-core/pages/privacy` (web+native routes), not the
> old web-only path referenced below. Remaining open items are unchecked.

---

## 🟢 Done in PR #27

- [x] **Account-deletion purge completed.** `purge.service.ts` now also erases `health_snapshot`,
      `pursuit`, `cycle_log`, and `day_copy`. (`feed`/`feed_item` are shared catalogs — the
      user-owned `feed_sub` was already purged. Re-verified against `schema.ts`.)
- [x] **Privacy policy linked in-app** — Settings → About → Legal links to `/privacy` and `/terms`.
- [x] **Age 16+ enforced** — schema floor + signup checkbox; **consent recorded** on the profile.
- [x] **Terms of Service** page added at `/terms` (web + native).

## 🔴 Blocking — still open

- [ ] **Privacy contact inbox must exist.** Policy uses `privacy@pendi.app`. Either stand up that
      mailbox/alias or change the address to one that's actually monitored (app default sender is
      `hello@pendi.app`). A privacy contact that bounces fails Google Play's User Data policy.
- [ ] **Terms §10 governing law** has a `[Specify the governing jurisdiction]` placeholder — fill it.

## 🟢 Done in PR #27 — teen-audience safety (added 2026-06-19)

- [x] **Min age 13** (was 16) — schema, consent checkbox, privacy/terms copy.
- [x] **User blocking** — `user_block` table; block from contact info; unblock in
      Settings → Account; enforced on DM send; blocking severs the friendship.
- [x] **Reporting** — `content_report` table; report a message (per-bubble) or a
      person (contact info); idempotent per target.
- [x] **Admin moderation** — Reports + Blocks + human Messages registered as admin
      resources (review queue, read/remove content, action users; audited).
- [x] **RSS 18+** — AdultGuard on feeds API + `recommend_feeds` refusal + reader redirect.
- [x] Friends-only messaging confirmed (DM=accepted friendship, circle=membership).

## 🟠 Play Console — TEEN audience (changed: now targeting 13+)

> Target audience changed from "exclude minors" to **13+ students**. This pulls Pendi
> into Google Play's stricter teen/child policies — the forms are filled, but in Console:

- [ ] **Target audience & content** → select age bands **13–15, 16–17, 18+** (include
      minors 13+). Do NOT include "12 & under". Complete the resulting extra questions.
- [ ] Confirm the **IARC** + **content rating** answers match the filled PDFs
      (ESRB Teen / USK 12 / PEGI PG; block/report/moderation = Yes).
- [ ] Data safety form + privacy URL.

## 🟠 Required for Play submission

- [ ] **Publish the policy at a stable, public, non-geofenced URL** (no PDF). e.g.
      `https://app.pendi.io/privacy`. Confirm it loads for logged-out visitors and isn't behind auth. - Note: the web app is SPA (`ssr=false`); page renders client-side. If a reviewer/crawler needs
      static HTML, consider prerendering just this route.
- [x] **Link the policy inside the app** — done (Settings → About → Legal).
- [ ] **Paste the URL into Play Console** → App content → Privacy policy.
- [ ] **Target audience & content** → see the TEEN section above (13+ bands). The old "exclude
      children" guidance is superseded by the 13+ pivot.
- [ ] **Fill the Data safety form** to match this policy exactly (collection, sharing, security,
      deletion). Mismatches are a common rejection reason.
- [ ] **Account deletion disclosure** — Play wants a way to request account + data deletion. In-app
      deletion exists (Settings → Account → `auth.deleteAccount`). Confirm it's discoverable; consider
      a web deletion path or instructions for users who can't open the app.

## 🟡 Health data (Apple HealthKit / Android Health Connect)

- [ ] **iOS Info.plist usage strings** present and accurate: `NSHealthShareUsageDescription`
      (and `NSHealthUpdateUsageDescription` only if writing — we don't, so it can be omitted).
- [ ] **HealthKit entitlement** enabled in the iOS target (see memory: consumer setup).
- [ ] **Android Health Connect** privacy-policy declaration + the in-app rationale screen required by
      Health Connect review; confirm only read permissions are requested.
- [ ] Confirm the policy's promise holds in code: **raw samples never leave the device**, only the
      compact `health_snapshot` summary is uploaded (`apps/pendi/api/src/health/health.controller.ts`).
- [ ] Confirm health data is **not** used for ads/marketing/data-mining (policy §4) — true today; keep
      it true (don't feed health data to any analytics).

## 🟡 Security claims (§8)

- [ ] **TLS/HTTPS in production** for the hosted API + web. Release Android builds already disable
      cleartext, so `PROD_URL` must be https — keep it that way.
- [ ] **Password hashing** — verify Better Auth uses a salted, slow hash (scrypt/bcrypt) as the policy
      states "salted hash." (`apps/pendi/api/src/auth/better-auth.ts`.)
- [ ] **Backups** — policy §7 mentions "encrypted backups for a limited period." Either ensure DB
      backups are actually encrypted with a defined retention, or soften that sentence to match reality.
- [ ] Access controls: confirm only necessary systems/people can reach SurrealDB and secrets.

## 🟡 Third-party / sub-processor accuracy (§5, §6)

- [ ] Confirm the **live** sub-processor list matches the policy: Anthropic, Google/Discord OAuth,
      email provider (Resend in prod? confirm `MAIL_TRANSPORT`), TMDB, IGDB/Twitch, AniList,
      Open Library, How Long To Beat, Open-Meteo. Remove any not actually used in prod; add any missing.
- [ ] Verify AI requests **never include passwords or other users' private data** (policy §5) — spot-check
      `packages/ts/agent/src/context.ts` context block.
- [ ] If/when an analytics or crash-reporting SDK is added later, **update this policy and the Data
      safety form** before shipping it.

## 🟢 Legal/process commitments

- [ ] **DSAR process** — have a way to action access/export/delete/correction requests sent to the
      contact email (GDPR/CCPA, policy §9). Even a lightweight internal runbook.
- [ ] **Children (§10)** — decide on age handling; we claim not directed to under-13s and no knowing
      collection. Ensure store age rating is consistent.
- [ ] **International transfers (§11)** — note where data is actually processed (server region,
      Anthropic, email provider) and that it's covered by the "appropriate safeguards" wording.
- [ ] **Effective date / change log** — bump the date in the page on material changes; notify in-app
      where appropriate (§12).

## ℹ️ Notes

- This file is an internal working checklist, not legal advice. Have a human (ideally counsel) review
  the published policy before relying on it for store submission.
- Keep the policy, the Play Data safety form, and the actual code in sync — drift between the three is
  the usual cause of rejection and of misleading users.
