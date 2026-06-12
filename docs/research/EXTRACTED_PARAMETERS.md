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
  Sources: Tassi & Muzet 2000, *Sleep inertia*, Sleep Med Rev 4(4)
  (doi:10.1053/smrv.2000.0098); Hilditch & McHill 2019, *Sleep inertia:
  current insights*, Nat Sci Sleep 11:155–165 (doi:10.2147/NSS.S188911, open
  access at Dove/PMC6710480).

- **Evening exercise is fine — vigorous exercise ending <1 h before bed is
  not.** Meta-analytic evidence: evening exercise overall does *not* harm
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
  moves it *after* late obligations rather than deleting it (lights-out slides
  later — the routine survives).
  Source: Irish et al. 2015, *The role of sleep hygiene in promoting public
  health*, Sleep Med Rev 22:23–36 (doi:10.1016/j.smrv.2014.10.001, PMC4400203).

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
  Sources: St-Onge et al. 2017, *Meal Timing and Frequency*, Circulation
  135:e96–e121 (doi:10.1161/CIR.0000000000000476) **[vendored]**; Gu et al.
  2020, *Metabolic Effects of Late Dinner in Healthy Volunteers*, J Clin
  Endocrinol Metab 105(8):2789–2802 (doi:10.1210/clinem/dgaa354).

## Time-of-day cognition

- **Post-lunch dip: keep high-demand work out of ~13:00–15:00.** Alertness
  and sustained attention dip in the early afternoon (visible in the circadian
  harmonic + post-prandial load) independent of whether lunch was eaten,
  though lunch deepens it. Engine: the baseline curve's 12-h harmonic troughs
  at ~14:00, *plus* an explicit `−0.35` placement penalty for high-energy-bias
  goals whose midpoint falls in `[lunch+30, lunch+150]`.
  Sources: Monk 2005, *The post-lunch dip in performance*, Clin Sports Med
  24(2):e15–23 (doi:10.1016/j.csm.2004.12.002); Valdez 2019, *Circadian
  rhythms in attention*, Yale J Biol Med 92(1):81–92 (PMC6430172).

- **Insight (creative) work peaks at NON-optimal hours — the synchrony
  effect.** Insight-problem solving is reliably *better* at one's circadian
  off-peak (evening for morning types); analytic problem solving shows no
  consistent time-of-day effect. Engine: `create.defaultWindow = "evening"`
  with `energyBias: "flex"` — creative goals get loose evening time, never the
  pre-work scramble (which the old earliest-wins tiebreak produced).
  Source: Wieth & Zacks 2011, *Time of day effects on problem solving: When
  the non-optimal is optimal*, Thinking & Reasoning 17(4):387–401
  (doi:10.1080/13546783.2011.625663).

- **Walking boosts divergent creativity ~60–80% while walking and shortly
  after** **[vendored: oppezzo-schwartz-2014-walking-creativity]** — indoor
  treadmill or outdoor both work; the effect carries into a sitting session
  right after a walk. Engine/copy: movement blocks before creative blocks are
  favored by the adjacency bonus; substitution copy suggests a walk when
  weather allows.
  Source: Oppezzo & Schwartz 2014, *Give your ideas some legs*, JEP:LMC
  40(4):1142–1152 (doi:10.1037/a0036577).

## Restoration & weather substitution

- **Nature exposure restores directed attention** (Attention Restoration
  Theory): even brief green time recovers attentional capacity that effortful
  focus depletes. Engine: outdoor-tagged blocks are preferred when weather is
  fine; when it isn't, `substitutions.ts` reroutes *movement* through
  indoor-capable amenities (VR cardio, treadmill…) rather than dropping it —
  the restoration/exercise dose survives the weather.
  Source: Kaplan 1995, *The restorative benefits of nature*, J Environ Psychol
  15(3):169–182 (doi:10.1016/0272-4944(95)90001-2).

## Pursuits & you-time quotas

Engine code references: `packages/ts/engine/src/{pursuits,catalog,schedule}.ts`
(`PURSUIT_TUNING`, `QUOTA_TUNING`) and `docs/GOALS.md`.

