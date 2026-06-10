# Pendi — Energy Model & Recommendation Science

This is the **science of record** for how Pendi predicts a person's energy across the day and turns
that into recommendations. The deterministic parts of the algorithm in
[`packages/ts/engine`](../packages/ts/engine) implement this document 1:1. Source papers are in
[`docs/research/`](research/).

> **Honesty & ethics.** This is a *heuristic estimate* built from population-level research — **not
> medical advice or a personal diagnosis**. Individual variation is large. Every modulator
> (especially the menstrual-cycle one) is **opt-in, private, and overridable**, and framed gently
> (see `PRODUCT.md`: encourage, never pressure). Pendi proposes; the person decides.

## Core principle: deterministic science, warm copy

- **Chronobiology → the energy curve.** Deterministic, explainable, identical run-to-run.
- **Rules (+ optional AI) → the recommendations.** Warm, varied, condition-aware.

We never let a black box invent the energy science. When an `ANTHROPIC_API_KEY` is present, Claude
only rewrites the *wording* of recommendations over the already-computed curve.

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

A sum of harmonics so the shape is realistically *skewed*:

```
C(t) = A₁·sin(ω(t−φ)) + A₂·sin(2ω(t−φ) + ψ)          ω = 2π / 24h
```

- The **12-hour second harmonic (A₂)** produces the **post-lunch dip** — research shows the dip is
  endogenous/circadian, "related to the strength of the 12-hour harmonic," *not* caused by eating.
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
  - *Menstrual* (≈ days 1–5) and *late-luteal / premenstrual* (≈ last 5 days): research associates
    these with higher symptom burden, lower self-reported energy, slower reaction times, and (for
    some) PMS/PMDD mood effects → load multiplier `m ≈ 0.85–0.92`; recommender biases toward lighter
    load, more rest, self-compassion framing.
  - *Follicular / ovulation* (≈ days 6–16): better performance/faster RTs → `m ≈ 1.0`, supports
    deep-focus work.
  - **Strong individuality** — a gentle default, fully opt-in/overridable, never an assumption.
- **Weather** — small effect on energy, larger on *content*. Comfortable temp (~18–22 °C, peak ≈ 21
  °C) + daylight → slight boost `w ≈ 1.0–1.05`; heat >~26 °C, cold, or low-light/rain → slight
  reduction and indoor-leaning suggestions. The curve effect is deliberately small; weather mainly
  flips outdoor↔indoor.

```
E(t) = clamp( normalize(C(t) − S(t)) · m_cycle · w_weather , 0, 1 )   sampled every 30 min (48 pts)
```

---

## 3. Activity-effects layer (the curve is reactive)

The baseline is the prediction for a *neutral* day. Real energy is perturbed by **what you do**:

```
E_effective(t) = clamp( E_baseline(t) + Σᵢ kᵢ(t − tᵢ) , 0, 1 )
```

Each completed/planned activity contributes a time-decaying kernel `kᵢ` (quick rise then exponential
decay), scaled by type, intensity, duration, outcome. Each effect ≈ ±0.05–0.15, decay ≈ 30–120 min.

- **Minor physical activity → transient boost.** A ~10-min light bout lifts alertness/arousal but
  fades within ~30 min. → small positive kernel, fast onset, ~30–60 min decay. *Design use: a
  light-movement nudge in the post-lunch dip buys a real lift.*
- **Demanding cognitive work / vigilance → mental-fatigue after-effect.** Prolonged demand →
  "subjective tiredness and lack of energy," impairs the next task; recovers with rest. → negative
  kernel growing with duration, recovered by a following rest/restorative block.
- **Leisure & gaming → outcome-dependent (the "good vs bad session" effect).** Per
  self-determination theory, play that *satisfies* needs (autonomy/competence/relatedness) restores
  vitality; play that *frustrates* needs drains it. → kernel sign/size set by an outcome parameter.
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

