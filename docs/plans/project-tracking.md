# Project Tracking — Research & Implementation Plan

**Audience:** the Fable model, picking this up cold to research and build the feature.
**Author's role:** this plan was written by another model after a full read of the
codebase; it is grounded in real files and patterns. Trust the file paths, but
re-verify anything that looks stale before you lean on it.

---

## 0. How to use this document

You are building **project tracking** in Pendi: a way for a user to track a personal
(or, on the hosted instance, a group) _project_ — a goal broken into ordered steps,
each with an effort estimate and a timeline, that Pendi schedules into real days.

Work it in **phase gates**. Do not start writing code until Phase A is done and the
user has signed off on the domain model.

- **Phase A — Research** (§4). You fetch and digest the project-management and
  time-management literature, then write a research memo that pins down the _exact_
  formulas the engine will use. **No code in this phase.**
- **Phase 1 — Deterministic single-user core** (§6). The floor: works on-device with
  zero AI keys and zero server.
- **Phase 2 — Hosted group collaboration** (§7). Server-only; task division across
  people.
- **Phase 3 — AI optimization layer** (§8). Accelerators on top of the deterministic
  floor.

Ship Phase 1 before touching 2 or 3. Each phase is independently useful.

**Before Phase 1, get the user to sign off on §5 (the domain model).** It's the one
decision that's expensive to change later.

---

## 1. Vision

