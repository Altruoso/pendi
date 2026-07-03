# Extracted scheduling parameters

Quantitative findings the engine encodes, with their sources. Papers marked
**[vendored]** have the PDF + MarkItDown conversion in this directory; the rest
are cited by DOI/URL (publisher bot-walls blocked automated download — fetch
manually if needed). Engine code references this file from
`packages/ts/engine/src/{schedule,resolve-day,goal-config,substitutions}.ts`
and `docs/ENERGY_MODEL.md`.

## Sleep & evenings

- **Sleep inertia — don't schedule the first ~30 min after waking.**
  Performance and alertness are measurably impaired for at least 15–30 min
  after waking (severe cases up to hours). Engine: the `[wake, wake+30]`
  buffer is marked busy; the "gentle start" block fills `[wake+30, wake+60]`.
  Sources: Tassi & Muzet 2000, _Sleep inertia_, Sleep Med Rev 4(4)
  (doi:10.1053/smrv.2000.0098); Hilditch & McHill 2019, _Sleep inertia:
  current insights_, Nat Sci Sleep 11:155–165 (doi:10.2147/NSS.S188911, open
  access at Dove/PMC6710480).

- **Evening exercise is fine — vigorous exercise ending <1 h before bed is
  not.** Meta-analytic evidence: evening exercise overall does _not_ harm
  sleep (slightly more slow-wave sleep), but vigorous exercise ending within
  ~1 h of bedtime lowers sleep efficiency and raises wake-after-sleep-onset.
  Engine: `exercise.avoidBeforeSleepMin = 90` (90 min bar = 45–60 min cushion
  past the ~1 h finding for cool-down/shower).
  Sources: Stutz, Eiholzer & Spengler 2019, Sports Med 49:269–287
  (doi:10.1007/s40279-018-1015-0); dose-response replication in Nat Commun
  16:3297 (2025), PMC12000559.

- **A consistent pre-sleep wind-down protects sleep.** Sleep-hygiene
  components with the strongest evidence: regular schedule, light/screen
  reduction before bed, and a buffer between stimulating activity and sleep.
  Engine: daily 45-min wind-down anchored at `sleep − 60`; per-day resolution
  moves it _after_ late obligations rather than deleting it (lights-out slides
  later — the routine survives).
  Source: Irish et al. 2015, _The role of sleep hygiene in promoting public
  health_, Sleep Med Rev 22:23–36 (doi:10.1016/j.smrv.2014.10.001, PMC4400203).

## Meals **[vendored: st-onge-2017-meal-timing-aha]**

- **Eat breakfast; eat it early.** Breakfast consumption is associated with
  better cardiometabolic profiles; meal irregularity is the consistent
  negative. Engine: daily breakfast anchor at `wake + 60` (within the first
  ~2 h of waking), 30 min.
- **Finish dinner well before bed.** Later energy intake aligns poorly with
  circadian glucose tolerance (evening insulin sensitivity is lower); a late
  (22:00 vs 18:00) dinner produces ~18% higher peak glucose and ~10% lower
  overnight fat oxidation in healthy adults. Engine: dinner anchored at
  `min(max(lunch+165, sleep−180), sleep−105)` — i.e. targets ≥2–3 h between
  fork and pillow, never less than ~1¾ h.
  Sources: St-Onge et al. 2017, _Meal Timing and Frequency_, Circulation
  135:e96–e121 (doi:10.1161/CIR.0000000000000476) **[vendored]**; Gu et al.
  2020, _Metabolic Effects of Late Dinner in Healthy Volunteers_, J Clin
  Endocrinol Metab 105(8):2789–2802 (doi:10.1210/clinem/dgaa354).

## Time-of-day cognition

- **Post-lunch dip: keep high-demand work out of ~13:00–15:00.** Alertness
  and sustained attention dip in the early afternoon (visible in the circadian
  harmonic + post-prandial load) independent of whether lunch was eaten,
  though lunch deepens it. Engine: the baseline curve's 12-h harmonic troughs
  at ~14:00, _plus_ an explicit `−0.35` placement penalty for high-energy-bias
  goals whose midpoint falls in `[lunch+30, lunch+150]`.
  Sources: Monk 2005, _The post-lunch dip in performance_, Clin Sports Med
  24(2):e15–23 (doi:10.1016/j.csm.2004.12.002); Valdez 2019, _Circadian
  rhythms in attention_, Yale J Biol Med 92(1):81–92 (PMC6430172).

