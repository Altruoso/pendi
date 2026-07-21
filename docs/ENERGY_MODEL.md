# Pendi — Energy Model & Recommendation Science

This is the **science of record** for how Pendi predicts a person's energy across the day and turns
that into recommendations. The deterministic parts of the algorithm in
[`packages/ts/engine`](../packages/ts/engine) implement this document 1:1. Source papers are in
[`docs/research/`](research/).

> **Honesty & ethics.** This is a _heuristic estimate_ built from population-level research — **not
> medical advice or a personal diagnosis**. Individual variation is large. Every modulator
> (especially the menstrual-cycle one) is **opt-in, private, and overridable**, and framed gently
> (see `PRODUCT.md`: encourage, never pressure). Pendi proposes; the person decides.

## Core principle: deterministic science, warm copy

- **Chronobiology → the energy curve.** Deterministic, explainable, identical run-to-run.
- **Rules (+ optional AI) → the recommendations.** Warm, varied, condition-aware.

We never let a black box invent the energy science. When an `ANTHROPIC_API_KEY` is present, Claude
only rewrites the _wording_ of recommendations over the already-computed curve.

---

## 1. Energy/alertness curve `E(t) ∈ [0,1]`

Foundation: the **Two-Process Model of sleep regulation** (Borbély; Daan, Beersma & Borbély 1984;
reappraisals 2016/2022). Alertness ≈ circadian wake-drive **C** minus homeostatic sleep pressure
**S**.

### Process S — homeostatic sleep pressure

Rises while awake, decays while asleep (exponential):

```
awake:  S(t) = 1 − (1 − S₀)·exp(−Δt_awake / τ_r)     τ_r ≈ 18.2 h
asleep: S(t) = S₀·exp(−Δt_asleep / τ_d)              τ_d ≈ 4.2 h
```

`τ_r`/`τ_d` are the standard Daan–Beersma–Borbély (1984) constants, exposed as tunables. S is low on
waking (a good night dissipates it) and climbs through the day — the late-day "tiredness."

### Process C — circadian wake drive

A sum of harmonics so the shape is realistically _skewed_:

```
C(t) = A₁·sin(ω(t−φ)) + A₂·sin(2ω(t−φ) + ψ)          ω = 2π / 24h
```

- The **12-hour second harmonic (A₂)** produces the **post-lunch dip** — research shows the dip is
  endogenous/circadian, "related to the strength of the 12-hour harmonic," _not_ caused by eating.
- Phase `φ` is set by **chronotype**, derived from the user's **mid-sleep point** (midpoint of
  wake↔sleep). Earlier mid-sleep ⇒ morning type ⇒ phase-advance (peaks earlier); later ⇒ evening
  type ⇒ phase-delay. Larks peak/dip earlier, owls later.

### Alertness

```
A(t) = C(t) − S(t)   →   min–max normalize to [0,1] across the waking window
```

Outside the wake→sleep window, `E ≈ 0.05` (rest). The curve reads: low on waking → **mid/late-morning
peak** → **post-lunch dip (~6–7 h after wake)** → **early-evening secondary peak** → decline into
sleep. This matches the cognitive-performance literature (attention rises to ~noon, dips 14:00–16:00,
execution recovers 16:00–22:00).

---

## 2. Modulators (each small, individually toggleable)

Applied as gentle multipliers on the normalized curve and, more importantly, as inputs to the
recommender.

- **Age** — circadian phase advances and amplitude flattens modestly with age. Small `φ` advance +
  amplitude scaling for older users.
- **Menstrual cycle (opt-in)** — phase from `lastPeriodStart` + `avgCycleLength` (default 28 d):
  - _Menstrual_ (≈ days 1–5) and _late-luteal / premenstrual_ (≈ last 5 days): research associates
    these with higher symptom burden, lower self-reported energy, slower reaction times, and (for
    some) PMS/PMDD mood effects → load multiplier `m ≈ 0.85–0.92`; recommender biases toward lighter
    load, more rest, self-compassion framing.
  - _Follicular / ovulation_ (≈ days 6–16): better performance/faster RTs → `m ≈ 1.0`, supports
    deep-focus work.
  - **Strong individuality** — a gentle default, fully opt-in/overridable, never an assumption.
- **Weather** — small effect on energy, larger on _content_. Comfortable temp (~18–22 °C, peak ≈ 21
  °C) + daylight → slight boost `w ≈ 1.0–1.05`; heat >~26 °C, cold, or low-light/rain → slight
  reduction and indoor-leaning suggestions. The curve effect is deliberately small; weather mainly
  flips outdoor↔indoor.

```
E(t) = clamp( normalize(C(t) − S(t)) · m_cycle · w_weather , 0, 1 )   sampled every 30 min (48 pts)
```

---

## 2b. Sleep, recovery & device signals

Two of these are **universal chronobiology** and apply for everyone from the profile's wake/sleep
times alone; device health data (HealthKit / Health Connect via the native app, opt-in, read-only)
_calibrates_ them and adds the rest. The client reduces raw readings to a compact `HealthSnapshot`
(sleep totals, debt, workout times/intensity, resting-HR/HRV vs own baseline — **never raw
samples**); in hosted mode it rides the plan request and is request-scoped, never persisted. A
snapshot only applies to the local day it was captured on.

### Post-wake dip — grogginess (always on)

Sleep inertia is a real, measurable performance deficit right after waking — most of it dissipates
within 15–60 min, longer after restriction (Tassi & Muzet 2000; Hilditch & McHill 2019). The curve
now mirrors §6.1b's sleep-inertia buffer block:

```
E'(t) = E(t) · (1 − D·exp(−(t − wake_eff)/τ))      D = 0.35, τ = 18 min (defaults)
```

With device data: `wake_eff` is the _actual_ wake (clamped ±3 h of habitual — a logged nap must
not re-anchor the day), and a short night (<6 h) or high debt deepens/extends the dip up to
`D = 0.55, τ = 30`.

### Wind-down ramp — the melatonin window (always on)

