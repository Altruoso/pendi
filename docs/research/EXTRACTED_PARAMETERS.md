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

## Already-vendored corpus (pre-existing)

`ericsson-1993-deliberate-practice` (≤4 h/day deliberate-practice ceiling),
`skill-consolidation-time-of-day-2022` (train at the time of day you must
perform — basis of the exam slot-pinning flow),
`PMC11519892-light-exercise-attention` (acute light exercise → attention boost
kernel), `PMC7785754-mental-recovery` (fatigue/recovery kernels),
`sheldon-lyubomirsky-staying-happier-HAP` + `lyubomirsky-2011-hedonic-adaptation`
(variety/spacing of positive activities), `sdt-2006-motivational-pull-of-video-games`
(gaming as genuine need satisfaction — why play blocks are legitimate rest).