For a *planned* day the model applies each block's **expected** delta (by `activityType`), so the
predicted curve already reflects the plan (a midday walk bumps the post-lunch trough). When the user
logs **how a block actually went**, the model re-applies that kernel with the real `outcome` and
re-predicts the rest of the day — the "predicted line graph" is adaptive. (Logging UI is a later
capability; the model supports it now.)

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
   - **Interests** (music/art/games/anime/…) fill the *content* of leisure/personal/movement blocks.
     Interest-aligned activity is intrinsically motivating (SDT autonomy/competence → vitality) → more
     likely a "good session" → positive offset.
3. **Cadence / frequency** (what to recommend *how often*): each interest has a **target weekly
   cadence**. A recency-weighted scheduler features the most "due" interests each day
   (`score ≈ cadence × time-since-last`) and **varies timing/form to prevent hedonic adaptation** —
   alternating interests, altering execution, never over-recommending one thing (variety + fresh
   experiences sustain the benefit; Sheldon & Lyubomirsky HAP model). Takes recent history as input.
4. **Sequence for energy** (uses §3 deltas): light-movement nudge in the post-lunch dip; don't stack
   two draining blocks; restorative/movement reset after demanding work; time-box leisure toward
   need-satisfaction.
5. **Tone**: warm, encouraging, opt-in, reversible. Never streaks/guilt/urgency.
6. **With `ANTHROPIC_API_KEY`**: Claude gets the *computed* curve + profile + weather + cycle phase
   and writes the block copy + greeting in Pendi's voice (may fine-tune boundaries), returning
   schema-validated JSON; on any failure it falls back to the rule-based copy. The science stays
   deterministic.

---

## 5. Day structure — how many events should a day hold?

Energy says *when* to do things; this says *how many distinct things* a day should hold. Too few
events ⇒ monotony and missed mastery/pleasure; too many ⇒ fragmentation, attention residue, and
stress. Several independent literatures converge on a narrow band, and Pendi computes a comfortable
target per person.

> **Advisory, not a cap.** This budget is *guidance*, never a hard limit. The user decides how many
> goals they want — autonomy is itself a driver of wellbeing (SDT). If they want to game, practice
> piano, socialize, and do art *every day*, Pendi schedules all four (see
> [`SCHEDULING.md`](SCHEDULING.md)). The energy science informs *ordering and pacing*; it does not
> truncate the user's day. `eventBudget` is surfaced as a gentle "this is a lot for one day" signal.

### 5.1 What bounds the count

- **Switching is expensive.** Every task switch leaves *attention residue* — part of your mind stays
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
  activities/day — one *mastery*, one *pleasure*** (Cuijpers et al. meta-analysis); and *activity
  diversity* itself is linked to better affect and cognitive health (Urban-Wojcik et al. 2022). So a
  day needs at least a handful of distinct, meaningful events — not one long undifferentiated block.

These bound the same number from both sides: **~5 (floor) to ~9 (ceiling) distinct activity events
per day**, with **~6–7 a comfortable default** for a typical 16 h waking window — which is also why
the rule-based template lands at 5–7 (§4.1).

### 5.2 Per-person event budget

`packages/ts/engine/src/day-structure.ts` turns a profile into an **event budget**:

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
*science* (the curve, demand-matching) stays deterministic. Without a key, the rule-based 5–7 block
template stands as-is; it already sits inside the band.

---

## 6. Activity timing & goal placement

§1–5 say *when energy is high* and *how many* events fit. This says **where each goal goes** — the
deterministic placement that turns a user's goals into a day. The old engine just stacked every goal
into one evening pile (and overflowed by *colliding* them); this replaces that with energy- and
preference-aware placement around the user's **commitments** (work, school, class, appointment…).

### 6.1 What the research says about *when* to do what

Each goal carries a **category** that sets a research-backed default time window and an energy *bias*
(does it want a high-energy slot, a low one, or is it flexible). The category — never the user — also
fixes the icon and the energy demand; the user can override the window.