Pendi already has **pursuits** — single-goal or watchlist-based trackers ("finish this
game", "read this book"). They lean casual/leisure and track _one_ progress number.

**Projects are the structured, deadline-driven sibling.** An individual has personal
projects — ship a side app, renovate a room, write a thesis — that are:

1. **Multi-step.** A goal decomposes into ordered steps (a work-breakdown structure),
   with dependencies (step B can't start until step A is done) and a desired timeline
   per step.
2. **Deadline-driven.** The whole project has a target date; the engine works backward
   and forward to see whether the plan fits, and schedules step-work into real days
   honoring the user's available time.
3. **Deterministic first.** With zero AI keys, a user can hand-define the goal, the
   steps, their order, per-step effort, and a per-day time budget, and the engine
   produces a real schedule. This is non-negotiable (see §2).

Three layers, built in order:

| Layer                    | What it does                                                                                                                                                                                                                                                                         | Where it runs                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| **Deterministic engine** | User defines goal → steps → order → per-step effort/timeline + a per-day time budget; the engine distributes the work across days, respects dependencies + capacity, projects a finish date, and flags risk.                                                                         | Everywhere (server + on-device). Zero AI, zero server needed. |
| **Social / group**       | On the hosted instance only: set up a group project, divide tasks among members, dedicate each person's time, track shared progress.                                                                                                                                                 | Hosted only (server-backed).                                  |
| **AI optimization**      | Helps decompose a goal into steps, estimate effort, infer skills/availability from natural language ("I'm specialized in programming, I can give 3h/day"), and propose a task division. It **prefills editable forms and refines the deterministic plan; it never owns the result.** | Wherever an AI key exists (hosted key or on-device BYOK).     |

The AI vision the user described — "divide tasks by each person's time availability,
the project deadline, and user comfort/specialization" — is delivered as a
**deterministic resource-constrained scheduler** that AI _feeds_ (skill inference, effort
estimates, a proposed split), not as an AI that does the math. The math is the engine's;
AI turns fuzzy human input into the structured input the engine consumes. This is how
every existing Pendi capability is built, and it's a hard rule (§2).

---

## 2. Non-negotiable principles (Pendi invariants)

These are enforced structurally across the codebase. Violating them will get the work
rejected. Read `CLAUDE.md` / `AI.md` and `DESIGN.md` in full before you start.

| Invariant                          | What it means for this feature                                                                                                                                                                                                                                                                                                | Reference                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **AI is a feature, never a gate.** | The deterministic engine must produce a complete, useful project schedule with _zero_ AI keys. Every AI tool must map 1:1 to a manual form the user could fill by hand. Prefilled step lists / effort estimates / task splits are _editable prefills_, never final answers; the user's edit always wins.                      | `AI.md:79-99`                          |
| **Local parity via shared code.**  | Domain math lives in `@pendi/engine` (pure, no I/O), persistence in `@pendi/data` (SurrealDB repos). The hosted API and the on-device Tauri app call the _same_ engine functions and the _same_ repos, so behavior is byte-identical. Never fork logic between server and local.                                              | every feature                          |
| **Group = hosted-only.**           | The single-user project surface works on-device (gate with `isLoggedInOrLocal()`). The _group/collaboration_ surface is server-backed only (gate with `serverBacked()`, stub with `serverOnly('Projects')` in the native local adapter). There is no server-side mode check; standalone clients simply never call the server. | §7, `auth.svelte.ts:511`               |
| **Engine purity.**                 | No `Date.now()` / `Math.random()` / `new Date()` in the engine. Inject the reference instant, `now()`, `today()`, `uuid()` as parameters/ports. Identical inputs → identical output (required for tests + resume).                                                                                                            | `engine/index.ts:1-5`                  |
| **Forms.**                         | Every form is `sveltekit-superforms` + shadcn `Form` with a zod schema from `@pendi/types` as the source of truth. Never hand-roll a form.                                                                                                                                                                                    | §6, `pursuit-editor.svelte`            |
| **Modals.**                        | Add/create/edit surfaces use the shared `ResponsiveModal` (`@pendi/ui/responsive-modal`), never a bare `Dialog`.                                                                                                                                                                                                              | `DESIGN.md`, `responsive-modal.svelte` |
| **Calendars / dates.**             | User-facing dates use `@internationalized/date` + the shadcn Calendar primitives, never raw `Date` math. For a timeline view, reuse/fork `@pendi/ui/day-plan-calendar`.                                                                                                                                                       | `day-plan-calendar.svelte`             |
| **Component vocabulary.**          | shadcn-svelte via `@pendi/ui`. Don't hand-roll what shadcn covers. Add components with `pnpm --filter @pendi/ui add <component>` (see the `adding shadcn components` note re: the CLI overwrite-prompt hang).                                                                                                                 | `DESIGN.md`                            |
| **Warm tone.**                     | No streaks-as-pressure, no guilt, no manufactured urgency. A behind-schedule project gets an honest, kind nudge and options ("the choice is yours"), never a red-alarm. **No em dashes in UI copy** (en-dash ranges OK; comments/docs untouched).                                                                             | `DESIGN.md`, user feedback             |
| **Commits.**                       | No AI attribution of any kind (no `Co-Authored-By`, no "generated with"). The human owns the commit.                                                                                                                                                                                                                          | `AI.md`                                |
| **MarkItDown.**                    | In Phase A, every PDF/DOCX/etc. must be run through MarkItDown before you read it (`markitdown src.pdf -o src.md`); save the `.md` beside the source.                                                                                                                                                                         | `AI.md`                                |

---

## 3. The codebase as it stands (grounding map)

You don't need to rediscover this. All paths are relative to the repo root
`/Users/sosweetham/projs/whiff-tech/pendi`.

### 3.1 Monorepo shape

- `apps/pendi/api` — NestJS API (hosted server).
- `apps/pendi/web` — SvelteKit web shell; `apps/pendi/native` — SvelteKit + Tauri shell.
  Both are thin: each route just mounts a shared page, e.g. `apps/pendi/{web,native}/src/routes/life/+page.svelte` is `<Life />` importing `@pendi/app-core/pages/life`.
- `packages/ts/types` — zod schemas + inferred types, one file per domain under
  `src/`, re-exported by the `src/index.ts` barrel.
- `packages/ts/data` — SurrealDB entities + repositories (shared by API + native).
- `packages/ts/engine` — pure deterministic domain logic (shared server + local).
- `packages/ts/agent` — the entire AI layer (tools, loop, prompt-builders), shared by
  server + on-device.
- `packages/ts/client` — typed HTTP client (`PendiClient`).
- `packages/ts/app-core` — all shared Svelte pages + components + the `api` port.
- `packages/ts/ui` — shadcn-svelte primitives + custom components (`@pendi/ui/*`).

### 3.2 Pursuits — the closest existing template (copy this slice)

Pursuits are the single best analog. Study the whole vertical slice before designing:

- **Types:** `packages/ts/types/src/pursuits.ts` — `Pursuit`, `PursuitProgress`,
  `PursuitLogEntry`, `PursuitStatus`, `CreatePursuitRequest`, `UpdatePursuitRequest`,
  `ReorderPursuitsRequest`, `LogPursuitProgressRequest`, entity and DTOs in the one
  file. Note the `nature` tags (`personal|social|obligation|leisure`), `targetDate`,
  `log[]`, `sortOrder`, `status`.
- **Data/repo:** `packages/ts/data/src/repositories/pursuits.repository.ts` — extends
  `base.repository.ts`; table `pursuit`; user-scoped via
  `USER_WHERE = "(user = $uid OR user = type::record('user', $uid))"`; every row parsed
  through the zod entity; `clearCompletion` uses `SET completedAt = NONE` because MERGE
  can't unset.
- **Schema registration:** `packages/ts/data/src/schema.ts` — `DEFINE TABLE IF NOT
EXISTS pursuit SCHEMALESS;` (`:37`) + indexes (`:86`). Schemaless tables + indexes
  only; **no DEFINE EVENTs**.
- **Repo wiring:** `packages/ts/data/src/index.ts` (export) +
  `create-repositories.ts` (add to `PendiRepositories` + `createRepositories`).
- **API:** `apps/pendi/api/src/pursuits/` — `pursuits.controller.ts` (`@Controller`,
  `@UseGuards(AuthGuard)`, `@CurrentUserId()`, every body `.safeParse`d),
  `pursuits.service.ts` (the single mutation path; imports math from `@pendi/engine`),
  `pursuits.module.ts`, `pursuits.repository.ts` (a 1-line re-export shim of the
  `@pendi/data` class). API repos are provided by the global `apps/pendi/api/src/db/db.module.ts`
  (`simpleRepos` array).
- **Client:** `packages/ts/client/src/index.ts` — the Pursuits method group (`:953-1086`),
  each method zod-validates the response.
- **UI:** `packages/ts/app-core/src/lib/pages/life.svelte` (the "Life" hub, three tabs);
  `components/goals/pursuits-section.svelte` (the shelf, drag-reorder, LifeSection);
  `components/goals/pursuit-editor.svelte` (ResponsiveModal + superForm create/edit);
  `components/goals/pursuit-card.svelte` (one-tap log, pace feedback, finish-push).
- **Local parity:** `apps/pendi/native/src/lib/local/local-core.ts` reproduces
  `PursuitsService` by calling the same engine functions; `local-api.ts` wires it into
  the on-device `PendiApi`.

### 3.3 The engine (deterministic scheduling primitives you'll reuse)

`packages/ts/engine/src/` — barrel in `index.ts`. Key modules:

- **`schedule.ts`** — the core day generator. `buildBaseSchedule(profile)` lays anchors
  then places goals into free slots; `expandSchedule(...)` is a fixed _priority cascade_
  that, per day, resolves conflicts then places blocks in order:
  `placeExamPractice` (`:1117`) → `placePursuitBlock` → `placeReleaseBlock` →
  `placePracticeReviewBlock` → `placeNapBlock`. **Your `placeProjectBlock` slots into
  this cascade.** Also here: `spreadDays(n)` (spreads N sessions evenly across the week),
  `computeBalance` (waking-span split into obligated/personal/free), and the reusable
  **free-window sweep** (build sorted busy intervals, find the largest consolidated free
  gap up to the wind-down rim).
- **`pursuits.ts`** — the deadline arithmetic you'll mirror:
  `pursuitRemainingMin` (`:176`), `paceNeededMinPerWeek(p, date)` (`:206`,
  = `remaining / max(1, daysToDeadline) * 7`, the "how much per day to hit the
  deadline" formula), `recentPaceMinPerWeek` (`:201`, observed pace over 14 days),
  `projectedFinishDate` (`:214`). Also **`placePursuitBlock`** (`:583`) — the closest
  analog to placing one deadline-driven session into free time, with a
  WSJF/RICE-shaped selector (under-served budget leads, goal-distance + nearest-deadline
  break ties). And **`obligatedCeilingFor(profile)`** (`:372`) — the hard cap on how much
  obligated/work time a wake→sleep cycle can hold. **Project sessions are `kind:"work"`
  and count against this ceiling.**
- **`exam-planner.ts`** — the **orchestrator/adapter pattern** to copy for a shared
  planner. `createExamPlanner(ports, presets)` (`:226`) takes an `ExamPlannerPorts`
  interface (repos + `now()/today()/uuid()` + schedule helpers, `:57-94`) so the
  identical create/update/confirm/remove logic runs on the server _and_ on-device with
  no forking. Also note its "extend the resolved blocks, never rebuild the base"
  contract (`persistStandingBlocks`, `:238`) — your project scheduler must follow the
  same "extend, don't replace" discipline. NB: this file is CRUD orchestration, **not**
  the time-distribution algorithm.
- **`retention.ts`** — spaced-practice math (FSRS-lite forgetting curve). Contains
  **`examRidgelineDates(startISO, examISO, {sessions, leadDays})`** (`:129`) which
  distributes N sessions from now to a deadline with **expanding gaps (denser early,
  sparser toward the deadline)** using the Cepeda 2008 ridgeline `f = (i/(n-1))^1.5`.
  **It is fully implemented, exported, and tested but has ZERO callers.** It's a
  ready-made deadline-tapered date distributor — a candidate building block, though note
  projects usually want _dependency-constrained_ distribution rather than
  learning-retention spacing, so treat it as a reference, not a drop-in.
- **`urgency.ts`** — Taskwarrior/WSJF urgency:
  `urgencyScore = priorityMultiplier(P0..P3 → 4..1) × deadlineUrgency(hyperbolic decay,
0.15 floor when undated)`. Pure; caller passes the reference instant. This is the
  natural primitive for prioritizing competing steps/projects and for the day-plan
  "round out your day" surface.
- **`fulfillment.ts`** — `composeFulfillment(...)` (`:169`), the keyless "round out your
  day" recommender producing `keep` rows (surface already-placed blocks) and `reach`
  rows (unmet needs). Projects should contribute a `keep` row when a session is placed
  and optionally a `reach` row when a project is falling behind.
- **`catalog.ts`** — single source of truth for tuning constants (`PURSUIT_TUNING`,
  `QUOTA_TUNING`, `RETENTION_TUNING`). Add a `PROJECT_TUNING` block here.
- **Capacity model ("cycles, not days"):** the engine reasons in wake→sleep→wake cycles,
  not calendar days. `obligatedCeilingFor` caps obligated time per cycle; `computeBalance`
  / `quotaReportFor` report planned vs target; `cycle-donut.ts` renders the split.

### 3.4 The AI layer (accelerators, never gates)

`packages/ts/agent/src/` — one shared, transport-agnostic package used by both the
hosted API and the on-device BYOK client.

- **Tool contract:** `ports.ts` defines `LlmTool` (`:180` — `{ declaration, run }`),
  `ToolCtx` (`:151` — the runtime-agnostic port bag with sub-ports like `pursuits`,
  `todos`, `exams`), and `ToolOutcome` (`:171` — `{ result, summary, mutatedDate? }`).
- **Tools:** one-per-file `packages/ts/agent/src/tools/*.llm.tool.ts`, registered in
  `tools/index.ts` (`LLM_TOOLS` array). Each is: a zod `Input` schema (mirrors the manual
  form 1:1), an Anthropic `declaration` (name + heavily-prompted description +
  input_schema), and a `run(ctx, input)` that parses then calls only `ctx.*` ports. Best
  templates to copy: `create-pursuit.llm.tool.ts`, `create-todo.llm.tool.ts`,
  `plan-exam-prep.llm.tool.ts` (its doc literally says "Mirrors the exam form 1:1").
- **The refine seam:** `packages/ts/agent/src/refine.ts` — _pure prompt-builders +
  parsers_ (system string, user string, parser) for the accelerators (suggestions,
  motivator line, amenity enrichment). No transport, so server + on-device share one copy
  and can't drift. The key idiom is **`mergeEnrich(floor, aiParsed)`**: AI is layered
  _over_ a deterministic floor, so the engine always owns the result.
- **The suggest service:** `apps/pendi/api/src/suggest/suggest.service.ts` — the "AI
  refines but never owns" pattern. Model = `claude-haiku-4-5` (cheap tier), a
  `client === null` guard when no key, per-call caching (`CacheService`), and **every
  method has a deterministic floor that is also the no-key fallback**. Endpoints in
  `suggest.controller.ts` (`POST suggest`, `POST exams/suggest` — the "✨ Autofill"
  button, `POST plans/assess` — a Haiku "judge" for whether a manual edit warrants an AI
  re-tune).
- **Chat orchestration:** `packages/ts/agent/src/loop.ts` (`runChatTurn`) turns natural
  language into validated tool calls (with a guardrail that forces a real tool call when
  the model _claims_ an action but ran none). Server wiring:
  `apps/pendi/api/src/chat/chat.service.ts`. On-device wiring:
  `apps/pendi/native/src/lib/local/local-chat.ts` + `local-tool-ctx.ts` (routes ports
  through `LocalCore` so the chat door and the manual door can't drift).
- **Models & keys:** chat = `claude-opus-4-8`; suggest/classify = `claude-haiku-4-5`.
  Hosted uses `ANTHROPIC_API_KEY`; on-device uses a BYOK store
  (`apps/pendi/native/src/lib/byok.svelte.ts`) + a browser Anthropic client
  (`browser-client.ts`) that issues requests through the Tauri host fetch.
  Routing/fallback lives in `apps/pendi/api/src/llm/model-hub.service.ts`.
  **When you touch anything LLM-shaped, read the `claude-api` skill first** for current
  model ids / params — don't answer from memory.

### 3.5 Social / hosted (the group template = circles)

`apps/pendi/api/src/circles/` + `packages/ts/data/src/repositories/circles.repository.ts`.

- **Membership by composite id:** `circle_member` has a natural composite id
  `[circleId, userId]` (`UPSERT type::record('circle_member', [$cid, $uid])`). Roles are
  `owner|member`; enforcement helpers `requireMember` / `requireOwner`. This is exactly
  the shape for `project_member`.
- **Derived conversation ids:** conversations are never stored; ids are computed
  (`dm:<a>:<b>`, `circle:<id>`) — `types/src/messages.ts`, and
  `MessagesService.audienceOf` resolves the audience on demand. A project thread would be
  `project:<projectId>` with `audienceOf` calling the project-member repo.
- **Realtime:** SSE, one per-user stream. `RealtimeService.emitToUsers(ids, event)`
  (`realtime.service.ts`); coarse `RealtimeEvent` union (`types/src/chat.ts`); the client
  refetches the slice on receipt (`live.ts`, `onLive(type, handler)`). Fan-out idiom:
  after a mutation, resolve affected user ids and emit. "Task assigned to you" =
  `emitToUser(assigneeId, event)` + a `NotificationsService` push.
- **Hosted-only gating (client-side only):** there is **no** server mode check. The
  native `local-api.ts` implements the full `PendiApi` shape and stubs server-bound
  methods with `serverOnly('Projects')` (throws `ServerRequiredError`) or calm empties
  (`async () => []`). UI wraps group surfaces in `{#if serverBacked()}` where
  `serverBacked() = mode === 'hosted' || mode === 'self-hosted'`. The single-user surface
  uses `isLoggedInOrLocal()` instead so on-device isn't kicked to a guest screen.

### 3.6 The "add a feature" file checklist (from the pursuits/circles slices)

1. `packages/ts/types/src/<domain>.ts` — zod entities + request DTOs, plus the
   `src/index.ts` barrel line if the domain is new.
2. `packages/ts/data/src/repositories/<feature>.repository.ts` — extend `BaseRepository`,
   copy the `USER_WHERE` + zod-parse idioms.
3. `packages/ts/data/src/schema.ts` — `DEFINE TABLE IF NOT EXISTS ... SCHEMALESS;` +
   `DEFINE INDEX ...`.
4. `packages/ts/data/src/index.ts` + `create-repositories.ts` — export + register.
5. API: `apps/pendi/api/src/db/db.module.ts` (add to `simpleRepos`); new
   `apps/pendi/api/src/<feature>/{controller,service,module,repository-shim}.ts`; register
   the module in `app.module.ts`.
6. `packages/ts/client/src/index.ts` — the endpoint-group methods (zod-validated).
7. `apps/pendi/native/src/lib/local/local-api.ts` (+ `local-core.ts` if shared with chat)
   — local implementation against the repo with `LOCAL_USER`; `serverOnly(...)` the
   server-bound parts.
8. UI: `packages/ts/app-core/src/lib/pages/<feature>.svelte` and/or
   `components/.../<feature>-section.svelte` + `<feature>-editor.svelte`; thin route
   shells in `apps/pendi/{web,native}`; add to nav.
9. Engine: put the domain math in `packages/ts/engine/src/` so server + local stay
   identical.
10. Tests: engine `*.test.ts` (vitest, in-memory ports, fixed dates), plus a Playwright
    e2e (see `apps/pendi/web/e2e/local-parity.e2e.ts` and the onboarding suite).

---

## 4. Phase A — Research (do this first; no code)

The user explicitly wants the scheduling/allocation math grounded in real
project-management and time-management research, not invented. **You** do this research
(the author of this plan deliberately fetched nothing). Pendi's engine already cites its
sources in code comments (Kivetz 2006, Cepeda 2008, Battig 1966, FSRS, WSJF) — match that
rigor: every formula the engine ends up using should trace to a citation in the memo.

### 4.1 How to research

- Prefer authoritative primary sources: the **PMBOK Guide**, Goldratt's _Critical Chain_,
  the original CPM/PERT papers, peer-reviewed RCPSP surveys, and well-known practitioner
  references (Reinertsen's _Principles of Product Development Flow_ for WSJF/queueing,
  Vacanti/Actionable Agile for flow metrics + Monte Carlo).
- **Run every PDF/DOCX/PPTX through MarkItDown first** (`markitdown src.pdf -o src.md`) and
  read the Markdown. Save the `.md` beside the source. Use `WebSearch`/`WebFetch` for
  articles and the `deep-research` skill if you want a fanned-out, cited survey.
- For each topic below, extract: the **exact formula / algorithm**, its **inputs**, its
  **assumptions/limits**, and **how it maps to a Pendi engine primitive**. If a technique
  is NP-hard (RCPSP), capture the standard **heuristics** (priority rules), not just the
  exact model.

### 4.2 Topics to mine (and what to extract)

1. **Work Breakdown Structure (WBS) & decomposition.** How goals decompose into
   deliverables → work packages → tasks; the "8/80 rule" and other granularity heuristics.
   → _Maps to:_ the shape of `ProjectStep`, and the AI decomposition prefill.

2. **Estimation.**
   - **Three-point / PERT estimation:** `te = (O + 4M + P) / 6`, `σ = (P − O) / 6`,
     variance for aggregating uncertainty.
   - **Story points / velocity** (Agile) and reference-class forecasting.
     → _Maps to:_ per-step effort estimate + an uncertainty band; the AI effort-estimate
     prefill; buffer sizing.

3. **Scheduling with dependencies — CPM (Critical Path Method).** Forward pass (earliest
   start/finish), backward pass (latest start/finish), **total float / slack**, critical
   path identification. → _Maps to:_ which steps are critical (no slack, must not slip)
   vs. have slack (can flex); drives step priority in `placeProjectBlock`.

4. **PERT & probabilistic finish.** Expected project duration + variance along the
   critical path; and **Monte Carlo simulation** for a completion-date distribution from
   per-task uncertainty and/or historical throughput. → _Maps to:_ an honest "you'll
   likely finish between X and Y" instead of a false-precision single date. (A small,
   seeded Monte Carlo is fine — remember engine purity: seed it, don't use `Math.random()`
   unseeded.)

5. **Critical Chain Project Management (CCPM, Goldratt).** Resource-constrained critical
   chain; **aggregating per-task safety into a single project buffer** (and feeding
   buffers) instead of padding every task; **buffer consumption / fever charts** as the
   health signal; Parkinson's Law, Student Syndrome, and why multitasking hurts. → _Maps
   to:_ the on-track/at-risk signal (green/yellow/red by buffer burn), and the warm nudge
   language. This is likely the **primary framework** for the individual scheduler because
   it's explicitly about limited capacity + a deadline + human behavior.

6. **Flow / queueing.** **Little's Law** (`WIP = throughput × cycle time`), Kanban **WIP
   limits**, and **WSJF (Weighted Shortest Job First) / cost of delay** (Reinertsen). Pendi
   already uses WSJF-shaped scoring (`urgency.ts`, `placePursuitBlock`). → _Maps to:_
   capping concurrent in-progress steps (avoid thrash), and prioritizing which step gets
   today's session.

7. **Resource-Constrained Project Scheduling (RCPSP) with skills.** The formal problem
   (tasks + precedence + limited resources + skills → schedule minimizing makespan) and
   the practical **list-scheduling heuristics** (priority-rule methods: latest-start,
   most-total-successors, min-slack; serial vs parallel schedule generation schemes;
   min-completion-time / load-balancing assignment). → _Maps to:_ the **group task-division
   engine** (§7): assign each task to a skilled member so as to minimize the projected
   finish, respecting each member's daily capacity and time off.

8. **Skill / productivity factors.** How proficiency changes effort (COCOMO-style
   productivity multipliers; the simple "expert vs novice" factor). → _Maps to:_ the
   "user comfort/specialization" input the user described — a per-member, per-skill effort
   multiplier.

9. **Earned Value Management (EVM).** Planned Value, Earned Value, Actual, **SPI = EV/PV**,
   **CPI = EV/AC**. → _Maps to:_ the progress-vs-plan health readout (a schedule
   performance index the UI can show as "ahead / on track / behind").

10. **Personal time management.** Time-blocking / calendar-blocking; Pomodoro (session
    sizing + breaks); Parkinson's Law and buffer discipline; deep-work session length.
    → _Maps to:_ session-length clamps, break spacing, mapping effort into calendar blocks
    (the engine already models time-blocking; align the vocabulary).

### 4.3 Phase A deliverable

A research memo at `docs/research/project-management.md` (save any source `.md` files under
`docs/research/sources/`). It must contain, for the engine's use:

- The chosen **estimation** approach (recommend PERT three-point) with the exact formula.
- The chosen **individual scheduling** approach (recommend a forward capacity-fill with
  CPM float for priority + a CCPM project buffer for the health signal), specified as a
  step-by-step algorithm with all formulas.
- The chosen **group allocation** heuristic (recommend priority-rule list scheduling with
  skill-matched min-completion-time assignment), specified as an algorithm.
- The chosen **health/risk signal** (recommend CCPM buffer burn + EVM SPI), with formulas
  and the green/yellow/red thresholds.
- The chosen **forecast** (recommend a seeded Monte Carlo over per-step PERT variance, or
  a simpler critical-path PERT interval if Monte Carlo is over-scope for v1).
- A **citations list** so each engine constant/formula can carry a comment like the
  existing engine modules do.
- A short **"what we deliberately leave out of v1"** list (keep scope honest).

**Gate:** present the memo + the §5 domain model to the user and get sign-off before
Phase 1.

---

## 5. Proposed domain model (refine in Phase A, then confirm with the user)

These are proposed shapes described as field specs (not code). Ground the final zod
schemas in the pursuit/circle conventions (`nature`, `status`, `sortOrder`, `log`,
`USER_WHERE`, composite ids).

### 5.1 `Project` (new `project` table)

- `id`, `user` (owner), `title` (1..120), `description?` (freeform, gives AI context),
- `domain?` — a light freeform/enum label ("software", "writing", "home", …) used only to
  give the AI decomposition better context; never gates anything,
- `targetDate?` (iso date, the deadline),
- `status` — `active | done | shelved | archived` (reuse `PursuitStatus` shape),
- `nature` — default `["obligation"]` (projects are obligation-leaning; sessions count
  against `obligatedCeilingFor`),
- `dailyBudgetMin?` — the user's declared per-cycle time budget for _this_ project (the
  "x hours a day" input); when unset the engine derives a share of free capacity,
- `workingDays?` — which weekdays to schedule this project on (default = engine's
  `spreadDays`),
- `sortOrder?`, `log: ProjectLogEntry[]` (signed deltas / notes, like `PursuitLogEntry`),
- `createdAt`, `completedAt?`,
- **(hosted only)** `circleId?` — optionally back a group project with an existing circle's
  roster, OR carry its own membership via `project_member` (decide in Phase A; carrying its
  own membership is more flexible and mirrors `circle_member`).

### 5.2 `ProjectStep` (new `project_step` table — separate, not inline)

Keep steps in their own table (not an inline array on the project) because they are
individually reorderable, have dependencies, get their own realtime events, and (in group
mode) carry an assignee. This still preserves local parity (single-user just never sets an
assignee).

- `id`, `project` (parent id), `user` (owner, for `USER_WHERE`),
- `title` (1..160), `note?`,
- `order` (int) / `sortOrder`,
- `dependsOn: string[]` — ids of steps that must finish first (a DAG; validate acyclic),
- **effort** — either a single `estimateMin` or a PERT triple
  `{ optimisticMin, likelyMin, pessimisticMin }` (Phase A decides; PERT triple is richer
  and feeds the forecast),
- `status` — `todo | in-progress | done | blocked` (blocked is derived from `dependsOn`),
- `progressMin?` — logged effort so far (for EVM / pace),
- `targetDate?` — optional per-step desired date (the user's "desired timeline of each
  step"),
- **(hosted only)** `assignee?` (userId), `requiredSkill?` (string tag),
- `createdAt`, `completedAt?`.

### 5.3 `ProjectMember` (hosted only — new `project_member` table)

Mirror `circle_member` exactly: composite natural id `[projectId, userId]`, fields
`project, user, role: "owner"|"member", joinedAt`, plus the **capacity/skill profile**:

- `dailyCapacityMin` — how much time this member gives the project per cycle,
- `workingDays?`, `timeOff?: string[]` (iso dates unavailable),
- `skills: string[]` — with optional proficiency, e.g. `{ skill, level: 1..5 }`, feeding
  the effort multiplier ("user comfort/specialization").

### 5.4 Engine output types (pure, computed — not stored)

- `ProjectSchedule` — `{ perStep: Array<{ stepId, plannedStart, plannedEnd, slackDays,
sessions: Array<{ date, minutes }> }>, projectedFinish, projectedFinishRange?: {early,
late}, bufferDays, bufferConsumedPct, health: "ahead"|"on-track"|"at-risk"|"behind",
notes: string[] }`.
- **(hosted)** `ProjectAllocation` — the group version: `{ assignments: Record<taskId,
userId>, perMember: Record<userId, ProjectSchedule>, projectedFinish, loadBalance,
notes[] }`.

These are computed fresh by the engine from the stored project + steps (+ members) — like
`generateDayPlan`, nothing about the schedule is persisted except user confirmations.

---

## 6. Phase 1 — Deterministic single-user core

The floor. Must work on-device (Tauri) with **no server and no AI key**. Follow the
pursuits slice end to end (§3.2, §3.6).

### 6.1 Types (`packages/ts/types/src/projects.ts`)

Its own domain file beside `pursuits.ts`: `Project`, `ProjectStep`, `ProjectLogEntry`,
`ProjectStatus`, plus request DTOs — `CreateProjectRequest`, `UpdateProjectRequest`,
`CreateProjectStepRequest`, `UpdateProjectStepRequest`, `ReorderProjectStepsRequest`,
`LogProjectProgressRequest`. Reuse `NatureTags`, `Weekday`, `PursuitStatus`-style unions.
Validate the `dependsOn` DAG is acyclic in a `.refine`.

### 6.2 Data (`packages/ts/data`)

- `repositories/projects.repository.ts` — `ProjectRepository` (table `project`) and
  `ProjectStepRepository` (table `project_step`), copying `PursuitRepository`/
  `TodoRepository` idioms (`USER_WHERE`, zod `safeParse` + flatMap, `clearCompletion`
  via `SET completedAt = NONE` where needed). Add `listByProject(projectId, userId)` on
  the step repo.
- `schema.ts` — `DEFINE TABLE IF NOT EXISTS project SCHEMALESS;`,
  `DEFINE TABLE IF NOT EXISTS project_step SCHEMALESS;` + indexes (`project_user`,
  `project_step_project`, `project_step_user`).
- `index.ts` + `create-repositories.ts` — export + register both repos.

### 6.3 Engine (`packages/ts/engine/src`) — the heart

Create `projects.ts` (pure, cite Phase-A sources in comments), containing:

- **Pure helpers:** `sortSteps` (topological over `dependsOn`, `sortOrder` as tiebreak,
  reject cycles), `stepReadiness(step, allSteps)` (ready = all deps done), `stepEffortMin`
  (PERT `te` if a triple, else `estimateMin`), `projectProgress(project, steps)`
  (effort-weighted fraction done), `applyStepProgress` (the one shared mutation, analog of
  `applyProgressLog`), `sortProjects`.
- **`computeProjectSchedule(project, steps, capacityCtx, refDate)`** — the deterministic
  scheduler. Recommended algorithm (confirm against Phase A):
  1. Topologically order steps; compute `stepEffortMin` for each.
  2. **CPM passes:** forward pass for earliest start/finish (respecting deps), backward
     pass from the deadline for latest start/finish, → `slackDays` per step and the
     critical path.
  3. **Forward capacity fill:** walk cycles from `refDate`. Each working cycle has
     `capacityMin = min(project.dailyBudgetMin ?? derivedShare, ceilingRoom)` where
     `ceilingRoom` comes from `obligatedCeilingFor(profile)` minus already-obligated time.
     Fill the earliest _ready_ step(s) into today's capacity, honoring a WIP limit
     (Little's Law / Kanban — likely 1, at most 2 concurrent). Advance until all effort is
     placed → per-step `sessions[]` + `plannedStart/End`.
  4. **Projected finish** = last session date. Compare to `targetDate`.
  5. **CCPM buffer + health:** size a single project buffer (aggregated safety, e.g. from
     PERT variance along the critical chain), compute `bufferConsumedPct`, map to
     `health` (ahead/on-track/at-risk/behind) with Phase-A thresholds. If effort can't fit
     before the deadline, `health = "behind"` and add an **honest, kind** note offering
     options (more daily time, later date, or trim scope) — never a silent drop, mirroring
     `unplacedGoals` and the exam "the choice is yours" note.
  6. Optionally a `projectedFinishRange` from PERT variance (or a seeded Monte Carlo, if
     Phase A greenlights it — seed it; no unseeded randomness).
- **`placeProjectBlock(blocks, profile, date, curve, effectiveSleepMin, projects, steps,
excluded)`** — mirror `placePursuitBlock`/`placeExamPractice`: read today's allocation
  from `computeProjectSchedule`, pick the highest-priority ready step (least slack / WSJF),
  find a consolidated free window with the sweep, emit a `PlanBlock`
  (`kind:"work"`, `activityType:"focus"`, `category:"project"` (or reuse a suitable
  category), `natures:["obligation"]`, a stable uid like `project-<projectId>-<stepId>`).
  Register the call in `schedule.ts`'s `expandSchedule` cascade, right after
  `placeExamPractice` / alongside `placePursuitBlock`.
- **Fulfillment:** in `fulfillment.ts`, add a `keep` row when a project session is placed
  and a `reach` row when a project's `health` is at-risk/behind (using `urgencyScore` over
  the deadline).
- **Tuning:** add `PROJECT_TUNING` to `catalog.ts` (session min/max minutes, WIP limit,
  buffer ratio, health thresholds, min free-window).
- **Tests:** `projects.test.ts` (vitest, in-memory, fixed `refDate`): topological sort +
  cycle rejection, capacity fill respecting the ceiling, deadline-fits vs at-risk,
  dependency ordering, buffer/health thresholds, and `placeProjectBlock` free-fit +
  conflict-note behavior.

**Follow the `ExamPlannerPorts` adapter pattern** (`exam-planner.ts:57`) if you want a
CRUD orchestrator shared by server + local (`createProjectPlanner(ports)`), so create/
update/step mutations don't fork between the two runtimes.

### 6.4 API (`apps/pendi/api/src/projects/`)

`projects.controller.ts` (`@Controller('projects')`, `@UseGuards(AuthGuard)`,
`@CurrentUserId()`, `.safeParse` every body), `projects.service.ts` (the single mutation
path; import all math from `@pendi/engine`), `projects.module.ts`, `projects.repository.ts`
(re-export shim). Endpoints, mirroring pursuits: `GET /projects`, `POST /projects`,
`PATCH /projects/:id`, `DELETE /projects/:id`, `GET /projects/:id` (project + steps +
computed schedule), `POST /projects/:id/steps`, `PATCH /projects/:id/steps/:stepId`,
`DELETE /projects/:id/steps/:stepId`, `POST /projects/:id/steps/reorder`,
`POST /projects/:id/steps/:stepId/log`. Add the repos to `db.module.ts` `simpleRepos` and
register the module in `app.module.ts`. If any new `config.get('X')` is introduced, add it
to `docker-compose.prod.yml` + `.env.example` (prod uses an explicit env allowlist).

### 6.5 Client (`packages/ts/client/src/index.ts`)

Add the Projects method group (zod-validate every response), following the Pursuits group.

### 6.6 Local parity (`apps/pendi/native/src/lib/local/`)

- Implement the project CRUD + step mutations against `repos.projects` / `repos.projectSteps`
  with `LOCAL_USER`, in `local-core.ts` (so the chat door reuses it) and/or inline in
  `local-api.ts`'s `impl` (like the pursuits overrides). The computed schedule comes from
  the same `@pendi/engine` functions → byte-identical to the server.
- Nothing here is `serverOnly` in Phase 1 (single-user projects fully work on-device).

### 6.7 UI (`packages/ts/app-core/src/lib`)

Given the complexity (steps, dependencies, a timeline, a health readout), a **dedicated
page** is warranted, with a light entry point in the Life hub:

- `pages/projects.svelte` — the project workspace: a list of projects (cards with title,
  progress ring, health chip, next session) → a detail view per project (the ordered step
  list with drag-reorder + dependency chips, the timeline, the health/buffer readout, the
  "log progress" affordance). Gate the page body with `isLoggedInOrLocal()`. Autosave
  (debounced `$effect`, no Save button) like `goals.svelte`.
- `components/projects/project-editor.svelte`, `project-step-editor.svelte` — ResponsiveModal
  - superForm + shadcn Form, mirroring `pursuit-editor.svelte`.
- `components/projects/project-card.svelte`, `project-timeline.svelte` (reuse/fork
  `@pendi/ui/day-plan-calendar` for the timeline; `@internationalized/date` only).
- `components/goals/projects-section.svelte` (optional) — a `LifeSection` in the Life hub's
  "tending" tab that lists active projects and links to the full page.
- Thin route shells `apps/pendi/{web,native}/src/routes/projects/+page.svelte` → `<Projects />`.
  Add "Projects" to nav (`app-shell.svelte` / `app-sidebar.svelte` / `nav-pill.svelte`).
- Add client wrappers used by the page to `packages/ts/app-core/src/lib/api.ts` surface as
  needed. Keep all UI copy warm and em-dash-free.
- Consider a home-dashboard **project widget** (there's a `@pendi/widget-sdk` /
  `@pendi/widgets` system) showing the next session + health — but treat this as a
  stretch, not Phase 1 core.

**Phase 1 gate:** run the app (`/run` or the compose stack), create a project + steps by
hand on-device with no key, and confirm a real schedule + a placed day-plan block. Use the
`/verify` skill to drive the flow end to end. Add a `local-parity` e2e assertion.

---

## 7. Phase 2 — Hosted group collaboration (server-only)

Model it as a sibling of **circles** (§3.5). It must be unavailable in standalone modes
purely by client gating.

### 7.1 Data + types

- `project_member` table with composite id `[projectId, userId]` (copy `circle_member`),
  carrying the capacity/skill profile (§5.3). Add `assignee` + `requiredSkill` to
  `project_step`.
- Realtime: extend the `RealtimeEvent` union (`types/src/chat.ts`) with
  `project.changed{projectId}` and `project.task.changed{projectId, stepId, assigneeId?}`.

### 7.2 Engine — the group allocation

Add `computeProjectAllocation(project, steps, members, refDate)` to `projects.ts` (pure).
Recommended (confirm against Phase A §4.2 topic 7):

1. Topologically order tasks; compute CPM float → priority (least-slack / most-successors
   first).
2. **Skill-matched assignment:** for each task in priority order, among members whose
   `skills` cover `requiredSkill`, assign to the one who can _finish it earliest_ given
   their current load and `dailyCapacityMin` (min-completion-time list scheduling), scaling
   effort by the member's proficiency multiplier ("comfort/specialization").
3. Per-member forward-schedule with `computeProjectSchedule`'s capacity fill (honoring each
   member's working days / time off).
4. Output `ProjectAllocation` (§5.4): assignments + per-member schedules + projected finish
   - load balance + honest risk notes. The user's manual re-assignment always overrides
     the computed one (recompute the schedule, keep the assignment).
5. **This runs with zero AI** — it's the deterministic floor for "divide tasks by
   availability, deadline, and comfort." AI (Phase 3) only proposes skills/estimates and an
   initial split.

### 7.3 API + service

Extend `ProjectsService` / controller (or a `project-members` sub-resource) with:
`POST /projects/:id/members` (invite/add — reuse the circles invite flow if backing a
circle), `DELETE /projects/:id/members/:userId`, `PATCH /projects/:id/members/:userId`
(capacity/skills), `POST /projects/:id/steps/:stepId/assign`. Enforce `requireMember` /
`requireOwner` (copy circles). After each mutation, resolve member ids and
`realtime.emitToUsers(ids, event)`; for an assignment, also `emitToUser(assigneeId, …)` +
a `NotificationsService` push. Optionally add a `project:<projectId>` conversation kind to
`parseConversationId` / `audienceOf` for a project thread.

### 7.4 Gating (client only)

- `local-api.ts`: stub all group methods with `serverOnly('Projects')` (actions) or
  `async () => []` (lists). The single-user Phase-1 methods stay real.
- UI: wrap the collaboration surfaces (members, assignment, project thread) in
  `{#if serverBacked()}`; the personal project surface stays available via
  `isLoggedInOrLocal()`. Drive live updates through `connectLive()` / `onLive('project.*')`.
- No server-side mode check needed — standalone clients never reach the server.

**Phase 2 gate:** two accounts against the compose stack; create a group project, assign
tasks, confirm the deterministic split respects capacity + skills, and that a "task
assigned to you" realtime event + push arrives.

---

## 8. Phase 3 — AI optimization layer (accelerators, never gates)

Everything here must degrade to the Phase-1/2 deterministic behavior with no key. Follow
§3.4 exactly. Read the `claude-api` skill before writing any LLM code.

### 8.1 LLM tools (`packages/ts/agent/src/tools/*.llm.tool.ts`)

Add a `ProjectsPort` to `ports.ts` and to `ToolCtx`; wire it in both
`chat.service.ts` `toolCtx()` and `local-tool-ctx.ts` (route through `LocalCore`). Then add
one file per tool, each with a zod `Input` that mirrors the manual form 1:1 and a `run`
that calls only `ctx.projects.*`, and append to `LLM_TOOLS` in `tools/index.ts`:

- `create-project.llm.tool.ts` — mirrors the project editor.
- `add-project-steps.llm.tool.ts` — batch add steps (the WBS decomposition). The tool just
  _creates_ the steps the user could add by hand.
- `update-project-step.llm.tool.ts`, `log-project-progress.llm.tool.ts`.
- `set-project-capacity.llm.tool.ts` — per-day budget / working days / skills (turns
  "I can give 3h a day and I'm strong at programming" into structured capacity).
- **(hosted)** `assign-project-task.llm.tool.ts`.
- `plan-project.llm.tool.ts` — triggers a re-computation; the tool just calls the
  deterministic `computeProjectSchedule` / `computeProjectAllocation`. **The AI never does
  the scheduling math**; it invokes the engine and reports the result. Its description
  should instruct the model to ASK when inputs are ambiguous, never invent effort/skills.

### 8.2 Refine / suggest accelerators

Add pure prompt-builders + parsers to `packages/ts/agent/src/refine.ts` and haiku-backed
methods to `SuggestService` (+ endpoints + client + local `makeLocalSuggest`), each with a
**deterministic floor that is also the no-key fallback**, and a **merge-over-floor** step:

- `suggestProjectPlan(goal, deadline, domain, context)` → a proposed WBS (steps with effort
  triples + dependencies) that **prefills the editable step list**. Floor with no key = a
  single generic "Work on <goal>" step (or a small domain template). Cache by
  goal+deadline.
- `estimateStepEffort(stepLabel, domain)` → a PERT triple prefill; floor = a default bucket.
- **(hosted)** `suggestTaskDivision(project, steps, members)` → the AI proposes assignments,
  but the **floor and merge base is the deterministic `computeProjectAllocation`** — AI only
  reorders/annotates, and `merge` keeps the engine's assignment unless the AI has a strong,
  skill-justified reason the user then accepts. The engine always owns the final split.
- Optionally `assessProjectPlan(schedule, edit)` — a small Haiku "judge" (like
  `assessPlan`) for whether a manual edit warrants an AI re-tune, with a heuristic floor.

Wire the "✨ Autofill / More ideas" buttons in the editors to these, exactly like the exam
autofill. `aiAvailable` must be reported honestly; the forms work fully without it.

**Phase 3 gate:** with a key, decompose a goal from chat and confirm the steps land as
editable prefills; remove the key and confirm every form + the schedule still works.

---

## 9. Cross-cutting concerns

- **Testing.** Engine `*.test.ts` are the backbone (deterministic, fixed dates, in-memory
  ports) — cover the scheduler, allocation, CPM/float, buffer/health, and cycle rejection
  thoroughly. Add a Playwright e2e for the on-device single-user flow (extend
  `local-parity.e2e.ts`) and one for the hosted group flow. Each interactive add button
  needs an `aria-label` (the e2e suite doubles as an a11y check).
- **Migration / back-compat.** New tables, additive types — no migration of existing data.
  Schemaless tables are created idempotently by `defineCoreSchema`. Existing users see a new,
  empty Projects surface.
- **Design/UX.** Warm and calm: a behind-schedule project shows a kind, optioned nudge, not
  an alarm. Progress-as-encouragement, not streaks-as-pressure. Use `LifeSection` /
  `SectionHeader` conventions, progressive disclosure (steps behind explicit `+ Add`,
  collapsible groups), one `+ Add` button style in the header, autosave. Em-dash-free copy.
  Read `DESIGN.md` and `PRODUCT.md` and align with the Life-tab patterns.
- **Prod env.** Any new `config.get('X')` must be added to `docker-compose.prod.yml` +
  `.env.example` (e.g. if you add a `PENDI_PROJECT_*` model override).
- **CI.** The repo has TS + (for native) Rust CI; run `pnpm check` / `pnpm build` from root.
  If you touch native Rust, `cargo fmt` before pushing. Pre-push eslint can false-fail
  locally in parallel mode; CI is the source of truth.
- **Branch hygiene.** Branch off the latest `main`; PRs squash-merge and delete the branch,
  so fetch/prune before pushing. No AI attribution in commits.

---

## 10. Open decisions to resolve with the user

Bring these back once Phase A research is in — they shape the build:

1. **Steps table vs inline.** This plan recommends a separate `project_step` table (for
   assignees, dependencies, per-task realtime). Confirm, or accept an inline array for v1
   simplicity if group mode is deferred.
2. **Effort model.** PERT triple (richer, feeds forecasting) vs a single estimate (simpler
   UX). Recommend the triple with the UI defaulting to one number that expands.
3. **Scheduling framework.** Confirm CCPM-buffer + CPM-float + capacity-fill for the
   individual scheduler, and priority-rule list scheduling for the group allocation, per the
   Phase-A memo.
4. **Forecast depth.** Seeded Monte Carlo (probabilistic finish range) vs a simpler PERT
   critical-path interval for v1.
5. **Group backing.** Project carries its own `project_member` roster vs. references an
   existing circle. Recommend its own roster (mirrors `circle_member`, more flexible).
6. **Surface.** Dedicated `/projects` page (recommended) vs. a section inside the Life hub
   vs. both (a Life-hub section that links to the full page). Recommend both.
7. **Relationship to pursuits.** Keep fully separate (recommended — different lifecycle) vs.
   let a pursuit "graduate" into a project. Decide whether any cross-linking is worth it.
8. **Phasing.** Confirm shipping Phase 1 (personal, deterministic, on-device) before any
   group or AI work.

---

### TL;DR for Fable

Do the research first (§4) and write the memo. Then build the deterministic single-user
core (§6) by cloning the pursuits slice and putting the real PM/time-management math
(from your memo) in `@pendi/engine`, working with zero keys and zero server. Then add the
hosted-only group layer (§7) modeled on circles, then the AI accelerators (§8) that prefill
and refine but never own. Obey the invariants in §2 at every step, and check back with the
user at each phase gate.