Melatonin onset sits ≈2 h before habitual sleep; alertness then declines decisively rather than
following the bare cosine (Åkerstedt & Folkard's three-process _W_; Irish 2015 on the pre-sleep
routine). Over `[sleep−120, sleep]` the curve multiplies down by a smoothstep from 1 → **0.55**.
The ramp starts _after_ the early-evening secondary peak, so that survives. `winddownWindow()`
exposes the window to the UI and the insights.

### m_sleep — actual sleep & sleep debt (device data)

Restriction has a cumulative dose-response (Van Dongen 2003): two weeks of 6 h nights ≈ a night of
total deprivation. Nightly totals come from stage-summed sessions (a session belongs to the day it
**ends**; phone-vs-watch duplicates resolve to the richest source, never summed):

```
need(age)   = 540 min (<18) | 480 (18–64) | 450 (≥65)
debt        = Σ max(0, need − slept_i) · 0.5^(i/5)      i = nights ago, ≤14 nights
debtIndex   = clamp(debt_h / 10, 0, 1)
m_sleep     = clamp(1 − 0.12·debtIndex − 0.08·max(0,(need−lastNight)/need) + bonus, 0.80, 1.03)
```

(`bonus = +0.03` on a well-rested streak. Trend = recent-7 vs prior-7 mean shortfall, ±15 min.)

### m_readiness — recovery strain (device data)

Morning resting HR ≥ baseline+4 bpm **or** HRV ≤ 0.8·baseline → ×0.95; both → ×0.92. Baselines are
the median of ≤14 prior days **on the same device** — HRV is SDNN on iOS and RMSSD on Android, so
only baseline-relative deviations are meaningful, never absolute values.

### Observed workouts (device data)

An actual logged workout injects a kernel at its **end** (acute exercise boosts alertness for
~1–2 h): kcal/min < 5 → +0.05, 5–9 → +0.10, ≥9 → +0.12 (duration fallback when kcal is missing);
decay 90 min; >75 min vigorous → halved (depletion); ending within 90 min of habitual sleep → no
boost (sleep-protective, §6.1). A planned movement block the workout already covers (≥50% overlap)
has its _expected_ kernel suppressed — observed beats predicted, never double-counted.

### Observed naps & the suggested power nap (device data)

A sleep session that **starts after the main night ends** is a nap. Effects:

- **Curve**: a kernel at the nap's end (10 min → +0.07, 20 → +0.10, cap +0.12; decay 120 min —
  brief naps restore alertness for hours). Naps >45 min halve the boost (post-nap inertia), and
  naps within 4 h of habitual sleep get none (sleep-protective).
- **m_sleep**: a nap pays **half its minutes** against the day's shortfall.
- **Placement**: real debt (`index ≥ 0.5`) and no nap yet earns a suggested 20-min **Power nap**
  block in the lowest-energy free gap inside `[wake+4h, 15:00]` that's also ≥6 h before bed —
  usually the post-lunch dip. Dismissable (an `exclude` override keeps it away); never placed
  over anything else.
- **Insights**: the nap suggestion goes quiet the moment the device logs one.

### Full composition

```
E(t) = clamp( normalize(C−S) · m_cycle · w_weather · m_sleep · m_readiness
              → wake dip → wind-down ramp → block kernels + workout kernels , 0, 1 )
```

---

## 2c. Observed rhythm & sleep guidance

The wall clock is not the user's clock. A consistent device-sleep history defines an **observed
rhythm**, and the physiology follows it — which is what makes Pendi useful to a night-shift worker
instead of telling them to sleep at their job.

### The observed pattern (circular statistics)

Each local day's _main_ session (most asleep minutes) yields an onset and a wake clock. Clock times
wrap — 23:30 and 00:30 must center on 00:00 — so the center is computed circularly: circular mean
via `atan2(Σsin θ, Σcos θ)` (θ = 2π·min/1440) to find the neighborhood, then every sample is
re-centered to ±720 min around it and the **plain median** of the re-centered values maps back mod
1440 (outlier-robust). Spread = median absolute deviation. **`stable` = ≥5 nights with ≤90 min
spread** on both onset and wake.

### The anchor policy

One resolver (`sleepAnchors`) decides what "wake" and "bedtime" mean for a date: the **stable
observed pattern wins for the physiology** — grogginess anchor (the ±3 h device-wake sanity clamp
is measured against the _pattern_ wake, so a consistent 14:00 waker is honored), melatonin window,
wind-down ramp, late-workout/nap guards, the power-nap window (now `[wake+4h, wake+8h]`, their
"early afternoon" wherever it falls), and bedtime guidance. The **schedule skeleton stays on the
profile clock** (meals, blocks, curve normalization) — re-anchoring it silently would fight the
schedule the user configured. When the stable pattern drifts >90 min from the profile, a `rhythm`
insight nudges a one-tap profile update instead. (Shift workers' circadian phase tracks a
_consistent_ worked schedule, partially — Folkard 2008; the window is an estimate, never a
measurement.)

### Grogginess after any wake

Sleep inertia follows **every** sleep end, not just the morning: naps over 30 min wake from deeper
stages and pay a pronounced, brief dip _before_ their lift — a negative kernel at nap end, depth
`min(0.3, 0.20 + (asleepMin−30)·0.004)`, decay τ = 20 min, composed with the slower positive nap
kernel so the net curve sags ~20–30 min then rises. ≤30 min naps skip the dip entirely (Brooks &
Lack 2006: brief naps benefit without inertia; Hilditch 2016).

### Recommended bedtime (`sleepGuidance` — live, never cached)

The recommendation **defends the user's stated target** (`profile.sleep`/`wake`); it never chases
recent behavior. Computed from `nowMs` each minute on the client and at turn time in the chat:

```
observed = pattern onset median (≥3 nights — robust to any single bad night), else target
gap      = observed − target
base     = |gap| ≤ 30 ?  target                       the target holds
         : gap > 30   ?  observed − 30                chronic drift walks BACK ≤30 min/night
         :               observed + 30                (drifted early: walk forward)
         − min(30, 30·debtIndex)                      debt pulls modestly earlier…
         floored at max(target − 45, observed − 60)   …regularity beats heroics; the
                                                      forbidden zone is real (Lavie 1986)
         + 30 if a ≥30-min nap ended within 6 h of it
state    = upcoming                                   while now < base − 15, and ALWAYS
                                                      within 2 h of the last wake (the
                                                      night is done — never "sliding"
                                                      the morning after)
         | sliding                                    once due and still awake: ceil15(now+30)
         | past-sunrise                               slide crosses min(next sunrise after
                                                      base, base + 8 h) — or the wrapped
                                                      skipped-night case
wake     = bed + need(age)                            a later night always means a later
                                                      alarm, never a shorter sleep
```