- **Exercise → morning/early when there's a real gap, never crammed pre-work, never late.** Exercise
  timing modulates cardio-metabolic benefit. Meta-analytically, **evening exercise per se does not harm
  sleep — vigorous exercise ending within ~1 h of bedtime does** (lower sleep efficiency, more
  wake-after-onset). → Exercise defaults to **morning**, biased toward higher energy, **barred from the
  ~90 min before sleep**, and only takes a morning slot when one genuinely exists after breakfast
  (Stutz et al. 2019, Sports Med, doi:10.1007/s40279-018-1015-0; Nat Commun 2025 dose-response,
  PMC12000559; Chronobiology of Exercise — PMC10214902).
- **Skill practice / learning → high-energy / afternoon; study before sleep.** Motor-skill *acquisition*
  happens at any time but **afternoon training consolidates better**, and **pre-sleep study aids memory
  consolidation** overnight. → Practice biases to a high-energy window (morning peak or second wind);
  Read/learn defaults to **evening** (pre-sleep). (Time-of-day effects on skill acquisition &
  consolidation — PMC8993858 / Sci Rep 2022.)
- **Creative / insight work → off-peak, i.e. the evening.** Insight problems are solved *more often*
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
  scheduled into `[wake, wake+30]`; the *gentle start* fills `[wake+30, wake+60]` (Tassi & Muzet 2000;
  Hilditch & McHill 2019, doi:10.2147/NSS.S188911).
- **Breakfast at `wake + 60`** (30 min) — eating within the first ~2 h of waking supports circadian
  alignment and regular-pattern benefits (St-Onge et al. 2017 AHA statement,
  doi:10.1161/CIR.0000000000000476 — vendored).
- **Lunch** midday (existing anchor).
- **Dinner at `min(max(lunch+165, sleep−180), sleep−105)`** (45 min) — targets **≥2–3 h between dinner
  and bed**; a 22:00-vs-18:00 dinner measurably worsens nocturnal glucose and fat oxidation (St-Onge
  2017; Gu et al. 2020, doi:10.1210/clinem/dgaa354).
- **Wind-down at `sleep − 60`** (45 min) — the best-evidenced sleep-hygiene lever after schedule
  regularity (Irish et al. 2015, doi:10.1016/j.smrv.2014.10.001).

### 6.2 Placement algorithm (`schedule.ts buildBaseSchedule`)

1. **Anchors** are laid first: commitment blocks (on their own days/hours), the sleep-inertia buffer,
   gentle start, **breakfast, lunch, dinner**, wind-down (§6.1b). A **per-weekday busy map** tracks
   occupied intervals.
2. A **representative energy curve** (`baselineEnergy`, circadian shape is date-independent) gives
   predicted energy at any minute.
3. Goals are placed **most-constrained first** (specific window, higher demand, longer). Each goal scans
   the 15-min-aligned starts **on its recurrence days** that fit its duration + commute + a **10-min
   transition gap** and respect `avoidBeforeSleepMin`, scoring each by:
   *window match* (×3) + *energy-bias fit* + **window-center closeness** (replaces the old
   earliest-wins tiebreak that crammed flexible goals into the early morning) + an **adjacency bonus**
   (abutting existing blocks beats stranding slivers) + an **after-work bonus** for leisure on long
   (≥6 h) obligation days − a **post-lunch-dip penalty** for high-demand goals (§6.1). It takes the
   best slot **free on the most of its days**, places there, and marks the lanes busy — so **no two
   goals share a slot** and none lands on a commitment.
4. **Overflow is honest** (§5 budget): a goal that fits fewer days drops to a lower cadence, and one
   that fits *no* slot is left **unplaced** and surfaced to the user ("your week is full") — never
   silently overlapped.

So with a 9–5: `cardio · daily` lands **after work** (the 8:30–9:00 sliver is honestly too small once
breakfast exists) but takes the morning when work starts later; `digital art` lands in loose **evening**
time, never at 07:00 before breakfast; `read · daily` lands in the evening.

### 6.3 Per-day conflict resolution (`resolve-day.ts`)

The base schedule is the *weekly ideal*; each day is repaired against that day's fixed reality
(`resolveDayConflicts`, run inside `expandSchedule` after overrides):

