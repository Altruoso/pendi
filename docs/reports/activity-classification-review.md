# Activity Classification — Module-Level Review

**Scope:** how Pendi decides _what kind of thing_ a block / pursuit / goal /
amenity / game is, across the LLM tool layer, the optional AI services, and the
deterministic engine. Focus: where classification goes wrong, and whether the
system is dynamic enough.

**Reviewed at:** `main` (this is a point-in-time snapshot; line numbers may drift).

---

## 1. The taxonomies in play

Classification is not one decision — it is **seven overlapping vocabularies**, and
most "wrong classification" symptoms trace back to friction _between_ them.

| Vocabulary               | Values                                                               | Drives                                             | Defined                                          |
| ------------------------ | -------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| `TimeKind` (`kind`)      | work, rest, movement, meal, connection, personal                     | block colour/icon only                             | `types/index.ts:28`                              |
| `ActivityType`           | movement, focus, leisure, rest, meal, other                          | **the energy model** (requirement + expectedDelta) | `types/index.ts:39`, `engine/catalog.ts:20`      |
| `NatureTag` (combinable) | personal, social, obligation, leisure                                | **budget allocation** + leisure lens               | `types/index.ts:71`                              |
| `GoalCategory`           | exercise, practice, create, play, read, social, relax, chores, other | placement science → derives `ActivityType`         | `types/index.ts:184`, `engine/goal-config.ts:32` |
| `GameDisposition`        | amenity, pursuit, either                                             | whether a game gets totals/completion              | `types/index.ts:1338`                            |
| `AmenityCategory`        | home, fitness, outdoor, tech, game, other                            | amenity grouping + substitutions                   | `types/index.ts:229`                             |
| Pursuit `kind`           | finish-game/show/book, milestone, one-off, eternal                   | finish-line semantics                              | `types/index.ts`                                 |

The crucial asymmetry: **only `ActivityType` and `NatureTag` actually change
behaviour** (energy curve, budgets, science gates). `TimeKind` is cosmetic. Yet the
LLM is asked to set all of them, independently, with no cross-check.

---

## 2. Where classification is performed

### LLM tool layer (`packages/ts/agent/src/tools/`)

- **`add-event.llm.tool.ts`** — the LLM sets `kind`, `activityType`, **and**
  `natures` independently per one-off event.
- **`create-pursuit.llm.tool.ts`** — LLM sets pursuit `kind` + `nature[]`; the
  resulting session's `activityType` is _derived_ downstream from nature.
- **`classify-game-amenity.llm.tool.ts`** — thin wrapper over the API
  `GameClassifierService`.

### Optional AI services (`apps/pendi/api/src/`)

- **`pursuits/game-classifier.service.ts`** — game → amenity/pursuit/either.
- **`suggest/suggest.service.ts`** — `inferCategory()` + `enrichAmenity()` +
  goal/amenity/feed suggestions + `assessPlan()`.

### Deterministic engine (`packages/ts/engine/src/`)

- **`goal-config.ts`** — canonical `GoalCategory → ActivityType` table.
- **`pursuits.ts:84 kindForNatures`**, `:333 classifyGameHeuristic`,
  `:733/:882` derive a pursuit session's `activityType` from its nature.
- **`schedule.ts`** — assigns `activityType` to engine-built blocks.