- **Insight (creative) work peaks at NON-optimal hours — the synchrony
  effect.** Insight-problem solving is reliably _better_ at one's circadian
  off-peak (evening for morning types); analytic problem solving shows no
  consistent time-of-day effect. Engine: `create.defaultWindow = "evening"`
  with `energyBias: "flex"` — creative goals get loose evening time, never the
  pre-work scramble (which the old earliest-wins tiebreak produced).
  Source: Wieth & Zacks 2011, _Time of day effects on problem solving: When
  the non-optimal is optimal_, Thinking & Reasoning 17(4):387–401
  (doi:10.1080/13546783.2011.625663).

- **Walking boosts divergent creativity ~60–80% while walking and shortly
  after** **[vendored: oppezzo-schwartz-2014-walking-creativity]** — indoor
  treadmill or outdoor both work; the effect carries into a sitting session
  right after a walk. Engine/copy: movement blocks before creative blocks are
  favored by the adjacency bonus; substitution copy suggests a walk when
  weather allows.
  Source: Oppezzo & Schwartz 2014, _Give your ideas some legs_, JEP:LMC
  40(4):1142–1152 (doi:10.1037/a0036577).

## Restoration & weather substitution

- **Nature exposure restores directed attention** (Attention Restoration
  Theory): even brief green time recovers attentional capacity that effortful
  focus depletes. Engine: outdoor-tagged blocks are preferred when weather is
  fine; when it isn't, `substitutions.ts` reroutes _movement_ through
  indoor-capable amenities (VR cardio, treadmill…) rather than dropping it —
  the restoration/exercise dose survives the weather.
  Source: Kaplan 1995, _The restorative benefits of nature_, J Environ Psychol
  15(3):169–182 (doi:10.1016/0272-4944(95)90001-2).

## Pursuits & you-time quotas

Engine code references: `packages/ts/engine/src/{pursuits,catalog,schedule}.ts`
(`PURSUIT_TUNING`, `QUOTA_TUNING`) and `docs/GOALS.md`.

- **Goal gradient: effort accelerates with _proportional_ closeness to the
  finish line** **[vendored: kivetz-2006-goal-gradient]** — café reward cards
  show ~20% shorter inter-purchase intervals near completion (~16% total
  compression); the canonical distance term is `d_t = (total − current) /
total`, and effort _resets to baseline_ after each completed goal. Engine:
  `goalDistanceOf()` is the eligibility term everywhere; evening pursuit
  suggestion arms at `d_t ≤ 0.33`, finish-push at `d_t ≤ 0.25`
  (`pushMaxDistance`); `cooldownDays = 3` blocks chaining the next pursuit at
  push intensity (also matches the warm no-pressure tone).
  Source: Kivetz, Urminsky & Zheng 2006, JMR 43(1):39–58
  (doi:10.1509/jmkr.43.1.39).

- **Endowed progress: a credited head start raises completion.** A 12-stamp
  card with 2 pre-stamps (same real requirement as 10) completes ~20% faster;
  car-wash field experiment: completion 19% → 34%. Engine/UI: pursuit creation
  backfills `progress.current` from any creditable source (watched episodes,
  hours already played) — a started thing never renders at 0%.
  Sources: Kivetz 2006 (illusionary-progress experiments) **[vendored]**;
  Nunes & Drèze 2006, JCR 32(4):504–512 (doi:10.1086/500480).

