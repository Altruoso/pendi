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

## 5. Sources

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