Why: after **one** late night the guidance is "keep your regular bedtime" — sleeping in (or
recommending a 4 am bedtime!) is self-inflicted jet lag. **Chronic** drift corrects at the
practical phase-advance rate of ~15–30 min/day, so the recommendation always sits between the
observed median and the target — realistic _and_ converging. The recommendation frame anchors on
the profile day; the observed pattern keeps anchoring the _physiology display_ (melatonin band,
grogginess) and the rhythm nudge handles big divergences. The 8 h slide cap exists because a
night-shifter's bedtime ≈ sunrise — the sunrise rule alone would cut them off the moment their
evening starts.

### On the timeline

The **melatonin window** renders as a wavy-stripe lavender band (the first texture idiom in
@pendi/ui) over the weather tints, wrapping midnight when it must; the **recommended bedtime** and
the implied **next-day wake** are dashed suggested-markers in the rest color. All three follow the
observed rhythm.

---

## 2d. Partial circadian entrainment (shift work)

A behaviorally shifted schedule does **not** mean a shifted body clock: only ~3% of permanent
night workers fully entrain, ~25% partially (Folkard 2008) — daylight on commutes and days off
keeps dragging the clock back toward solar time. Treating a stable 06:00–14:00 sleeper as a
time-shifted day person overestimates their energy in the wall-clock night and hides why their day
sleep runs short. The model now splits the phase shift:

```
chrono = circular(midSleep − 03:00)                  the mid-sleep distance from reference
|chrono| ≤ 3.5 h  →  passes whole                    natural chronotype (owls are entrained owls)
beyond that       →  3.5 h + λ·excess                the work-imposed part only partly moves the clock

λ = clamp(0.25 + 0.45·stability·(nights/14) − 0.2·flipping, 0.15, 0.85)
    stability = 1 − spread/90 — a tight long-running pattern entrains further;
    flipping  = bimodal onsets (shift nights vs days off, clusters ≥3 h apart) — the
                clock never settles when the schedule alternates.
```

The behavioral mid-sleep comes from the stable observed pattern (else the profile); with no data
λ stays at the conservative base. Consequences the curve now gets right: the endogenous trough
still lands **mid-shift** (around solar ~04:00) rather than conveniently inside their sleep, and
the morning-type peak structure only partially follows the schedule. Projections additionally
expect **day sleep to run ~75 min short** (bedtime in the 04:00–12:00 solar zone — the circadian
alerting signal cuts it), and a flipping schedule earns the **anchor-sleep insight**: keep a fixed
~4 h core sleep block at the same clock time every day, work or off, so λ can climb instead of
oscillating (Smith & Eastman's compromise phase position).

(This pass also fixed a latent `midSleep` bug: past-midnight onsets — an owl sleeping 01:00→09:00
— centered at 17:00 instead of 05:00, mis-phasing their whole curve.)

Deterministic insights (`healthInsights`) turn the same snapshot into ≤3 warm lines for the avatar
menu — sleep-debt summary, recovery day, post-workout lift, slow start, nap window, wind-down —
each time-gated, never guilt-framed.

---

## 3. Activity-effects layer (the curve is reactive)

The baseline is the prediction for a _neutral_ day. Real energy is perturbed by **what you do**:

```
E_effective(t) = clamp( E_baseline(t) + Σᵢ kᵢ(t − tᵢ) , 0, 1 )
```

Each completed/planned activity contributes a time-decaying kernel `kᵢ` (quick rise then exponential
decay), scaled by type, intensity, duration, outcome. Each effect ≈ ±0.05–0.15, decay ≈ 30–120 min.

- **Minor physical activity → transient boost.** A ~10-min light bout lifts alertness/arousal but
  fades within ~30 min. → small positive kernel, fast onset, ~30–60 min decay. _Design use: a
  light-movement nudge in the post-lunch dip buys a real lift._
- **Demanding cognitive work / vigilance → mental-fatigue after-effect.** Prolonged demand →
  "subjective tiredness and lack of energy," impairs the next task; recovers with rest. → negative
  kernel growing with duration, recovered by a following rest/restorative block.
- **Leisure & gaming → outcome-dependent (the "good vs bad session" effect).** Per
  self-determination theory, play that _satisfies_ needs (autonomy/competence/relatedness) restores
  vitality; play that _frustrates_ needs drains it. → kernel sign/size set by an outcome parameter.
- **Restorative activity → recovery.** Nature/breaks/soft-fascination rest replenish directed
  attention (Attention Restoration Theory) and reduce stress (Stress Reduction Theory). → positive
  recovery kernel, valuable right after a draining block.

### Activity energy economy (cost + outcome offset)

Each activity has a **baseline energy requirement** `req ∈ [0,1]` (deep focus high, admin medium,
light movement low–moderate, meal low, rest ≈ 0). The recommender does **demand-matching** —
high-`req` activities into high-energy windows. When `E(t) ≥ req` the person can meet the demand and
is more likely to hit **flow** (challenge≈skill → energizing); when `E(t) ≪ req` the mismatch tends
to struggle and drain.

The **outcome** adds an offset from demand × value:

```
Δ_success ≈ +c·req·value          Δ_failure ≈ −c·req·value     (small, bounded)
```

Success at a demanding, meaningful task gives a larger boost (mastery strengthens self-efficacy;
progress in meaningful work is the strongest lift to "inner work life"); failure drains more
(undermined efficacy; negative achievement emotion). This **unifies** the leisure "good vs bad
session" with general success/failure — one **competence × value** mechanism (SDT competence ↔
Bandura mastery ↔ Pekrun outcome emotion ↔ Amabile progress).

### Prediction vs feedback