- **Fixed-that-day:** commitments, one-off user adds, and any block the user moved/resized that day
  (overrides pin it). **User choices always beat engine anchors.**
- **Wind-down yields, never dies.** If a fixed block overlaps `[sleep−60, sleep]` — the 21:00–23:00
  class — wind-down moves to **after** the latest such block (capped +3 h) and *effective lights-out*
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
- Evening exercise & sleep meta-analysis — Stutz, Eiholzer & Spengler 2019, *Sports Med* 49:269–287 — [doi:10.1007/s40279-018-1015-0](https://doi.org/10.1007/s40279-018-1015-0); dose-response replication — [PMC12000559](https://pmc.ncbi.nlm.nih.gov/articles/PMC12000559/).
- Meal timing & frequency (AHA statement) — St-Onge et al. 2017, *Circulation* — [doi:10.1161/CIR.0000000000000476](https://doi.org/10.1161/CIR.0000000000000476) — **vendored**.
- Late-dinner metabolism — Gu et al. 2020, *JCEM* 105(8) — [doi:10.1210/clinem/dgaa354](https://doi.org/10.1210/clinem/dgaa354).
- Sleep inertia — Tassi & Muzet 2000, *Sleep Med Rev* — [doi:10.1053/smrv.2000.0098](https://doi.org/10.1053/smrv.2000.0098); Hilditch & McHill 2019 — [doi:10.2147/NSS.S188911](https://doi.org/10.2147/NSS.S188911).
- Sleep hygiene — Irish et al. 2015, *Sleep Med Rev* 22:23–36 — [PMC4400203](https://pmc.ncbi.nlm.nih.gov/articles/PMC4400203/).
- Synchrony effect (insight at off-peak) — Wieth & Zacks 2011, *Thinking & Reasoning* 17(4) — [doi:10.1080/13546783.2011.625663](https://doi.org/10.1080/13546783.2011.625663).
- Post-lunch dip — Monk 2005, *Clin Sports Med* 24(2) — [doi:10.1016/j.csm.2004.12.002](https://doi.org/10.1016/j.csm.2004.12.002).
- Walking & creativity — Oppezzo & Schwartz 2014, *JEP:LMC* 40(4) — [doi:10.1037/a0036577](https://doi.org/10.1037/a0036577) — **vendored**.
- Nature & attention restoration — Kaplan 1995, *J Environ Psychol* 15(3) — [doi:10.1016/0272-4944(95)90001-2](https://doi.org/10.1016/0272-4944(95)90001-2).
- Parameter table → [`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

**Day structure / event budget (§5)**
- Attention residue when switching tasks — Leroy 2009, *Org. Behavior & Human Decision Processes* 109(2):168–181 — [RePEc](https://ideas.repec.org/a/eee/jobhdp/v109y2009i2p168-181.html).
- Cost of interrupted work / ~23 min to refocus — Mark, Gudith & Klocke 2008, *CHI* — [ACM](https://dl.acm.org/doi/10.1145/1357054.1357072); attention fragmentation (~47 s) — Mark, *Attention Span* (2023).
- Basic rest–activity cycle (BRAC), ~90–120 min — Kleitman — [overview](https://en.wikipedia.org/wiki/Basic_rest%E2%80%93activity_cycle).
- ~4 h/day deep-work ceiling — Newport, *Deep Work*; Ericsson et al. deliberate-practice limits — [PMC overview](https://pmc.ncbi.nlm.nih.gov/articles/PMC9211580/).
- Working-memory limit 7 ± 2 — Miller 1956, *Psychological Review* 63(2):81–97.
- Behavioural activation (≥1 mastery + 1 pleasure/day) — Cuijpers, van Straten & Warmerdam 2007 meta-analysis — [ScienceDirect](https://www.sciencedirect.com/science/article/abs/pii/S027273580600136X).
- Activity diversity ↔ affect & cognitive health — Urban-Wojcik et al. 2022 — [PMC8754752](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8754752/); real-world experiential diversity → positive affect — Heller et al. 2020.