- **Goal gradient: effort accelerates with *proportional* closeness to the
  finish line** **[vendored: kivetz-2006-goal-gradient]** — café reward cards
  show ~20% shorter inter-purchase intervals near completion (~16% total
  compression); the canonical distance term is `d_t = (total − current) /
  total`, and effort *resets to baseline* after each completed goal. Engine:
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
  *recording* the monitored info beats not (0.43 vs 0.29; objective outcomes
  0.57 vs 0.23); *reporting* progress to a recipient roughly triples the
  private effect (0.47–0.55 vs 0.19). Framing (%-done vs amount-left) is a
  null moderator. Engine/UI: progress logging is an explicit one-tap act
  (auto-detected progress must be user-confirmed before it's logged);
  `quotas.weekAnchor` drives a weekly review chat moment where the user
  *tells* Pendi how pursuits went.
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
  initiation d = .61, *shielding ongoing pursuit from derailment* d = .77;
  effects require a strong underlying intention. Engine: pursuits/todos are
  offered concrete schedule slots; a booked finish-push slot is legitimately
  *shielded* (conflicting discretionary blocks pause for the range); pushes
  are only ever user-initiated (the intention-strength gate).
  Source: Gollwitzer & Sheeran 2006, Adv Exp Soc Psychol 38:69–119
  (doi:10.1016/S0065-2601(06)38002-1).

- **Discretionary time has a sweet spot — roughly 2–5 h per day, ~3.5 h
  midpoint** **[vendored: sharif-2021-discretionary-time]** — N=35,375 across
  NSCW + ATUS: negative quadratic between free time and well-being; *too
  little* hurts via stress, *too much* hurts only when spent unproductively
  (productive/social/active use erases the penalty). Engine:
  `QUOTA_TUNING.youTimeFloorMin = 120`, `youTimeCeilMin = 300`,
  `youTimeDefaultMin = 210` per wake→sleep cycle; under-floor days get
  pressure-relief notes (never guilt); over-ceiling days are *never* warned —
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
  immediately rewarding, no special training, *no terminal state* (→ amenity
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
  moderate days may lean mastery; *control is non-negotiable* — Pendi offers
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

| Parameter | Value | Source |
|---|---|---|
| Nature axis itself (want-to vs have-to goals are different animals) | `Pursuit.nature` | Sheldon & Elliot 1999 (self-concordance: autonomous vs controlled striving — autonomous reasons → sustained effort + well-being on attainment; controlled → effort decays, attainment doesn't satisfy); Milyavskaya, Inzlicht, Hope & Koestner 2015 (want-to motivation → fewer temptations/obstacles, higher attainment; have-to → more perceived obstacles) |
| Personal/social pursuits ride the goal gradient (`d_t ≤ 0.33`) | unchanged | Kivetz 2006 (want-to goals accelerate near the end on their own) |
| Obligation pursuits are deadline-driven, not gradient-driven | suggest when `targetDate ≤ 90 d` out | Milyavskaya 2015 (have-to goals don't self-propel — they need scheduled structure); Gollwitzer & Sheeran 2006 (implementation intentions d ≈ .65 — biggest gains for goals that don't run on desire) |
| Obligation sessions are `work`-kind focus blocks under the ceiling | never placed as leisure | Sonnentag & Fritz 2007 (psychological detachment — obligated work inside leisure time blocks the recovery experience) |
| Quota-matched suggestion ordering | bucket deficit → gradient → target date | Sharif 2021 (you-time band) + QUOTA_TUNING social band — fill what runs under, never top up what's already at target |

## The leisure lens & nature tags

| Parameter | Value | Source |
|---|---|---|
| Nature tags are combinable (funeral = social+obligation; work meetup adds leisure) | `NatureTag[]` on pursuits/goals/commitments/blocks | Sheldon & Elliot 1999 + Milyavskaya 2015 (budget axes) · Vallerand 2003 (character axis: harmonious vs obsessive engagement in the same activity) |
| Budget priority from tags | obligation → work; else social → connection; else personal | Sonnentag & Fritz 2007 (obligated work inside leisure time blocks detachment — so obligation pins the budget even when social) |
| Leisure lens band | floor 60 min, ceiling 300 min per cycle; states none/thin/ok/high | Sharif 2021 (well-being rises to ~2 h discretionary, declines past ~5 h when passive); Vallerand 2003 (obsessive passion: rigid persistence crowds out life domains); Giurge 2020 (time poverty — a none/thin day under load is circumstance, copy never moralizes) |
| Labels never auto-assigned | user/LLM-asks; mechanical defaults shown in forms | Vallerand 2003 (the SAME activity is harmonious for one person and obsessive for another — character is person-specific, not activity-specific; "leetcode is work for most, leisure for some") |

## Body & mind movement lenses

| Parameter | Value | Source |
|---|---|---|
| Movement lens band | floor 20 / ceiling 60 min per cycle | WHO 2020 physical-activity guidelines: 150-300 min/week moderate aerobic (~21-43 min/day; link row in README) |
| Practice envelope, PER STREAM | floor 30 / ceiling 240 min per stream per cycle — each practice (piano, drawing, CAT prep) measured separately; never aggregated across streams, never the workday | Ericsson 1993: the ~4 h/day limit is per skill being deliberately trained — 3 h piano + 2 h drawing are two healthy envelopes, not a 5 h breach; applying the limit to summed focus or workday thinking is a category error - ericsson-1993-deliberate-practice.pdf |
| Reality over allotment for movement | device workout minutes beat planned movement blocks | same principle as measured sleep (docs/GOALS.md) |
| Steps→moderate-minutes floor | ~100 steps/min (`WORKOUT_TUNING.stepsPerModerateMin`); daily movement = max(logged workout minutes, steps/100) per local day | Tudor-Locke et al. 2018, BJSM — 100 steps/min is the canonical moderate-intensity walking cadence; steps record themselves, so activity counts without hand-logging |