For a _planned_ day the model applies each block's **expected** delta (by `activityType`), so the
predicted curve already reflects the plan (a midday walk bumps the post-lunch trough). When the user
logs **how a block actually went**, the model re-applies that kernel with the real `outcome` and
re-predicts the rest of the day — the "predicted line graph" is adaptive. (Logging UI is a later
capability; the model supports it now.)

### 3b. Caffeine

A `drink` break can carry `caffeineMg`, and it gets its **own kernel** rather than riding the
75-minute activity one (`BLOCK_KERNEL_DECAY_MIN`). It has to: absorption and elimination are
different timescales, and a single decaying exponential would put the peak at the first sip and have
it gone before the coffee mattered. `caffeineLift(mg, Δt)` is a Bateman curve, normalized so its peak
is dose-scaled rather than rate-constant-scaled:

- **rise** `riseTauMin = 43` — solved so the curve peaks at **Tmax ≈ 1.75 h**, the measured value in
  the vendored Lin et al. 2022 (`docs/research/lin-2022-recover-caffeine.pdf`; corroborated by IOM
  2001, NBK223808). Not a free parameter: move either rate constant and the peak leaves the
  measurement, which `caffeine.test.ts` fails on.
- **decay** `halfLifeMin = 258` — **t½ ≈ 4.3 h**, same source. Still meaningfully present hours later,
  which is the whole reason an afternoon coffee is a sleep question and not just a nice moment.
- **dose** `lift = maxLift · (1 − e^(−mg / halfSatMg))`, `maxLift = 0.18`, `halfSatMg = 120` —
  saturating, because the second cup does much less than the first. ~130 mg (a flat white) lands near
  +0.12 on the normalized curve; 400 mg approaches the ceiling.

Doses are summed and clamped into `[0,1]` with the rest of the curve (`applyCaffeine`), applied after
the activity kernels.

**The cutoffs.** The day carries `cutoffs[]` — soft "prefer not to, after this" lines drawn from the
user's OWN effective bedtime, rendered as quiet dashed markers on the day timeline:

| kind         | at            | why                                                                                                                                       |
| ------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `caffeine`   | `sleep − 360` | Drake et al. 2013 (below) — 6 h before bed still measurably cost sleep.                                                                   |
| `heavy-meal` | `sleep − 180` | Gu 2020 / St-Onge 2017 — the same minute the evening-meal anchor targets, so the marker never contradicts where Pendi itself puts dinner. |

Each appears **only when it is about something this person does** (a caffeine line for someone who
drinks none is noise, and noise is how a marker stops being read), and is suppressed when it would
land outside the waking day. Nothing is blocked, moved or scored down for crossing one — a line drawn
from your own bedtime is arguable, which is exactly why the reason travels with it, and why "no
coffee after 2pm" is useless to someone who sleeps at 4am.

**The note, not a nag.** When the latest caffeinated break falls within `sleepGuardMin = 360` of
lights-out, the day carries one conflict note saying so — caffeine 6 h before bed still measurably
cost sleep in a controlled trial, including for people who reported sleeping fine (Drake et al. 2013,
_J Clin Sleep Med_ 9(11), doi:10.5664/jcsm.3170). Nothing is moved, removed or blocked: it is the
user's coffee, and a planner that nags about it stops being a companion (PRODUCT.md).

---

## 4. Recommendation engine (rules + optional AI)

1. **Segment** the waking day into 5–7 blocks anchored to the curve: morning-peak, midday/meal,
   post-lunch dip, afternoon/evening-peak, evening wind-down (+ early movement slot).