This split is healthy on paper (the deterministic floor satisfies the "AI is never
a gate" rule — classification works with zero keys). The problems are at the seams.

---

## 3. Holes — why classification goes wrong

### A. Three overlapping taxonomies on one tool, never reconciled _(highest impact)_

`add_event` asks the model to set `kind`, `activityType`, and `natures` as three
free choices. They share tokens (`movement`, `leisure`, `rest`, `meal` appear in
both `kind` and `ActivityType`) but **nothing validates them against each other**.
Coherent-looking but contradictory tuples are reachable:

- `kind:"work"` + `activityType:"leisure"` — incoherent, accepted.
- `kind:"movement"` + `activityType:"other"` — a run that contributes **zero**
  to the energy curve.

The deterministic engine derives `activityType` from a single source
(`GOAL_CONFIG`, or nature). The LLM path has no equivalent canonical mapping, so
the two paths drift. **Fix direction:** have the tool accept _one_ high-signal
field (category or nature) and derive `kind`/`activityType` from the same engine
table the deterministic path uses, instead of trusting three parallel LLM guesses.

### B. `activityType` defaults to `"other"` → silent energy-model failure

`add-event.llm.tool.ts:13` and the override path (`schedule.ts:1281`) default
`activityType` to `"other"`. `"other"` has `expectedDelta: 0` (`catalog.ts:46`).
`activityType` is **not** a required field and the description is terse, so the
model frequently omits it. The result is not a loud error — the block just
contributes nothing to the energy prediction, so the curve quietly goes wrong and
looks like an engine problem rather than a classification miss. `"other"` is doing
double duty as both _"deliberately neutral"_ and _"model didn't say"_ — those
should be distinguishable.

### C. `"work"` exists in `TimeKind` but not in `ActivityType`

The natural mapping is `work → focus`, but it lives only in the model's head — no
constant encodes it. Work blocks therefore routinely land as `activityType:"other"`.
The science gates that key off `activityType === "focus"` (post-lunch-dip
avoidance, wind-down placement — `schedule.ts:601`) then **silently never fire**
for work. This is the most consequential single mislabel because the energy science
is the product.

### D. Misclassification cannot be repaired by the LLM after creation

`move-block` and `set-block-outcome` cannot touch `activityType` or `natures`
(verified — neither field appears in those tools). Once a block is created
mislabeled, the only LLM remedy is remove-and-recreate. There is **no
`reclassify`/`relabel` LLM tool**, even though the persona repeatedly promises the
user can relabel freely and "the user's word is final" (`persona.ts:113–127`). The
manual override form _can_ edit these fields (`OverridePatch` carries them), so this
inverts the project's "AI is a feature, never a gate" symmetry: here the **form can
do something the assistant cannot**, leaving the conversational path stuck.

### E. The persona's two rules contradict each other

- `persona.ts:123–127`: "NEVER auto-label an activity's nature or character … ASK
  — one short question — when ambiguous."
- `persona.ts:37–40`: "Don't interrogate. Use sensible defaults … At most ONE
  short question, and only when no reasonable default exists."

For genuinely ambiguous activities (leetcode, a "study" block, a game) these pull
opposite ways, and the "don't interrogate" instinct usually wins — so the model
auto-labels exactly the cases the classification rule says it must not. There is no
profile-driven disambiguation to break the tie without asking (see H).

### F. Free-text classifiers are profile-blind — the persona's nuance is unreachable

`GameClassifierService.classify(title)` and `enrichAmenity(label)` take **only a
string**. The persona's key nuance — "leetcode is work for most and leisure for
some," "a professional gamer's ranked grind is personal, not leisure" — depends on
the user's profile/bio, which these classifiers structurally cannot see. So the
single most important driver of _correct_ classification (who the user is) is
absent at the exact layer doing the classifying. The chat agent has the profile but
delegates to a classifier that doesn't.

### G. Heuristic floor never returns `"pursuit"`, and the keyword tables are frozen

`classifyGameHeuristic` (`pursuits.ts:333`) only ever returns `"amenity"` (on a
keyword hit) or `"either"` (otherwise) — never `"pursuit"`. With **no API key**, a
clearly finishable game falls to `"either"` and is treated ambiguously forever.
The keyword lists (`AMENITY_GAME_HINTS` p.300; `inferCategory` regex
`suggest.service.ts:21`) are hardcoded, English-only, and frozen at build time —
new releases, renamed sequels, and non-Latin titles silently miss. This is the
"keyless floor" working as designed, but the floor leans entirely on a static
snapshot.

### H. Not dynamic — no learning loop, no per-user memory

- The game classifier **caches globally by title** for 7 days
  (`game-classifier.service.ts:48`, "the same answer for everyone"). A user who
  insists "Stardew is a pursuit, I'm 100%-ing it" gets no per-user override at the
  classifier layer — only the individual pursuit card remembers it.
- **Nothing learns from relabels.** When a user corrects a classification, the
  correction is not fed back; the same wrong default recurs next time. There is no
  feedback store, no per-user prior, no profile-conditioned cache key.
- Heuristics are static keyword tables.

Net: classification is **deterministic-floor solid but essentially static**. It does
not adapt to the individual, and it does not improve from corrections — which is the
opposite of the product's "learns your rhythms" promise.

### I. Brittle JSON extraction + invisible AI failures

Every AI classifier does `text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)`
then `JSON.parse` (game-classifier:70, suggest:130/201/257/298). A `}` inside a
string value (e.g. a blurb) or prose-wrapped JSON breaks the slice; on any throw it
**silently falls back to the heuristic**. So real AI mis-parses are indistinguishable
from "the heuristic is dumb," with no log signal at the call site and no retry. The
Anthropic SDK supports **forced tool use / structured output**, which would
eliminate this entire class of bug and give schema-validated results directly.

### J. No confidence channel → the "ask when unsure" rule has nothing to fire on

None of the classifiers return a confidence score. The only uncertainty signal in
the whole system is `GameDisposition === "either"`, which is coarse and game-only.
So the consuming agent has no principled way to know _when_ an item is ambiguous
enough to warrant the one allowed question — undercutting hole E from the other side.

### K. Model tier is fixed at the cheapest, with no escalation

All classification runs on `claude-haiku-4-5` (`game-classifier:29`, `suggest:65`).
Cost-appropriate, and the model IDs are current (no stale references). But the cases
where classification "goes wrong" are precisely the ambiguous ones where the small
model is weakest, and there is no escalation to a stronger model for low-confidence
items (and no confidence to escalate on — see J).

---

## 4. Is it dynamic enough?

**No — it is correct-by-default but not adaptive.**

| Dimension                            | State                                                     |
| ------------------------------------ | --------------------------------------------------------- |
| Works with zero AI keys              | ✅ deterministic floor everywhere                         |
| Personalized to the user             | ❌ classifiers are profile-blind (F); cache is global (H) |
| Learns from corrections              | ❌ no feedback loop (H)                                   |
| Repairable after the fact (via chat) | ❌ no reclassify tool (D)                                 |
| Confidence-aware / asks when unsure  | ❌ no confidence signal (J)                               |
| Keyword/catalog freshness            | ❌ frozen at build (G)                                    |
| Coherence across taxonomies          | ❌ three unsynced fields (A, B, C)                        |

It satisfies _robustness_ (a sensible answer always exists) but not _dynamism_ (it
neither knows the user nor improves over time) — the larger gap given the pitch.

---

## 5. Recommendations (prioritized)

1. **Collapse the `add_event` taxonomy.** Accept one high-signal field
   (`category` or `nature`) and derive `kind` + `activityType` from the same engine
   table the deterministic path uses. Kills holes A, B, and C at once. (High impact,
   moderate effort.)
2. **Stop defaulting `activityType` to a silent zero.** Either make it required, or
   derive it; if a true unknown is needed, give it a distinct sentinel so "unknown"
   ≠ "neutral." (High impact, low effort.)
3. **Add a `reclassify`/`relabel` LLM tool** mirroring the override form's
   `activityType`/`natures` fields. Restores the AI↔form symmetry the project
   mandates and lets the assistant honor its own "relabel freely" promise. (High
   impact, low effort.)
4. **Pass the profile into the free-text classifiers.** Give
   `classify`/`enrichAmenity` the user's bio/personality and make the per-user cache
   key include the relevant profile signal. Makes the persona's leetcode/pro-gamer
   nuance actually reachable. (High impact, moderate effort.)
5. **Switch AI classifiers to forced tool-use / structured output.** Removes the
   brittle JSON slicing (I), yields schema-validated results, and lets you return a
   **confidence** field (J) the agent can branch on for the "ask once" rule (E).
   (Moderate impact, moderate effort.)
6. **Persist user corrections as priors.** A small per-user override map keyed by
   title/label, consulted before the global cache, so a relabel sticks and future
   classifications improve. First real step toward "dynamic." (Moderate impact,
   moderate effort.)
7. **Make the heuristic tables maintainable & let the floor return `"pursuit"`**
   so keyless mode isn't permanently ambiguous on finishable games. (Low impact,
   low effort.)

---

## 6. What's already good (keep)

- Deterministic floor genuinely works keyless — no capability is AI-gated.
- `GOAL_CONFIG` is a clean single source of truth for goal→activity science.
- Global game cache is a reasonable cost choice _for the shared part_ of the answer
  (the per-user override is the missing complement, not a rewrite).
- Heuristic-then-AI merge with "either defers to a confident heuristic hit"
  (`game-classifier.service.ts:77`) is a sound pattern.
- Model IDs are current (`claude-haiku-4-5`, `claude-opus-4-8`); no stale refs.