- **Monitoring progress raises attainment — if it's recorded, and more if
  it's told to someone** **[vendored: harkin-2016-progress-monitoring-meta]**
  — 138 experiments, N=19,951: attainment d+ = 0.40 (RCT-only 0.33);
  _recording_ the monitored info beats not (0.43 vs 0.29; objective outcomes
  0.57 vs 0.23); _reporting_ progress to a recipient roughly triples the
  private effect (0.47–0.55 vs 0.19). Framing (%-done vs amount-left) is a
  null moderator. Engine/UI: progress logging is an explicit one-tap act
  (auto-detected progress must be user-confirmed before it's logged);
  `quotas.weekAnchor` drives a weekly review chat moment where the user
  _tells_ Pendi how pursuits went.
  Source: Harkin et al. 2016, Psych Bull 142(2):198–229 (doi:10.1037/bul0000025).

- **Specific targets + pace feedback beat vague intentions**
  **[vendored: locke-latham-2002-goal-setting]** — specific difficult goals
  outperform "do your best" (d = .42–.80); goals without progress feedback
  forfeit most of the effect; distal goals work better decomposed into
  proximal sub-goals. Engine/UI: every pursuit has a measurable
  `progress.total`; pace copy states both the current trajectory ("at ~2 h a
  week you'll finish around Jul 5") and the required pace when a target date
  exists.
  Source: Locke & Latham 2002, Am Psychol 57(9):705–717
  (doi:10.1037/0003-066X.57.9.705).

- **Implementation intentions: a concrete when/where slot nearly doubles
  enactment** **[vendored: gollwitzer-sheeran-2006 + NCI summary]** — if-then
  plans add d = .65 over bare intentions (whose baseline enactment is ~53%);
  initiation d = .61, _shielding ongoing pursuit from derailment_ d = .77;
  effects require a strong underlying intention. Engine: pursuits/todos are
  offered concrete schedule slots; a booked finish-push slot is legitimately
  _shielded_ (conflicting discretionary blocks pause for the range); pushes
  are only ever user-initiated (the intention-strength gate).
  Source: Gollwitzer & Sheeran 2006, Adv Exp Soc Psychol 38:69–119
  (doi:10.1016/S0065-2601(06)38002-1).

- **Discretionary time has a sweet spot — roughly 2–5 h per day, ~3.5 h
  midpoint** **[vendored: sharif-2021-discretionary-time]** — N=35,375 across
  NSCW + ATUS: negative quadratic between free time and well-being; _too
  little_ hurts via stress, _too much_ hurts only when spent unproductively
  (productive/social/active use erases the penalty). Engine:
  `QUOTA_TUNING.youTimeFloorMin = 120`, `youTimeCeilMin = 300`,
  `youTimeDefaultMin = 210` per wake→sleep cycle; under-floor days get
  pressure-relief notes (never guilt); over-ceiling days are _never_ warned —
  suggestion copy just leans active/social/mastery.
  Source: Sharif, Mogilner & Hershfield 2021, JPSP 121(4):933–947
  (doi:10.1037/pspp0000391).

- **Sleep quota defaults come from the NSF age bands** — adults (18–64)
  7–9 h, 65+ 7–8 h, teens 8–10 h per night (= per cycle here). Engine:
  `quotas.sleepMin` defaults to the existing age-based `sleepNeedMin()`
  (engine/health.ts), which encodes these bands; the quota is a soft target
  with personal calibration, never an alarm.
  Source: Hirshkowitz et al. 2015, Sleep Health 1(1):40–43
  (doi:10.1016/j.sleh.2014.12.010).

- **Social time is its own category with a soft, honest default** —
  `socialDefaultMin 60`, floor 30, ceiling 240 per cycle. Connection-kind
  blocks are reported beside you-time, never inside it. The default leans on
  weaker evidence than the sleep bands (BLS American Time Use Survey averages
  ~40 min/day socializing & communicating; Holt-Lunstad et al. 2010,
  doi:10.1371/journal.pmed.1000316, grounds the connection–health link), so
  the user's own target dominates: it widens the band when outside it, 0 is a
  respected choice, and notes fire only on user-set targets.

- **The suggested obligations ceiling is the model's own arithmetic, not an
  external citation** — `obligatedCeilingFor()` = waking span − you-time
  target − `maintenanceMin` (180: the engine's standing meal/gentle-start/
  wind-down anchors), clamped to [5 h, 13 h]. For a 16 h waking day with the
  3.5 h you-time default that's 9.5 h: past it, a cycle mathematically cannot
  hold both its obligations and the life around them. A user-set
  `quotas.obligatedMaxMin` overrides it entirely (canonical), and only the
  user's own ceiling ever produces a day note — the suggested one stays a
  quiet chart line.

- **Temporal landmarks motivate fresh starts**
  **[vendored: dai-2014-fresh-start-effect]** — gym visits, diet searches and
  commitment contracts all spike after week/month/year/birthday boundaries;
  past lapses get filed into a closed mental account. Engine:
  `quotas.weekAnchor` (default MO) anchors the weekly quota reset + review;
  re-engagement nudges prefer landmark days.
  Source: Dai, Milkman & Riis 2014, Mgmt Sci 60(10):2563–2582
  (doi:10.1287/mnsc.2014.1901).

- **Hobby vs amenity vs pursuit is the serious/casual/project-based leisure
  trichotomy.** Serious leisure = systematic practice with a "career" of
  skill (→ recurring profile `Goal`, the settings "Hobbies"); casual leisure =
  immediately rewarding, no special training, _no terminal state_ (→ amenity
  sessions: sim rig + Gran Turismo); project-based leisure = short-term,
  moderately complicated, finite (→ `Pursuit`: finish Silksong, read a book).
  Completion semantics belong to pursuits only.
  Source: Stebbins — seriousleisure.net/concepts; 1997 Leisure Studies 16(1)
  (doi:10.1080/026143697375485); 2005 Leisure Studies 24(1)
  (doi:10.1080/0261436042000180832).

- **Games satisfy real needs; risk lives in motivational quality, not
  hours** **[vendored: przybylski-2010-video-game-engagement]** — enjoyment
  and post-play mood track competence/autonomy/relatedness satisfaction;
  obsessive (have-to) engagement — not playtime — predicts harm, and it grows
  from need-thwarted daily life. Engine/persona: open-ended games are
  amenities (no totals, no completion talk, no hour caps); narrative games
  with terminal states are pursuit candidates; play after satisfied days is
  treated as legitimate restoration.
  Source: Przybylski, Rigby & Ryan 2010, Rev Gen Psychol 14(2):154–166
  (doi:10.1037/a0019440).

- **Recovery comes from experiences, not activities: detachment, relaxation,
  mastery, control** **[vendored: sonnentag-fritz-2007-recovery-experiences]**
  — four validated 4-item scales; detachment & control relate to lower
  exhaustion/sleep problems; effortful off-domain leisure (mastery) still
  recovers. Engine: optional `affordances` tags on amenities/pursuits;
  suggestion copy after high-load cycles prefers detachment+relaxation,
  moderate days may lean mastery; _control is non-negotiable_ — Pendi offers
  choices, never locks an evening.
  Source: Sonnentag & Fritz 2007, J Occup Health Psychol 12(3):204–221
  (doi:10.1037/1076-8998.12.3.204).

## Already-vendored corpus (pre-existing)

`ericsson-1993-deliberate-practice` (≤4 h/day deliberate-practice ceiling),
`skill-consolidation-time-of-day-2022` (train at the time of day you must
perform — basis of the exam slot-pinning flow),
`PMC11519892-light-exercise-attention` (acute light exercise → attention boost
kernel), `PMC7785754-mental-recovery` (fatigue/recovery kernels),
`sheldon-lyubomirsky-staying-happier-HAP` + `lyubomirsky-2011-hedonic-adaptation`
(variety/spacing of positive activities), `sdt-2006-motivational-pull-of-video-games`
(gaming as genuine need satisfaction — why play blocks are legitimate rest).

## Pursuit nature (personal / social / obligation)

| Parameter                                                           | Value                                   | Source                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nature axis itself (want-to vs have-to goals are different animals) | `Pursuit.nature`                        | Sheldon & Elliot 1999 (self-concordance: autonomous vs controlled striving — autonomous reasons → sustained effort + well-being on attainment; controlled → effort decays, attainment doesn't satisfy); Milyavskaya, Inzlicht, Hope & Koestner 2015 (want-to motivation → fewer temptations/obstacles, higher attainment; have-to → more perceived obstacles) |
| Personal/social pursuits ride the goal gradient (`d_t ≤ 0.33`)      | unchanged                               | Kivetz 2006 (want-to goals accelerate near the end on their own)                                                                                                                                                                                                                                                                                              |
| Obligation pursuits are deadline-driven, not gradient-driven        | suggest when `targetDate ≤ 90 d` out    | Milyavskaya 2015 (have-to goals don't self-propel — they need scheduled structure); Gollwitzer & Sheeran 2006 (implementation intentions d ≈ .65 — biggest gains for goals that don't run on desire)                                                                                                                                                          |
| Obligation sessions are `work`-kind focus blocks under the ceiling  | never placed as leisure                 | Sonnentag & Fritz 2007 (psychological detachment — obligated work inside leisure time blocks the recovery experience)                                                                                                                                                                                                                                         |
| Quota-matched suggestion ordering                                   | bucket deficit → gradient → target date | Sharif 2021 (you-time band) + QUOTA_TUNING social band — fill what runs under, never top up what's already at target                                                                                                                                                                                                                                          |

## The leisure lens & nature tags

| Parameter                                                                          | Value                                                             | Source                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nature tags are combinable (funeral = social+obligation; work meetup adds leisure) | `NatureTag[]` on pursuits/goals/commitments/blocks                | Sheldon & Elliot 1999 + Milyavskaya 2015 (budget axes) · Vallerand 2003 (character axis: harmonious vs obsessive engagement in the same activity)                                                                                                                   |
| Budget priority from tags                                                          | obligation → work; else social → connection; else personal        | Sonnentag & Fritz 2007 (obligated work inside leisure time blocks detachment — so obligation pins the budget even when social)                                                                                                                                      |
| Leisure lens band                                                                  | floor 60 min, ceiling 300 min per cycle; states none/thin/ok/high | Sharif 2021 (well-being rises to ~2 h discretionary, declines past ~5 h when passive); Vallerand 2003 (obsessive passion: rigid persistence crowds out life domains); Giurge 2020 (time poverty — a none/thin day under load is circumstance, copy never moralizes) |
| Labels never auto-assigned                                                         | user/LLM-asks; mechanical defaults shown in forms                 | Vallerand 2003 (the SAME activity is harmonious for one person and obsessive for another — character is person-specific, not activity-specific; "leetcode is work for most, leisure for some")                                                                      |

## Body & mind movement lenses

| Parameter                           | Value                                                                                                                                                              | Source                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Movement lens band                  | floor 20 / ceiling 60 min per cycle                                                                                                                                | WHO 2020 physical-activity guidelines: 150-300 min/week moderate aerobic (~21-43 min/day; link row in README)                                                                                                                                                       |
| Practice envelope, PER STREAM       | floor 30 / ceiling 240 min per stream per cycle — each practice (piano, drawing, CAT prep) measured separately; never aggregated across streams, never the workday | Ericsson 1993: the ~4 h/day limit is per skill being deliberately trained — 3 h piano + 2 h drawing are two healthy envelopes, not a 5 h breach; applying the limit to summed focus or workday thinking is a category error - ericsson-1993-deliberate-practice.pdf |
| Reality over allotment for movement | device workout minutes beat planned movement blocks                                                                                                                | same principle as measured sleep (docs/GOALS.md)                                                                                                                                                                                                                    |
| Steps→moderate-minutes floor        | ~100 steps/min (`WORKOUT_TUNING.stepsPerModerateMin`); daily movement = max(logged workout minutes, steps/100) per local day                                       | Tudor-Locke et al. 2018, BJSM — 100 steps/min is the canonical moderate-intensity walking cadence; steps record themselves, so activity counts without hand-logging                                                                                                 |

## Projects — scheduling, estimation & health (PROJECTS.md)

Engine code references: `packages/ts/engine/src/projects.ts` (`PROJECT_TUNING` in
`catalog.ts`) and `docs/PROJECTS.md`.

| Parameter                           | Value                                                                                                                                                                                                                                                                  | Source                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PERT expected effort / spread       | `te = (O+4M+P)/6`, `σ = (P−O)/6`; treat computed means as an optimistic floor                                                                                                                                                                                          | Malcolm 1959 (provenance); MacCrimmon & Ryavec 1962 (formulas + one-directional mean bias, errors ≤~30% of range) `maccrimmon-1962-pert-assumptions`                                                                                                                                                                              |
| Single-estimate synthesis           | `O = 0.85·M`, `P = 1.5·M` (upward-skewed); `P = 1.75·M` when timeSense = optimistic — calibrated defaults, labeled                                                                                                                                                     | Hulett 1996 (−15%/+25% banding); MacCrimmon & Ryavec 1962 (skew P−M > M−O); Buehler 1994 (field overruns 1.24–1.84×) `buehler-1994-exploring-planning-fallacy`                                                                                                                                                                    |
| No per-step uplift; pool safety     | user estimate ≈ the aggressive (~P30–50) figure; ALL padding goes to one pooled buffer, never per-step dates                                                                                                                                                           | Buehler 1994 (best guess ≈ P30–40, worst case ≈ median); Ghaffari & Emsley 2015 (Student Syndrome / Parkinson's Law; ~2/3 embed safety) `ghaffari-2015-ccpm-research-review`                                                                                                                                                      |
| CPM float / criticality             | `TF = LS − ES`; critical ⇔ `TF ≤ 0`; near-critical `TF ≤ max(1 day, 0.05 × remaining)` (synthesized from GAO's tailoring examples); negative TF = first-class "recover or renegotiate"                                                                                 | Kelley & Walker 1959 `kelley-1959-critical-path-planning`; GAO-16-89G `gao-2015-schedule-assessment-guide`                                                                                                                                                                                                                        |
| Project buffer                      | `PB = clamp(√(Σ SM²) + 0.15·CC, 0.25·CC, 0.50·CC)`, `SM = P − M`                                                                                                                                                                                                       | Newbold 1998 (RSEM) + Leach 1999 (bias 5–30%, 25% floor) via Geekie & Steyn 2008 `geekie-2008-ccpm-buffer-sizing`; Goldratt cap shown ≥P99 there                                                                                                                                                                                  |
| Fever zones (relative)              | on-track `BC ≤ max(1/3, PC)`; at-risk `BC ≤ max(2/3, PC + 1/3)`; else behind — zone constants are practitioner canon, tunable                                                                                                                                          | Goldratt thirds via Herroelen 2002 `herroelen-2002-do-not-oversimplify`; relative variant Geekie & Steyn 2008; ProChain (practitioner)                                                                                                                                                                                            |
| Health without a deadline           | no targetDate → health stays on-track; report projected finish only (no target, no pressure)                                                                                                                                                                           | Pendi tone doctrine (PRODUCT.md); EVM verdict-gating analogy GAO-20-195G (forecasts unreliable before 20% complete)                                                                                                                                                                                                               |
| Earned progress                     | a done step earns its BUDGETED te, not its logged minutes; `PC = done te / total te`                                                                                                                                                                                   | NASA/SP-2018-599 `nasa-2018-evm-implementation-handbook`; Lipke 2003 `lipke-2003-schedule-is-different` (classic SPI degenerates → time-based readouts)                                                                                                                                                                           |
| Forecast                            | seeded Monte Carlo, N = 5000, triangular inverse-CDF per step, report P50 (likely) + P85 (safe promise); analytic-PERT-only NO-GO                                                                                                                                      | GAO-16-89G (merge bias 0.6² = 36%; deterministic ≈ P07); MacCrimmon & Ryavec 1962; Hulett 1996 (2.5k iters sufficient); NASA SP-2010-3403 `nasa-2010-schedule-management-handbook`                                                                                                                                                |
| Session bounds                      | sessions clamp to 25–90 min; ≥15-min real break after ~100 min of cognitive work; micro-breaks restore vigor/fatigue (d ≈ 0.35, ≤10 min) but NOT cognitive performance (d = −0.09 n.s.) → break copy promises energy, never output                                     | Albulescu 2022 `albulescu-2022-micro-breaks-meta`                                                                                                                                                                                                                                                                                 |
| Step granularity nudges             | soft-flag steps < 15 min ("checklist?") and > 240 min ("split?"); 100% rule + mutual exclusivity are invariants; guidance, never validation                                                                                                                            | NASA/SP-2010-3404 `nasa-2010-wbs-handbook`; PMI 8/80 (practitioner lineage)                                                                                                                                                                                                                                                       |
| Today's-session pick                | WSJF: `score = urgencyScore / remainingDays` (Smith's WSPT, provably optimal single-processor); EDD override when any candidate would go tardy                                                                                                                         | Smith 1956; Reinertsen 2009 (naming, practitioner); reuses `urgency.ts`                                                                                                                                                                                                                                                           |
| WIP                                 | 1 step in progress per session; soft cap 3 projects in flight with Little's-law copy ("a 4th slows every project ~33%"); 25-min gap when two projects share a day                                                                                                      | Rubinstein 2001 `rubinstein-2001-task-switching` (0.65–1.0 s/switch, grows with complexity); Little 1961 `little-1961-proof-queuing-formula`; Mark 2005 `mark-2005-fragmented-work` (25:26 resumption lag)                                                                                                                        |
| Group division                      | parallel SGS over member calendars; activity rule min-LFT tie MTS; min-completion-time assignment among skill-qualified; lowest-breadth first; proficiency speed `{1:0.8, 2:0.9, 3:1.0, 4:1.12, 5:1.25}` (calibrated, varDur tradition); manual assignment always wins | Kolisch & Hartmann 1999 `kolisch-hartmann-1999-rcpsp-heuristics-classification` (LFT within 1.4–2.9% of best); Vermeire & Vanhoucke 2025 `vermeire-2025-mspsp-priority-rule-heuristic`; Snauwaert & Vanhoucke 2023 `snauwaert-2023-msrcpsp-classification` (skill-coverage gate); Hartmann & Briskorn 2010 (calendars = capacity) |
| Reference-class correction (future) | once ≥5 comparable actuals: `corrected = classMean + ρ·(estimate − classMean)`, ρ = personal r clamped [0,1], default 0.6; store overruns as ratios; estimate form surfaces "last time this took you X" (only proven debiaser: on-time 60.0% vs 29.3%)                 | Kahneman & Tversky 1979 `kahneman-1979-intuitive-prediction`; Buehler 1994 Study 4; Flyvbjerg 2006 `flyvbjerg-2006-nobel-prize-project-management` (percentile knob: P50 portfolio / P80+ commitments)                                                                                                                            |

## Attention style (ATTENTION_STYLE.md)

Engine code references: `packages/ts/engine/src/{day-structure,schedule,resolve-day,pursuits,energy-model,fulfillment}.ts`
(`FOCUS_TUNING` in `catalog.ts`) and `docs/ATTENTION_STYLE.md`. Absent
`focusStyle` reproduces today's output exactly (guarded by test).

| Parameter                                          | Value                                                                                                                                                                                                                                                                                                                                                | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intra-block phases (warm-up / wrap-up)             | warm-up = clamp(round(0.15·d), 5, 15) on scaffolded blocks (activation hard, cost ≥ 0.7); wrap-up = clamp(round(0.08·d), 3, 8) + ready-to-resume note on hyperfocus-prone blocks (sticky); floor d ≥ 30; never on meals/rest/wind-down/gentle-start; dread ⇒ warm-up only, love ⇒ wrap-up only — shares are calibrated defaults, existence evidenced | goal reconstruction at start: Altmann & Trafton 2002 `altmann-trafton-2002-memory-for-goals`; resumption lag 25 min 26 s: Mark 2005 `mark-2005-fragmented-work`; attention residue: Leroy 2009 `leroy-2009-attention-residue`; ~1-min ready-to-resume note: Leroy & Glomb 2018 `leroy-glomb-2018-ready-to-resume`; response-demanding stop: Ashinoff 2021                                                                                               |
| Cadence coverage (split sittings + burst fallback) | declared `cadencePerWeek` is canonical: placement covers it across ≤4 day-group sittings (5-min scan grid); dial-gated burst = max(minBlockShortMin, ½·duration) when a day can't hold the full length — sitting count/floor are calibrated defaults                                                                                                 | distributed > massed practice: Cepeda 2006 meta (317 experiments) `cepeda-2006-distributed-practice-meta`; repetition frequency drives automaticity, single misses tolerable but skipped days = lost repetitions: Lally 2010 `lally-2010-habit-formation-real-world` (citation note; open follow-up `lally-2022-tracking-habit-formation`)                                                                                                              |
| Task-specific engagement (appeal + floor)          | `appeal` (dread/love, per entity) wins outright; floor = 0.4 base +0.35 interest/release +0.3 leisure-character −0.3 have-to +0.1 novelty ±0.15 category prior; prone ⇔ ≥0.65; activation cost = (0.85 − 0.7e)(1 − 0.6·urgency) — calibrated defaults, direction evidenced                                                                           | interest-triggered HF, never difficulty: Ashinoff 2021 `ashinoff-2021-hyperfocus-forgotten-frontier`; person-specific reward: Volkow 2011 `volkow-2011-motivation-deficit-adhd`; want-to/have-to: Milyavskaya 2015 (vendored); urgency-as-activator: delay aversion, Sonuga-Barke `sonuga-barke-adhd-delay-aversion`; ICNU vocabulary (practitioner, labeled)                                                                                           |
| If-then scaffold                                   | template "When ⟨concrete cue⟩, I will ⟨one tiny action⟩"; cue prefilled from schedule ("When ⟨prev block⟩ ends"); one plan per block; reminder speaks the full sentence AT the cue; difficulty-gated                                                                                                                                                 | Gawrilow 2011 (d ≈ 1.09 vs bare goal in ADHD; bare goals ≈ nothing) `gawrilow-2011-adhd-delay-of-gratification`; Gawrilow 2008 (d ≈ 0.48 inhibition) `gawrilow-2008-adhd-response-inhibition`; Gollwitzer & Sheeran 2006 (general d = .65, vendored); Guderjahn 2013 (progressive introduction)                                                                                                                                                         |
| Anchoring bonus                                    | `anchorAfterBonus = 0.25` additive placement bonus for hard-activation work starting right after a reinforcing block; direction strictly AFTER; contiguity ≤ 1 slot                                                                                                                                                                                  | Volkow 2011 (interest-pairing endorsed; r = 0.39–0.41) `volkow-2011-motivation-deficit-adhd`; Mace 1988 (antecedent + contiguity); Milkman 2014 `milkman-2014-temptation-bundling` (51%/29% arms → 2:1 same-block:adjacency); Kirgios 2020 `kirgios-2020-teaching-temptation-bundling` (sustained +10–14%)                                                                                                                                              |
| Interest in urgency                                | NO score term shipped; interest may only flavor reach copy (never demotes deadlines — ADHD already under-weights distant deadlines, delay discounting d = 0.43)                                                                                                                                                                                      | Jackson & MacKillop 2016                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Sticky buffers                                     | `stickyBufferMin = 15` after high-interest blocks; `stickyBufferPreSleepMin = 25`; open-ended high-interest sessions cap ~90 min; wind-down honestly chases high-interest leisure; protected anchors: sleep > meals > movement                                                                                                                       | Groen 2020 `groen-2020-adhd-hyperfocus-relation` (83% prevalence → default-on machinery; min episode 8–18 min → buffer > one re-engagement cycle; right tail ~78 min, SD ≈ 136); Hupfeld 2024 `hupfeld-2024-ahq-d-validation` (cost priority verbatim); Ashinoff & Abu-Akel 2021 `ashinoff-2021-hyperfocus-forgotten-frontier` (passive cues unperceived); disengagement tactics themselves = engineering translation + practitioner consensus, labeled |
| Recharge reweight                                  | `masteryRestorativeWeight = 0.45` of mastery/control-affordance minutes count toward the leisure/you-time restoration lens; movement ≈ 1.0, green time ≈ 0.8 stay above it; dial-gated (helps the under-aroused, harms the optimally aroused); targets unchanged; labeled heuristic                                                                  | Sonnentag & Fritz 2007 (mastery/control recovery experiences, vendored); Söderlund 2008/2016 `soderlund-2008-moderate-brain-arousal`, `soderlund-2016-white-noise-adhd` (η² ≈ .15, ADHD-specific); Zentall 1983 (theory); Cerrillo-Urbina 2015 (attention SMD ≈ 0.84 aerobic); Faber Taylor & Kuo 2009 `fabertaylor-2009-walk-in-park` (d ≈ 0.52–0.77); Den Heijer 2017 `denheijer-2017-sweat-it-out` (30-min bout)                                     |
| Load shape                                         | shorter-varied: `MINUTES_PER_EVENT 140→105`, `max 9→11`, `minBlockMin 30→20`, same-category adjacency penalized 0.2; fewer-longer: `140→200`, `max 9→7`, `minBlockMin 45`, consolidation +0.2; `maxFocus` stays 3 (Ericsson ceiling); minute floors = calibrated defaults (trials prescribe idiographic spans)                                       | Kofler 2013 `kofler-2013-rt-variability-adhd-meta` (tau g = 0.99: lapses, not jitter; adult g = 0.46 vs child 0.76 → counter-profile); Söderlund 2016 (variety = stimulation, ADHD-gated); Safren 2005/2010 (chunking/timers/structure, d = 1.2 / 0.53–0.60); Ericsson 1993 (vendored)                                                                                                                                                                  |
| Time sense                                         | optimistic: transition `GAP 10 → 20 min`; project spread `P = 1.75·M`; externalize time (never ask mid-task estimates); widen buffers more than means (precision g = 0.66 > accuracy g = 0.40)                                                                                                                                                       | Zheng 2022; Ptacek 2019 `ptacek-2019-time-perception-adhd` (~2× single-task anecdote; "unfair assumption"); Barkley 1997 (error grows with duration); Buehler 1994 (neurotypical 1.24–1.84× baseline); minute constants = engineering extrapolation, labeled                                                                                                                                                                                            |
| Focus-window kernel                                | ramp `R = clamp(0.25·d, 20, 45)` min; hold `A = +0.10`; tail `τ = clamp(0.30·d, 45, 90)/2`; long-window guard `d > 240 → A × max(0.6, 1 − (d−240)/600)`; post-window dip OFF by default (within-dose "crash" is not a clean PK phenomenon)                                                                                                           | shape: Volkow 2005 `volkow-2005-imaging-methylphenidate-dopamine` (oral rise ~60 min), Kimko 1999 (IR 1–4 h), Lin 2022 `lin-2022-recover-caffeine` (Tmax 1.75 h, t½ 4.33 h; dip = withdrawal), IOM 2001; amplitude: design analogy to workout/nap kernels, labeled                                                                                                                                                                                      |
| Body doubling                                      | deferred; when built: coarse presence, camera-free, initiation as the only metric, no partner-visible stats; copy ceiling "many people find it helps them get started"                                                                                                                                                                               | Eagle 2023/2024 `eagle-2023-body-doubling-continuum`, `eagle-2024-body-doubling-investigation` (84.5% subjective; initiation #2 use case); Ara 2025 `ara-2025-body-doubling-vr` (n = 12; ambient ≡ human); Schuenke 2025 (EEG null, no harm)                                                                                                                                                                                                            |
| No-go list                                         | ICNU as a formula (practitioner vocabulary only); RSD as an engine signal (no validated measure — tone guardrail only); goal-only reminders for hard-activation users (≈ zero benefit)                                                                                                                                                               | Dodson (practitioner, labeled); Psychology Today 2026 evidence review; Gawrilow 2011                                                                                                                                                                                                                                                                                                                                                                    |