2. **Assign `kind` + content** by matching `(energy band, circadian best-use, time-of-day,
amenities, weather, cycle phase, interests)`:
   - High-energy → demanding **work**/deep-focus or vigorous **movement** (if amenities + weather
     allow). Post-lunch dip → **rest**/light/short walk. Meal windows → **meal**. Evening →
     **connection**/**personal**, sleep-protective.
   - Amenities gate concreteness (gym→strength; park+fair→run; kitchen→cook). Weather flips
     indoor↔outdoor. Cycle "heavy" days down-scale load.
   - Energy band → `EnergyLevel`: ≥0.66 high, ≥0.40 medium, else low.
   - **Interests** (music/art/games/anime/…) fill the _content_ of leisure/personal/movement blocks.
     Interest-aligned activity is intrinsically motivating (SDT autonomy/competence → vitality) → more
     likely a "good session" → positive offset.
3. **Cadence / frequency** (what to recommend _how often_): each interest has a **target weekly
   cadence**. A recency-weighted scheduler features the most "due" interests each day
   (`score ≈ cadence × time-since-last`) and **varies timing/form to prevent hedonic adaptation** —
   alternating interests, altering execution, never over-recommending one thing (variety + fresh
   experiences sustain the benefit; Sheldon & Lyubomirsky HAP model). Takes recent history as input.
4. **Sequence for energy** (uses §3 deltas): light-movement nudge in the post-lunch dip; don't stack
   two draining blocks; restorative/movement reset after demanding work; time-box leisure toward
   need-satisfaction.
5. **Tone**: warm, encouraging, opt-in, reversible. Never streaks/guilt/urgency.
6. **With `ANTHROPIC_API_KEY`**: Claude gets the _computed_ curve + profile + weather + cycle phase
   and writes the block copy + greeting in Pendi's voice (may fine-tune boundaries), returning
   schema-validated JSON; on any failure it falls back to the rule-based copy. The science stays
   deterministic.

---

## 5. Day structure — how many events should a day hold?

Energy says _when_ to do things; this says _how many distinct things_ a day should hold. Too few
events ⇒ monotony and missed mastery/pleasure; too many ⇒ fragmentation, attention residue, and
stress. Several independent literatures converge on a narrow band, and Pendi computes a comfortable
target per person.

> **Advisory, not a cap.** This budget is _guidance_, never a hard limit. The user decides how many
> goals they want — autonomy is itself a driver of wellbeing (SDT). If they want to game, practice
> piano, socialize, and do art _every day_, Pendi schedules all four (see
> [`SCHEDULING.md`](SCHEDULING.md)). The energy science informs _ordering and pacing_; it does not
> truncate the user's day. `eventBudget` is surfaced as a gentle "this is a lot for one day" signal.

### 5.1 What bounds the count

- **Switching is expensive.** Every task switch leaves _attention residue_ — part of your mind stays
  on the previous task and degrades the next (Leroy 2009). After an interruption it takes ~23 min to
  fully re-engage (Mark, Gudith & Klocke 2008), and modern on-screen focus has fragmented to ~47 s
  between switches (Mark 2023). The lesson: **minimise switches**; an "event" must be a real block
  (≥ ~30 min), not a fleeting context switch.
- **The natural unit is the ultradian cycle.** Wakefulness runs in ~90–120 min basic rest–activity
  cycles (BRAC; Kleitman) — ~60–90 min of high alertness then ~20 min of trough. One activity event
  ≈ one cycle **plus its transition** (~110–140 min). So a 16 h waking day has a hard **capacity** of
  ~8–10 distinct blocks; beyond that you're fragmenting, not scheduling.
- **Demanding focus is capped at ~4 h/day**, typically as ~2–3 blocks of 90–120 min (Newport;
  Ericsson's deliberate-practice ceiling). So **at most ~3 high-demand events**, regardless of how
  long you're awake.
- **Plannability caps the total at ~9.** The "1-3-5" rule (1 big + 3 medium + 5 small ≈ 9 tasks) and
  Miller's 7 ± 2 working-memory limit both put a comfortable ceiling around **9 trackable things**.
- **A floor for wellbeing.** Behavioural activation lifts mood with as few as **2 intentional
  activities/day — one _mastery_, one _pleasure_** (Cuijpers et al. meta-analysis); and _activity
  diversity_ itself is linked to better affect and cognitive health (Urban-Wojcik et al. 2022). So a
  day needs at least a handful of distinct, meaningful events — not one long undifferentiated block.

These bound the same number from both sides: **~5 (floor) to ~9 (ceiling) distinct activity events
per day**, with **~6–7 a comfortable default** for a typical 16 h waking window — which is also why
the rule-based template lands at 5–7 (§4.1).

### 5.2 Per-person event budget

`packages/ts/engine/src/day-structure.ts` turns a profile into an **event budget**
(style-aware since the attention dials landed: `profile.focusStyle.loadShape`
reshapes count and minimum block length — magnitudes and sources in
[`ATTENTION_STYLE.md`](ATTENTION_STYLE.md) §4; absent = exactly the numbers below):

- **`target`** — ideal number of events ≈ `wakingMinutes / 140`, i.e. roughly one event per ultradian
  cycle-plus-transition, **clamped to [5, 9]**. A 16 h day → ~7; a short 11 h day → 5; a long 19 h
  day → 9. Older adults (≥ 65) get a small −1 nudge (fewer, longer blocks; lower switching tolerance).
- **`maxFocus`** — demanding **focus** events, capped at **3** (the ~4 h deep-work ceiling), floored
  at 1, scaled by waking hours.
- **`minBlockMin = 30`** — the shortest a real event may be (below this it's a context switch, not a
  block).
- **`min`/`max` = 5/9** — hard rails the AI must not cross.

The number of **switches** is then `target − 1` (≈ 4–8/day), which keeps the day comfortably out of
the fragmentation regime while preserving the variety wellbeing wants.

### 5.3 How it's used

The deterministic plan exposes `targetEvents` on `GeneratedDayPlan`. When `ANTHROPIC_API_KEY` is set,
the AI layer (§4.6) is given the budget (`target`, `maxFocus`, `minBlockMin`, and the energy curve)
and **may split, merge, or drop blocks** to hit the target count and the focus cap — while the energy
_science_ (the curve, demand-matching) stays deterministic. Without a key, the rule-based 5–7 block
template stands as-is; it already sits inside the band.

---

## 6. Activity timing & goal placement

§1–5 say _when energy is high_ and _how many_ events fit. This says **where each goal goes** — the
deterministic placement that turns a user's goals into a day. (Recurring goals here are the
_practices_ — settings "Hobbies". The finite, finish-line side — pursuits, time quotas, finish
pushes — is its own document: [GOALS.md](GOALS.md).) The old engine just stacked every goal
into one evening pile (and overflowed by _colliding_ them); this replaces that with energy- and
preference-aware placement around the user's **commitments** (work, school, class, appointment…).

### 6.1 What the research says about _when_ to do what

Each goal carries a **category** that sets a research-backed default time window and an energy _bias_
(does it want a high-energy slot, a low one, or is it flexible). The category — never the user — also
fixes the icon and the energy demand; the user can override the window.

- **Exercise → morning/early when there's a real gap, never crammed pre-work, never late.** Exercise
  timing modulates cardio-metabolic benefit. Meta-analytically, **evening exercise per se does not harm
  sleep — vigorous exercise ending within ~1 h of bedtime does** (lower sleep efficiency, more
  wake-after-onset). → Exercise defaults to **morning**, biased toward higher energy, **barred from the
  ~90 min before sleep**, and only takes a morning slot when one genuinely exists after breakfast
  (Stutz et al. 2019, Sports Med, doi:10.1007/s40279-018-1015-0; Nat Commun 2025 dose-response,
  PMC12000559; Chronobiology of Exercise — PMC10214902).
- **Skill practice / learning → high-energy / afternoon; study before sleep.** Motor-skill _acquisition_
  happens at any time but **afternoon training consolidates better**, and **pre-sleep study aids memory
  consolidation** overnight. → Practice biases to a high-energy window (morning peak or second wind);
  Read/learn defaults to **evening** (pre-sleep). (Time-of-day effects on skill acquisition &
  consolidation — PMC8993858 / Sci Rep 2022.)
- **Creative / insight work → off-peak, i.e. the evening.** Insight problems are solved _more often_
  at a person's **non-optimal** time of day — lower inhibitory focus widens associative scope (the
  **synchrony effect**). → Create defaults to **evening** (off-peak for the morning-type majority),
  stays energy-flexible, and is never placed in the pre-work scramble. (Wieth & Zacks 2011,
  doi:10.1080/13546783.2011.625663.)
- **High-demand goals avoid the post-lunch dip.** Alertness reliably sags in the early afternoon; the
  curve's 12-h harmonic encodes it, and placement adds an explicit penalty for high-demand goals whose
  midpoint falls in `[lunch+30, lunch+150]` (Monk 2005, doi:10.1016/j.csm.2004.12.002; Valdez 2019,
  PMC6430172).
- **Everything else** follows §1.4 **demand-matching**: high-demand goals into high-energy windows,
  restorative goals (relax, read) into the dips/evening; chronotype already shifts the curve (§2).

The per-category table (default window, energy bias, demand, icon, copy) lives in
`packages/ts/engine/src/goal-config.ts`; the per-paper numbers are collected in
[`docs/research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

### 6.1b Meals & the wake/sleep rims (anchors)

Three meals and two rims are first-class anchors, not leftovers:

- **Sleep-inertia buffer.** The first **~30 min after waking** is grogginess, not free time — nothing is
  scheduled into `[wake, wake+30]`; the _gentle start_ fills `[wake+30, wake+60]` (Tassi & Muzet 2000;
  Hilditch & McHill 2019, doi:10.2147/NSS.S188911). The energy curve mirrors this buffer with the
  post-wake dip (§2b) — calibrated by actual sleep when device data is connected.
- **Breaks** — the user's list (`Essentials.breaks`), each one a `meal`, a `drink` or a `pause`. A
  break with a pinned `at` is placed there verbatim; a blank one is placed from its `anchor`
  (morning / midday / evening) and nudged clear in 15-min steps if an auto-placed neighbour already
  holds the slot. A new account is seeded with three meals — Breakfast (morning), Lunch (midday),
  Dinner (evening) — which reproduces the previous hardcoded behaviour exactly; they carry no
  privilege in the model and can be renamed, retimed, skipped or deleted like any other break.
  The research below attaches to the **meal kind**, not to the words:
  - **morning meal at `wake + 60`** (30 min default) — eating within the first ~2 h of waking supports
    circadian alignment and regular-pattern benefits (St-Onge et al. 2017 AHA statement,
    doi:10.1161/CIR.0000000000000476 — vendored).
  - **midday meal** midday (existing anchor). Its slot is computed even when it is skipped: the
    commitment split and the post-lunch-dip penalty anchor to nominal midday, which is about the shape
    of the afternoon rather than about eating.
  - **evening meal at `min(max(midday+165, sleep−180), sleep−105)`** (45 min) — targets **≥2–3 h between
    dinner and bed**; a 22:00-vs-18:00 dinner measurably worsens nocturnal glucose and fat oxidation
    (St-Onge 2017; Gu et al. 2020, doi:10.1210/clinem/dgaa354).
  - a **drink** break defaults to 15 min and may carry `caffeineMg` (§3b); a **pause** defaults to 10.
- **Wind-down at `sleep − 60`** (45 min) — the best-evidenced sleep-hygiene lever after schedule
  regularity (Irish et al. 2015, doi:10.1016/j.smrv.2014.10.001).

### 6.2 Placement algorithm (`schedule.ts buildBaseSchedule`)

1. **Anchors** are laid first: commitment blocks (on their own days/hours), the sleep-inertia buffer,
   gentle start, **every break the user keeps**, wind-down (§6.1b). A **per-weekday busy map** tracks
   occupied intervals.
2. A **representative energy curve** (`baselineEnergy`, circadian shape is date-independent) gives
   predicted energy at any minute.
3. Goals are placed **most-constrained first** (specific window, higher demand, longer). Each goal scans
   the 15-min-aligned starts **on its recurrence days** that fit its duration + commute + a **10-min
   transition gap** and respect `avoidBeforeSleepMin`, scoring each by:
   _window match_ (×3) + _energy-bias fit_ + **window-center closeness** (replaces the old
   earliest-wins tiebreak that crammed flexible goals into the early morning) + an **adjacency bonus**
   (abutting existing blocks beats stranding slivers) + an **after-work bonus** for leisure on long
   (≥6 h) obligation days − a **post-lunch-dip penalty** for high-demand goals (§6.1). It takes the
   best slot **free on the most of its days**, places there, and marks the lanes busy — so **no two
   goals share a slot** and none lands on a commitment.
4. **Overflow is honest** (§5 budget): a goal that fits fewer days drops to a lower cadence, and one
   that fits _no_ slot is left **unplaced** and surfaced to the user ("your week is full") — never
   silently overlapped.

So with a 9–5: `cardio · daily` lands **after work** (the 8:30–9:00 sliver is honestly too small once
breakfast exists) but takes the morning when work starts later; `digital art` lands in loose **evening**
time, never at 07:00 before breakfast; `read · daily` lands in the evening.

### 6.3 Per-day conflict resolution (`resolve-day.ts`)

The base schedule is the _weekly ideal_; each day is repaired against that day's fixed reality
(`resolveDayConflicts`, run inside `expandSchedule` after overrides):

- **Fixed-that-day:** commitments, one-off user adds, and any block the user moved/resized that day
  (overrides pin it). **User choices always beat engine anchors.**
- **Wind-down yields, never dies.** If a fixed block overlaps `[sleep−60, sleep]` — the 21:00–23:00
  class — wind-down moves to **after** the latest such block (capped +3 h) and _effective lights-out_
  slides later, with an honest note ("Night class runs till 23:00 — wind down after it; lights out
  ≈ 23:45"). The routine survives; the bedtime flexes (Irish 2015: routine consistency > rigid clock).
- **Meals & gentle start** shift to the nearest free slot within ±90 min (shortening to 20 min if
  cramped), and are dropped with a note only as a last resort.
- **Displaced goals** relocate to the nearest free slot ≤3 h away that still respects their pre-sleep
  bar, else sit the day out with a note ("Skipped piano — today's packed").

The resolved day also reports a **`balance`** split (sleep / obligated / planned personal / free
minutes) and its **`conflictNotes`** on the `GeneratedDayPlan`.

---

## 7. Sources

Papers in [`docs/research/`](research/) (open-access PDFs where licensing allows; otherwise a link).

**Circadian / homeostatic baseline**

- Borbély et al., two-process model reappraisals — [PMC9540767](https://pmc.ncbi.nlm.nih.gov/articles/PMC9540767/); sleep-propensity & post-lunch-dip modeling — [PMC2647793](https://pmc.ncbi.nlm.nih.gov/articles/PMC2647793/).
- Time-of-day cognition / post-lunch dip / chronotype — [PMC6430172](https://pmc.ncbi.nlm.nih.gov/articles/PMC6430172/), [PubMed 8877121](https://pubmed.ncbi.nlm.nih.gov/8877121/), [PMC10683050](https://pmc.ncbi.nlm.nih.gov/articles/PMC10683050/).

**Modulators**

- Menstrual cycle — [PLOS One meta-analysis](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0318576), [PMC12384028](https://pmc.ncbi.nlm.nih.gov/articles/PMC12384028/), [PubMed 18413151](https://pubmed.ncbi.nlm.nih.gov/18413151/).
- Weather/sunlight/temperature — [weather & daily mood](https://www.researchgate.net/publication/23302100_The_Effects_of_Weather_on_Daily_Mood_A_Multilevel_Approach), [temperature ≈ 21°C](https://link.springer.com/article/10.1007/BF01044907).

**Sleep, recovery & device signals (§2b)**

- Sleep inertia magnitude & time-course — Tassi & Muzet 2000, _Sleep Med Rev_ — [doi:10.1053/smrv.2000.0098](https://doi.org/10.1053/smrv.2000.0098); dissipation ~15–60 min — Hilditch & McHill 2019 — [doi:10.2147/NSS.S188911](https://doi.org/10.2147/NSS.S188911).
- Cumulative dose-response of sleep restriction (debt) — Van Dongen et al. 2003, _Sleep_ 26(2):117–126 — [doi:10.1093/sleep/26.2.117](https://doi.org/10.1093/sleep/26.2.117).
- Three-process alertness model (post-wake _W_, pre-sleep decline) — Åkerstedt & Folkard 1997 — [doi:10.3109/07420529709001149](https://doi.org/10.3109/07420529709001149).
- Acute exercise → transient alertness/arousal boost — [PMC5928534](https://pmc.ncbi.nlm.nih.gov/articles/PMC5928534/) (also §3).
- Pre-sleep wind-down / sleep hygiene — Irish et al. 2015 — [PMC4400203](https://pmc.ncbi.nlm.nih.gov/articles/PMC4400203/) (also §6).

**Observed rhythm & sleep guidance (§2c)**

- DLMO tracks the habitual sleep schedule — Burgess & Eastman 2005, _Neurosci Lett_ — [doi:10.1016/j.neulet.2005.03.038](https://doi.org/10.1016/j.neulet.2005.03.038).
- The "forbidden zone" / wake-maintenance zone before DLMO — Lavie 1986 — [doi:10.1016/0013-4694(86)90123-9](<https://doi.org/10.1016/0013-4694(86)90123-9>).
- Nap length vs benefit & inertia (brief naps win) — Brooks & Lack 2006, _Sleep_ 29(6):831–840 — [doi:10.1093/sleep/29.6.831](https://doi.org/10.1093/sleep/29.6.831); Hilditch et al. 2016 — [doi:10.1016/j.sleep.2016.12.016](https://doi.org/10.1016/j.sleep.2016.12.016).
- Circadian adjustment in (consistent) shift schedules is partial — Folkard 2008, _Chronobiol Int_ 25(2) — [doi:10.1080/07420520802106835](https://doi.org/10.1080/07420520802106835).
- Practical phase-advance rate ~15–30 min/day; larger jumps fail outside the lab — chronotherapy practice ([overview](<https://en.wikipedia.org/wiki/Chronotherapy_(sleep_phase)>)); advancing rhythms gradually pre-shift — Eastman & Burgess — [PMC1249488](https://pmc.ncbi.nlm.nih.gov/articles/PMC1249488/), [PMC3841985](https://pmc.ncbi.nlm.nih.gov/articles/PMC3841985/).
- After a single bad night: keep the regular schedule, don't chase it ("sleeping in is self-inflicted jet lag") — [Cleveland Clinic](https://newsroom.clevelandclinic.org/2025/01/17/how-to-bounce-back-from-a-bad-nights-sleep), [Henry Ford Health](https://www.henryford.com/blog/2025/03/how-to-recover-from-a-bad-nights-sleep); ~2 nights of natural recovery — sleep-recovery literature.

**Partial entrainment (§2d)**

- Complete circadian adjustment in permanent night work is rare (~3% full, ~25% partial) — Folkard 2008, _Chronobiol Int_ 25(2) — [doi:10.1080/07420520802106835](https://doi.org/10.1080/07420520802106835).
- Compromise phase position / anchor sleep for night workers — Smith & Eastman 2008, _Sleep_ 31(12) — [doi:10.1093/sleep/31.12.1639](https://doi.org/10.1093/sleep/31.12.1639).
- Day sleep is shortened by the circadian alerting signal — Åkerstedt 2003 shift-work sleepiness review — [doi:10.1093/occmed/kqg046](https://doi.org/10.1093/occmed/kqg046).
- Chronotype distribution (mid-sleep ~01:30–06:30 spans natural variation) — Roenneberg et al., MCTQ literature — [doi:10.1177/0748730402239679](https://doi.org/10.1177/0748730402239679).

**Activity-effects layer**

- Acute exercise → cognition/arousal — [PMC5928534](https://pmc.ncbi.nlm.nih.gov/articles/PMC5928534/), [PMC11519892](https://pmc.ncbi.nlm.nih.gov/articles/PMC11519892/).
- Mental fatigue & recovery — [PMC7785754](https://pmc.ncbi.nlm.nih.gov/articles/PMC7785754/), [PMC9786280](https://pmc.ncbi.nlm.nih.gov/articles/PMC9786280/).
- Gaming/leisure vitality (SDT) — [Ryan, Rigby & Przybylski 2006 (PDF)](https://selfdeterminationtheory.org/SDT/documents/2006_RyanRigbyPrzybylski_MandE.pdf), [PMC8829687](https://pmc.ncbi.nlm.nih.gov/articles/PMC8829687/).
- Attention Restoration Theory — [PMC3724873](https://pmc.ncbi.nlm.nih.gov/articles/PMC3724873/).

**Cost + success/failure offset (competence × value)**

- Self-efficacy / mastery — [Bandura (APA)](https://www.apa.org/research-practice/conduct-research/self-efficacy-human-agency), [PMC5070217](https://pmc.ncbi.nlm.nih.gov/articles/PMC5070217/).
- Flow / challenge-skill balance — [meta-analysis](https://www.researchgate.net/publication/267450034_The_challenge-skill_balance_and_antecedents_of_flow_A_meta-analytic_investigation).
- Achievement (outcome) emotions — [Pekrun control-value (PDF)](https://cfrps.unistra.fr/fileadmin/uploads/websites/cfrps/Master/2022-2023/motivation/Pekrun_-_The_Control-Value_Theory_of_Achievement_Emotions-_Assumptions__Corollaries__and_Implications_for_Educational_Research_and_Practice.pdf).
- Progress principle / small wins — [Amabile & Kramer (HBR)](https://hbr.org/2011/05/the-power-of-small-wins).

**Interests & cadence**

- Intrinsic motivation / interest → vitality (SDT) — [SDT intrinsic motivation](https://selfdeterminationtheory.org/topics/application-intrinsic-motivation/), [PMC8656453](https://pmc.ncbi.nlm.nih.gov/articles/PMC8656453/).
- Variety & frequency / hedonic-adaptation prevention — [Sheldon & Lyubomirsky (PDF)](https://sonjalyubomirsky.com/wp-content/uploads/2024/03/Lyubomirsky-2011.pdf), [Testing the HAP model (PDF)](https://greatergood.berkeley.edu/images/uploads/The_Challenge_of_Staying_Happier.pdf).

**Activity timing, meals & per-day resolution (§6)**

- Evening exercise & sleep meta-analysis — Stutz, Eiholzer & Spengler 2019, _Sports Med_ 49:269–287 — [doi:10.1007/s40279-018-1015-0](https://doi.org/10.1007/s40279-018-1015-0); dose-response replication — [PMC12000559](https://pmc.ncbi.nlm.nih.gov/articles/PMC12000559/).
- Meal timing & frequency (AHA statement) — St-Onge et al. 2017, _Circulation_ — [doi:10.1161/CIR.0000000000000476](https://doi.org/10.1161/CIR.0000000000000476) — **vendored**.
- Late-dinner metabolism — Gu et al. 2020, _JCEM_ 105(8) — [doi:10.1210/clinem/dgaa354](https://doi.org/10.1210/clinem/dgaa354).
- Caffeine & sleep — Drake et al. 2013, _J Clin Sleep Med_ 9(11):1195–1200 — [doi:10.5664/jcsm.3170](https://doi.org/10.5664/jcsm.3170).
- Caffeine pharmacokinetics — Lin et al. 2022, _Front Nutr_ — [doi:10.3389/fnut.2021.787225](https://doi.org/10.3389/fnut.2021.787225) (vendored: `docs/research/lin-2022-recover-caffeine.pdf`); corroborated by Institute of Medicine 2001, _Caffeine for the Sustainment of Mental Task Performance_ — [NBK223808](https://www.ncbi.nlm.nih.gov/books/NBK223808/).
- Sleep inertia — Tassi & Muzet 2000, _Sleep Med Rev_ — [doi:10.1053/smrv.2000.0098](https://doi.org/10.1053/smrv.2000.0098); Hilditch & McHill 2019 — [doi:10.2147/NSS.S188911](https://doi.org/10.2147/NSS.S188911).
- Sleep hygiene — Irish et al. 2015, _Sleep Med Rev_ 22:23–36 — [PMC4400203](https://pmc.ncbi.nlm.nih.gov/articles/PMC4400203/).
- Synchrony effect (insight at off-peak) — Wieth & Zacks 2011, _Thinking & Reasoning_ 17(4) — [doi:10.1080/13546783.2011.625663](https://doi.org/10.1080/13546783.2011.625663).
- Post-lunch dip — Monk 2005, _Clin Sports Med_ 24(2) — [doi:10.1016/j.csm.2004.12.002](https://doi.org/10.1016/j.csm.2004.12.002).
- Walking & creativity — Oppezzo & Schwartz 2014, _JEP:LMC_ 40(4) — [doi:10.1037/a0036577](https://doi.org/10.1037/a0036577) — **vendored**.
- Nature & attention restoration — Kaplan 1995, _J Environ Psychol_ 15(3) — [doi:10.1016/0272-4944(95)90001-2](<https://doi.org/10.1016/0272-4944(95)90001-2>).
- Parameter table → [`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

**Day structure / event budget (§5)**

- Attention residue when switching tasks — Leroy 2009, _Org. Behavior & Human Decision Processes_ 109(2):168–181 — [RePEc](https://ideas.repec.org/a/eee/jobhdp/v109y2009i2p168-181.html).
- Cost of interrupted work / ~23 min to refocus — Mark, Gudith & Klocke 2008, _CHI_ — [ACM](https://dl.acm.org/doi/10.1145/1357054.1357072); attention fragmentation (~47 s) — Mark, _Attention Span_ (2023).
- Basic rest–activity cycle (BRAC), ~90–120 min — Kleitman — [overview](https://en.wikipedia.org/wiki/Basic_rest%E2%80%93activity_cycle).
- ~4 h/day deep-work ceiling — Newport, _Deep Work_; Ericsson et al. deliberate-practice limits — [PMC overview](https://pmc.ncbi.nlm.nih.gov/articles/PMC9211580/).
- Working-memory limit 7 ± 2 — Miller 1956, _Psychological Review_ 63(2):81–97.
- Behavioural activation (≥1 mastery + 1 pleasure/day) — Cuijpers, van Straten & Warmerdam 2007 meta-analysis — [ScienceDirect](https://www.sciencedirect.com/science/article/abs/pii/S027273580600136X).
- Activity diversity ↔ affect & cognitive health — Urban-Wojcik et al. 2022 — [PMC8754752](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8754752/); real-world experiential diversity → positive affect — Heller et al. 2020.
