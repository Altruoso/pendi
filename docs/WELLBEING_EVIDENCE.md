# Pendi — Structure, Projects & Wellbeing (the evidence)

The science of record for **why Pendi structures a person's pursuits at all**, what
that structure is allowed to look like, and — importantly — where the evidence
says structure _harms_. Companion to [`GOALS.md`](GOALS.md) (pursuits, quotas,
the leisure trichotomy) and [`PROJECTS.md`](PROJECTS.md) (the scheduling math).

Where those two documents answer _how the engine computes_, this one answers
_what we are permitted to compute about, and how it may be shown_. Several of
its findings **veto** designs that would otherwise look obviously good.

> **Read §4 before designing any surface that counts, schedules, or reminds.**
> It is a list of things not to build, each with the study that forbids it.

---

## 0.0 How to read this document (the capability/default rule)

**Every study cited here measured what people _did_, not what a tool
_permitted_.** That distinction is load-bearing and easy to lose.

> **The evidence constrains defaults and automatic behaviour. It does not
> constrain capability.**

Pendi is an enabler. A person may run two personal projects and a work project
across a fortnight; deciding that is theirs, not ours. Every §4 veto below
should be read as a constraint on **what Pendi does on its own initiative** —
what it pre-selects, auto-generates, badges, scores, or nags about — and never
as a reason to withhold a capability the user deliberately reaches for.

Worked example: Dalton & Spiller (§4.3) _assigned_ participants six goals and
had them plan. That is an experimenter imposing a portfolio, and by the
self-concordance evidence in §3 a self-chosen portfolio behaves differently.
The finding forbids **auto-generating a whole-portfolio plan**. It does not
forbid a user planning six projects one deliberate act at a time.

**The one asymmetry to keep.** "The user chose it" is a complete defence for a
_capability_ and an incomplete one for a _default_: Etkin's participants opted
into the harmful condition 70–93% of the time **and forecast the opposite
effect** (§4.1). So build every capability; spend the judgment on which one is
pre-selected, and on anything the system does without being asked.

### The corollary: structure exists to get unrewarding things done

The strongest case _for_ this whole feature is not enjoyable work — it is the
uninteresting X that must happen to reach a valued Y. The evidence is
unusually supportive there, and every §4 veto is inapplicable, because such
work is work-register by construction:

- **Behavioural activation** — scheduling activity you don't feel like doing —
  is a **first-line depression treatment** (NICE NG222; Ekers et al. 2014,
  26 RCTs; Richards et al. 2016 COBRA non-inferiority vs CBT).
- Implementation intentions are **largest exactly there**: **d = 0.61** on
  failures to get started, **d = 0.77** on preventing derailment (Gollwitzer &
  Sheeran 2006).
- Measurement carried **no** enjoyment penalty on work-framed activity
  (Etkin 2016, p = .208), and precise scheduling carried none on work-register
  tasks (Tonietto & Malkoc 2016, Study 5, t < 1).

The mechanism that makes unrewarding X tolerable is **identified regulation**
(SDT's autonomous form of extrinsic motivation): the person endorses what X
serves. It requires the **link from X to its Y to stay visible** — which is
Höchli's superordinate/subordinate rule (§1) and Little's meaning/manageability
pairing (§1) arriving at the same place. **A sub-task severed from its purpose
is the thing that gets delayed forever; a sub-task visibly serving a purpose is
the thing that gets done.**

One caveat on linking: the link should be **offered and one-tap, never silent**.
Structure attached without consent to something a person holds as leisure is
the "intrusion" cell in boundary theory and controlled internalisation in the
passion literature (§3). Same action, one tap of consent, opposite mechanism.

---

## 0. The one-sentence result

**Structure and measurement are beneficial on what a person construes as work
or goal-directed, and actively harmful on what they do for its own sake — and
only the person knows which is which.**

Two independent experimental literatures found this same boundary without
reference to each other (Etkin 2016 on measurement; Tonietto & Malkoc 2016 on
scheduling). It is the single most load-bearing finding for Pendi, because it
means **the register (work vs leisure) is not a cosmetic label — it selects
which structural vocabulary is safe to apply.** Pendi already stores that
register, user-declared, as `NatureTag`.

The corresponding failure mode is not "building project structure." It is
**applying one structural vocabulary uniformly across a day that contains
both.**

---

## 1. Does structuring projects actually help? Yes — and the mechanism is specific

**Brian Little's Personal Projects Analysis (PPA)** is the canonical framework
(Little 1983, _Environment and Behavior_ 15(3)). A person's wellbeing is
substantially predicted by properties of the projects they are pursuing, rated
across five conceptual factors: **meaning, structure, community, efficacy,
stress**.

Which factors actually carry wellbeing:

| Finding                                                                                                                                               | Source                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Efficacy** (control + expected outcome + low difficulty) → happiness **r = .34–.37, β = .40**                                                       | McGregor & Little 1998, _JPSP_ 74(2), N = 146 / 179                                |
| **Stress** and **efficacy** were the strongest predictors; with two personality dims, **42% of wellbeing variance**                                   | Christiansen, Backman, Little & Nguyen 1999, _AJOT_ 53(1), N = 120                 |
| Project **stress** → depressive symptoms **β = .32**; **progress** → depressive symptoms **β = −.17**; **completion** → life satisfaction **β = .16** | Helgeson et al. 2019, _J Pediatric Psychology_ 44(2) — **longitudinal**, two waves |
| Goal progress ↔ subjective wellbeing **ρ = .43**; **progress beats attainment** as the operationalisation                                             | Klug & Maier 2015, _J Happiness Studies_ 16(1), 108 samples / 85 studies           |
| Goal **conflict** ↔ distress **r = .30**, and **stronger in adults (.30) than students (.18)**                                                        | Gray, Ozer & Rosenthal 2017, _JRP_ 66, k = 54, N = 12,470                          |

**Meaning is not the wellbeing lever — but do not drop it.** Meaning predicts
_eudaimonic_ outcomes (purpose in life, r ≈ .22–.39) and is near-null for
happiness. The two outcome factors are orthogonal. "Meaning doesn't matter" is
a misreading of the literature, not a finding.

### Little's own name for the failure mode

> "Single-mindedly pursuing 'magnificent obsessions' that contribute to
> integrity may indeed infuse life with meaning but may also lead to
> considerable frustration. … Conversely, pursuing efficacy through relatively
> 'trivial pursuits' may contribute to a sense of accomplishment and
> manageability but may not feel particularly meaningful."
> — the **meaning and manageability tradeoff**, McGregor & Little 1998, pp. 495–496

**Meaningful-but-unstructured is the canonical failure mode in the literature.**
That is the entire product thesis, stated by the field's founder in 1987.

### Decomposition specifically

**Bandura & Schunk 1981, _JPSP_ 41(3)** — randomised experiment, n = 40. From
the _identical_ total work: proximal sub-goals produced mastery, self-efficacy,
persistence **and intrinsic interest**, while **distal goals were statistically
indistinguishable from no goals at all.** Also produced _accurate_
self-efficacy (80% calibration vs ~50–60%).

Caveats, stated plainly: n = 40, children with arithmetic deficits, 1981, no
effect sizes reported, never replicated at scale. Theoretically load-bearing,
empirically thin.

The modern field test is much more sober: **Rai, Sharif, Chang, Milkman &
Duckworth 2022, _JAP_** — preregistered RCT, **N = 9,108**, objective platform
minutes. Sub-goals raised volunteering **8.4–9.2%**, i.e. **d = 0.03–0.05**.
Commercially meaningful, psychologically trivial. And the _less granular, more
flexible_ cadence ("8 hours every two weeks") outperformed the granular
inflexible one ("4 hours every week").

**Höchli, Brügger & Messner 2018/2020** — sub-goals are a double-edged sword:
success read as _progress_ licenses stopping; read as _commitment_ it compounds.
**Always show the superordinate goal alongside the sub-goal.**

---

## 2. Why a lifelong practice must be able to hold dated deliverables

This is the `eternal` pursuit question — "perfect the piano" vs "Moonlight
Sonata 3rd movement by Friday."

- **Deliberate practice's definitional criteria support it**: a well-defined
  task, appropriate difficulty, **immediate feedback**, repetition and error
  correction (Ericsson, Krampe & Tesch-Römer 1993). Ericsson 2019 is explicit
  that "simply accumulating hours misses the critical factor."
- **Deliberate practice's magnitude claims do not survive**: r = .35 overall
  (12% of variance), and **only 5% when practice is measured by contemporaneous
  logs** — which is what an app does (Macnamara, Hambrick & Oswald 2014, 88
  studies, N = 11,135). The preregistered replication found the _best_
  violinists had logged **fewer** hours than the merely good (Macnamara & Maitra
  2019). Hours-to-chess-master ranges 3,016–23,608.
- **Competence need satisfaction ↔ general wellbeing r = .49**, and it attaches
  to **task identity** — "a whole and identifiable piece of work" (Van den
  Broeck et al. 2016, _J Management_, 99 studies). A sonata movement is one.
  "Perfect the piano" is not.
- **Flow requires clear proximal goals and immediate feedback as
  _preconditions_** — challenge/skill balance is unmaintainable without them
  (Nakamura & Csikszentmihalyi; Fong, Zaleski & Leach 2015, k = 28).

**Conclusion:** an accumulate-only lifetime ledger is the degenerate case. It
generates no progress events, and progress events are what carry wellbeing
(Klug & Maier ρ = .43). A practice must be able to _contain_ terminal,
decomposed, dated sub-goals — while the lifetime ledger keeps its promise never
to speak of "remaining" or "almost done."

### One nuance on how the deliverable is worded

**Seijts & Latham (2001, 2005); Latham, Seijts & Crim 2008** — on novel/complex
tasks in the skill-acquisition phase, a specific difficult **outcome** goal can
be _worse than "do your best"_, because it diverts attention from strategy
discovery. A specific difficult **learning** goal beats both.

So "get the left-hand arpeggio clean" is a safer default than "play at tempo."
**The deliverable field must accept both and never force a metric.**

---

## 3. The register is the person's, never the activity's

Pendi must not infer "leisure" from the activity. Four literatures converge:

**Scheduling.** Tonietto & Malkoc 2016, _JMR_ 53(6), 13 studies. Study 5
(N = 228) crossed task type × scheduling: scheduling made a **leisure** task
feel like work (3.75 vs 2.67, p < .01) and cut anticipated enjoyment; on a
**work** task it did **nothing** (t < 1), with the mediation CI straddling zero
[−.213, .021]. **The activity label carries no information; the person's
register carries all of it.**

**Boundary theory.** What predicts strain is the _gap between preferred and
enacted_ boundary, not either style. Incongruence in **either** direction raises
conflict (U-shaped, b = .09), and the worst cell is **intrusion** — enacting
integration when the person prefers segmentation (Mellner et al. 2021,
N = 1,229 managers; Kreiner 2006; Kreiner, Hollensbe & Sheep 2009).

**Passion.** Autonomy support in the surrounding environment predicts
**harmonious** passion; low autonomy support predicts **obsessive** (Mageau et
al. 2009). Obsessive passion buys more hours (r = .22) and equal deliberate
practice, with **no better objective performance** (.09 vs .10), while carrying
activity/life conflict (.32), rumination (.40) and dependence (.67) — Curran et
al. 2015, 1,308 effect sizes. Harmonious passion: life satisfaction .39, flow
.51, burnout **−.53**.

**Self-concordance.** The attainment × concordance interaction (β = .11) means
**a tool can make someone hit a target it invented and deliver near-zero
wellbeing** (Sheldon & Elliot 1999, _JPSP_ 76(3), three longitudinal studies).

**Stebbins restructured his own taxonomy for this case.** The top category was
renamed **"serious pursuits,"** now containing serious leisure **and devotee
work** — work "endowed with such intense appeal that the line between work and
leisure is virtually erased." (Evidence caveat: ethnographically rich,
quantitatively thin.)

**And structure itself is not the hazard.** Effortful, _autonomously chosen_
leisure raises meaning (d = 0.82) with **no enjoyment penalty within-person**
(Campbell et al. 2025, _Communications Psychology_, incl. 8-day ESM, N = 260).

> **Design law.** The register is per-activity, user-declared, and mutable.
> Pendi may offer structure; it must never own it. A user must be able to hold
> "watch three episodes (work, due Friday)" and "watch anything (leisure,
> sometime tonight)" as different things.

---

## 4. Vetoes — designs the evidence forbids

Each row is a thing not to build, with the study that forbids it.

### 4.1 No counters or progress bars on intrinsically enjoyable activities

**Etkin 2016, _JCR_ 42(6), six experiments.** No rewards, no goals — _just a
visible counter_ on an enjoyable activity (colouring, walking, reading).
Enjoyment fell, and **subjective wellbeing** fell (4.59 vs 5.18, p = .026) as a
factor-analytically distinct construct (r = .28 with enjoyment).

Three consequences:

1. **Tracking is a ratchet.** Remove the counter and engagement falls _below
   never-tracked baseline_ — 27.3% vs 48.5% chose to continue (Exp 6).
   **Never ship a tracker you might later deprecate.** Tracker removal is a
   wellbeing event, not a product cleanup.
2. **Consent does not protect.** Harm appeared among people who opted in
   (Exp 2) and when looking was optional (Exps 3, 6).
3. **Users choose the harm and forecast the opposite** — 88% wanted step counts
   and predicted tracking would make walking _more_ enjoyable, t(103) = 6.06,
   p < .001. **An opt-in toggle and a satisfaction survey will both fail to
   detect this.**

Boundary condition: pre-framing the activity as _work_ removed the penalty
(p = .208) — but work-framing also lowered _baseline_ enjoyment (5.18 vs 5.97,
p = .003). Framing buys immunity by spending enjoyment up front.

_Status: strong single-lab. Six studies with mediation + moderation, but
pre-preregistration era, several marginal p-values, no large direct replication
found. Treat the enjoyment effect as well-supported and the magnitudes as
imprecise._

### 4.2 Leisure gets a window, never a start time

**Tonietto & Malkoc 2016.** Study 4: **a start time alone is sufficient** to
cause the harm — "we only set the start, not the end" is not a mitigation.
Study 2: the mechanism is _temporal structure_, not advance planning.
Study 6a: real consumption of a real video, enjoyment 5.43 vs 5.83 (p < .05).

**"Rough scheduling" — a day or a window with no set time — eliminates the
penalty entirely** (Study 3: rough and impromptu did not differ, t < 1).

**The measured price:** in a field experiment (free coffee during finals),
specific times raised follow-through **49.3% vs 25.9%** (χ² = 8.61, p < .01)
but cut enjoyment **6.48 vs 7.57** (p < .01). **Precision buys adherence and
spends enjoyment.** Make granularity a per-block property driven by register.

> Directly constrains commit `5b89927f` ("meals become breaks, so a coffee has
> somewhere to belong"): Study 6b's manipulation _was_ a timed coffee break.
> **Give a break a home, not a timestamp.** Where the engine must reason about
> a leisure block as a point, it should still _display_ it as a window.

### 4.3 Concrete planning is a single-goal instrument

**Dalton & Spiller 2012, _JCR_ 39(3).** Implementation intentions — when/where/
how planning, which is exactly what a day-planner emits — **help with one goal
and do nothing or harm across a set.**

- Study 1 (5-day field diary, N = 68): planning _raised_ commitment with one
  goal and **lowered** it with six. People who **planned** six goals were less
  committed to them than people who merely **intended** six (M = 4.70 vs
  5.80–6.69, all p < .01). Success effect fully mediated by commitment.
- Study 2 (N = 216, objective RT task, three simple non-competing goals):
  planning helped at one goal, **nothing at three**. **The threshold is three.**

> **Pendi must never auto-generate a concrete when/where/how plan across a
> user's whole portfolio.** Per §0.0 this constrains our initiative, not the
> user's reach: someone may plan six projects deliberately, one act at a time,
> and that is their call. What the evidence forbids is a one-tap "plan
> everything" that emits precise plans for a set — the paradigm that produced
> lower commitment than doing nothing. Default the _system's_ concrete planning
> to one focal thing.

### 4.4 No cross-project _score_ (a cross-project _truth_ is required)

Goal conflict ↔ distress **r = .30**, robust, no detectable publication bias,
and **strongest in adults** — our actual users (Gray et al. 2017). Perceived
conflict between goals (over and above their number) makes people feel
time-constrained, mediated by stress and anxiety (Etkin, Evangelidis & Aaker
2015, five experiments).

**There is no evidence base for "too many projects."** No peer-reviewed test of
a curvilinear count→wellbeing function exists, and the claim is folklore (§6).
What is evidenced is _conflict and interference_ — which are two distinct axes,
not opposite ends of one (Riediger & Freund 2004).

The line is **truth vs score**, not visible vs hidden:

- **Required:** showing which projects want the same Tuesday. That is a fact
  about the person's week, and concealing it removes their ability to resolve
  the conflict while leaving the conflict intact. Surfaced once, at the moment
  of commitment, with the honest levers attached (`PROJECTS.md`: more minutes,
  a later date, less scope).
- **Forbidden:** turning the portfolio into a standing scoreboard — "7 active
  projects" as a badge, ranked completion percentages, a persistent roll-up bar
  that a person lives beside. That manufactures the perceived competition the
  meta-analysis measures without adding any information they can act on.

Ship real **dormant / paused / someday** states that drop out of every count,
badge and roll-up without deleting anything — so a person can quiet the set
without abandoning it.

_Honest caveat: correlational. The authors explicitly note the arrow may run
from low wellbeing → pessimistic appraisal. The one experimental manipulation
in the set yields r ≈ .16–.20._

### 4.5 A project must be able to die well

**Wrosch, Scheier & Miller 2013** (review) and **Wrosch et al. 2003, _PSPB_**:
goal _disengagement_ capacity is protective, and the evidence converges on
biology — poor disengagement predicts higher/flatter diurnal cortisol and
**rising CRP over time**. Longitudinal moderation: caregiving burden predicted
depression increases **only among those who had difficulty disengaging**.

**Reengagement does not substitute.** It predicts positive affect and purpose
but **not** changes in distress, and was unrelated to cortisol, CRP and illness
symptoms. Among caregivers it _raised burden_.

**Brandstätter, Herrmann & Schüler 2013, _PSPB_** — an **action crisis** (being
torn between persisting and quitting) compromises psychological _and_
physiological wellbeing; marathon runners in one showed elevated cortisol two
weeks before the race and worse performance.

> Ship a dignified, low-friction abandonment path — "I'm letting this go" — as
> prominent as "complete", with no guilt artefact, no red state, no "abandoned"
> badge. **Never let a stalled project accrue overdue markers**: that is a UI
> that manufactures action crises. **No re-engagement nudges. No auto-suggested
> replacement project.** Let the slot stay empty.

Pendi's derived "past their date" shelf (`effectiveShelf`, no status mutation,
a new date brings it back) is already close to correct here.

### 4.6 Targets are floors, never ceilings; never score a miss

From **Ordóñez et al. 2009** ("Goals Gone Wild") — but note that most of that
paper is organisational and does **not** transfer to a personal day plan (no
principal-agent problem, no bonus, nobody to defraud), and **Locke & Latham
2009** published a substantive rebuttal. What _does_ transfer:

- **Goals as ceilings** — NYC cabbies with a daily earnings target quit early on
  their best days (Camerer et al. 1997). Never signal "done for the day" in a
  way that stops someone mid-flow.
- **Easy-to-measure crowds out hard-to-measure** — given quantity and quality
  goals, people sacrificed quality (Gilliland & Landis 1992). Track "sessions
  logged" on a creative project and sessions is what you will get.
- **The self-efficacy cost of a miss** — a challenging goal improved performance
  yet left people doubting their own concentration and intelligence
  (Mussweiler & Strack 2000). The damage lands on their view of themselves.
- **Falling _just short_ is when people falsify their logs** (Schweitzer,
  Ordóñez & Douma 2004).
- A shipped default is simultaneously trivial for some users and crushing for
  others. Goals must be user-set.

### 4.7 Praise, don't score

**Deci, Koestner & Ryan 1999, _Psych Bulletin_ 125(6), 128 experiments.**
Expected tangible contingent rewards reduce free-choice intrinsic motivation
(engagement-contingent **d = −0.40**, completion-contingent −0.36,
performance-contingent −0.28) — **but positive verbal feedback _increases_ it
(d = +0.33 free-choice, +0.31 interest).**

**Praise gains approximately what points lose.** A companion that says "you did
the thing" is on the right side of the largest meta-analysis in the field; a
badge for the same act is on the wrong side. Undermining is driven by
_controlling, expected, contingent_ administration on already-interesting
tasks; **choice and non-controlling feedback neutralise it.**

_Contested: Cameron & Pierce 1994 and the behaviour-analytic camp dispute the
magnitude; see Deci, Koestner & Ryan 2001 for the consolidation._

### 4.8 Monitor behaviour, not outcomes

The load-bearing positive mechanism is **progress monitoring**: raises goal
attainment **d⁺ = 0.40**, mediated by monitoring frequency, larger when
physically recorded and when reported (Harkin et al. 2016, _Psych Bulletin_,
**138 randomised experiments, N = 19,951**). This is the strongest experimental
finding in the whole review.

But **Patterson et al. 2022** (Bayesian meta-regression over app-based trials)
found **self-monitoring of _outcomes_ β = −0.47** and **biofeedback β = −0.47**
— _negative_. Meanwhile goal-setting-of-behaviour and feedback-on-behaviour
were indistinguishable from zero.

> Show what the person **did**. Do not show a number they cannot directly move.

---

## 5. What an app can honestly claim

Nobody on this project should over-promise, so the ceiling is stated here.

| Claim                                                          | Honest number                                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Smartphone intervention vs **inactive** control                | g ≈ 0.28 (depression), NNT 11.5 — Linardon et al. 2024, 176 RCTs, N = 33,567                                        |
| vs **active** control                                          | **g ≈ 0.09–0.22** — statistically near-indistinguishable                                                            |
| Formal credibility grading                                     | **0 of 34 effect sizes reached "convincing"** — Goldberg et al. 2022, umbrella review, 14 meta-analyses, N = 47,940 |
| Positive-psychology interventions, small-sample-bias corrected | r ≈ .29 → **r ≈ .08**; depression → **r ≈ .04, ns** — White, Uttl & Holder 2019                                     |
| Behavioural activation, non-clinical wellbeing                 | g ≈ 0.52 (Mazzucchelli 2010) — but clinical d ≈ 0.87 collapses to **g = 0.15** vs active controls                   |
| Real-world retention                                           | **median 3.3% at 30 days**, 4.0% daily opens, across 93 apps — Baumel et al. 2019                                   |
| Research vs real-world usage                                   | trial participants use these products **4.06× more** — Smith et al. 2025                                            |
| Gratitude journaling vs an active comparison                   | **d = −0.03** — Davis et al. 2016                                                                                   |
| Sub-goal decomposition, field RCT                              | **d = 0.03–0.05** (8–9% behavioural lift) — Rai et al. 2022, N = 9,108                                              |

**Defensible product claim:** _used consistently, worth roughly g = 0.2–0.3
against doing nothing, close to nothing measurable against any other engaging
activity._ Anything stronger is unpublished, unreplicated, or industry-funded.

**And check the boring baseline first.** In the BE ACTIVE trial (N = 1,062,
12 months), the _attention-control_ arm — goal-setting plus a daily text —
gained **+1,418 steps/day**; the entire gamification layer on top added **+538**.

---

## 6. Claims to stop repeating

Called out because they circulate widely in product design and are false or
unsupported:

- **"Zeigarnik: open loops occupy your mind."** Meta-analytically **null** —
  interrupted/completed recall ratio **0.99** across 59 publications (Ghibellini
  & Meier 2025). What survives is the **Ovsiankina** effect: people _resume_
  interrupted tasks ~67% of the time. Build "pick up where you left off," not
  an unfinished-items guilt badge.
- **"Writing it down frees working memory"** (Masicampo & Baumeister 2011) —
  four small undergraduate lab studies, moderator-conditional, no preregistered
  replication, and the theoretical premise above just collapsed.
- **"10,000 hours."** See §2.
- **"Accomplishment is a distinct pillar of wellbeing."** PERMA and SWB
  correlate at **latent r = .98**; the five elements do not recover in ESEM
  (Goodman et al. 2018). Say "progress and competence predict wellbeing."
- **"Breaking a streak causes churn."** No study exists. The one qualitative
  streak study exclusively sampled _successful_ streakers.
- **"Streak freezes cut churn 21%."** No traceable source. Marketing folklore.
- **"Fitness trackers cause anxiety."** Not supported (Ryan et al. 2019,
  N = 237). What _is_ supported: harm concentrates in less-conscientious users,
  and affect inverts when people are prevented from wearing the device.
- **"Implementation intentions d = 0.65."** The 2006 figure by the theory's own
  authors; the 642-test update gives **d = .27–.66**, and field estimates are
  g ≈ 0.24–0.31. Only ~8% of megastudy interventions had effects surviving the
  intervention period; expert forecasts were **9.1× too optimistic**.
- **"GTD is scientifically grounded" / "timeboxing doubles output."** No
  controlled evaluation of either exists.
- **"Too many goals lowers wellbeing."** No curvilinear test exists; the
  evidenced construct is _conflict_.

---

## 7. Two threats to our own evaluation

1. **Reverse causality.** Salmela-Aro & Nurmi 1996 (N = 256, 2-year cross-lagged
   SEM): the path from **depressive symptoms → negative project appraisal** is
   _stronger_ than the reverse. A tool can move "I feel in control of my
   projects" without having done anything real. **Do not validate this work with
   self-reported appraisal.** Behavioural completion data and prospective
   measurement are the honest test.
2. **The builder's bias.** Heath 1999: people systematically _overestimate_ how
   much others need extrinsic goals. A team building a goal system is the
   population most subject to it.

---

## 8. Design principles this yields

0. **Enable everything; default carefully.** Pendi's job is to make the
   organisation possible, not to adjudicate whether someone should organise
   that way. Every constraint below binds what Pendi does _unprompted_ — what
   it pre-selects, auto-generates, scores, or nags about. None of them is a
   reason to withhold a capability a person deliberately reaches for. See §0.0.
1. **The register selects the vocabulary.** Work-register work gets precise
   times, counters, deadlines, progress. Leisure-register work gets windows, no
   counters by default, no completion percentages. The register is
   user-declared (`NatureTag`) and mutable. **When in doubt, default to the
   unstructured treatment** — work-framing costs baseline enjoyment even when it
   prevents tracking harm.
2. **Decompose, and keep the parent visible.** Sub-goals beat distal goals; but
   never show only the next step, or progress reads as permission to stop.
3. **Prefer flexible cadence to granular cadence.** "8 hours every two weeks"
   beat "4 hours every week" in the largest field test.
4. **Plan one focal thing concretely.** Never emit when/where/how plans across a
   portfolio.
5. **Regularity over volume.** Routine _regularity_ ↔ mental health r = 0.22;
   change in activity _frequency_ r = **0.00** (Liu et al. 2024, N = 910,503).
   Anchor a stable slot; don't fill the calendar.
6. **Design for lapsing and resumption.** 15–17% of _active_ trackers are a
   month cold (Epstein et al. 2015). Median 66 days to habit automaticity,
   range 18–254, and **a single missed day does not disrupt the curve** (Lally
   et al. 2010).
7. **Reduce the cost of collection above all else.** 45–57% of all tracking
   abandonment across every domain is _cost of collecting_, not lost motivation
   (Epstein et al. 2016). Products die at manual entry.
8. **Make stopping guilt-free.** 16.2% of ex-activity-trackers carry guilt about
   having stopped. A product that makes stopping shameful has made its users
   worse off than never starting.
9. **Praise, don't score.** §4.7.
10. **Never red/green a daily quantity, and never frame a number as something to
    stay "under."** Eikey 2021 traced eight distinct harms to specific UI
    elements — red over-budget numbers produced school-avoidance-grade shame;
    green under-budget produced achievement-from-under-eating. (n = 24,
    qualitative; the features were never experimentally tested. Directionally
    serious enough to honour.)

Every one of these is _warmer_ than the alternative, which is the encouraging
part: the evidence-backed choices and the `PRODUCT.md` choices are the same
choices.

---

## 9. The register rule in practice — precision, and the one break carve-out

§8.1 says the register selects the vocabulary. This is how that resolves in the
shared types, written down because the rule has two failure modes that look
perfectly reasonable in a diff and cost the person exactly the effect §4.2
measures.

**The rule.** `precisionFor(natures)` (`packages/ts/types/src/core.ts`) maps a
person's declared register to how precisely a block claims its time:
`obligation` → `slot`, `leisure` → `window`, anything else → **unstated**.
Precise scheduling costs a work-register task nothing (§3, Study 5, t < 1); it
costs a leisure-register one real enjoyment, and a start time alone is enough to
do it (§4.2, Study 4).

**`obligation` beats `leisure` when a block carries both**, because the two are
not competing answers to one question. Per [`GOALS.md`](GOALS.md) the three
budget tags say _whose_ time it is, while the `leisure` tag "never moves
minutes, it colors them" — it is the time's character. Precision follows whose
time it is. The team dinner and the community-service shift are
`obligation + leisure`: owed time that happens to be pleasant, and owed time is
kept.

This is not the §8.1 doubt case. "When in doubt, default to the unstructured
treatment" governs the _absence_ of a signal, which is why no tags at all
returns unstated rather than `slot`. A block tagged both ways is not doubt — it
is two declarations about two different axes, and the person made both.

**The rule reads `natures` and nothing else.** It must never be extended to
infer the register from the ACTIVITY: the same show is a job for one person and
an evening off for another, and that inference is the one move §3 directly
forbids.

**The one sanctioned carve-out is a break** — which carries no natures at all,
and which §4.2 names outright ("give a break a home, not a timestamp"). So
`precisionForBlock(block)` composes the two: the declared register runs FIRST,
and only a block that declared nothing falls through to the carve-out
(`kind === "break"` or `activityType === "break"` → `window`). **The order is
the contract.** Someone who declares a break an obligation — a rostered break, a
medication-with-food break — keeps their declaration, and the activity never
overrides it. Reversing those two lines is a §3 violation, which is why they are
one exported function rather than a convention each caller re-implements.

### 9.1 The two ways this gets quietly undone

1. **`precision ?? "slot"`.** `PlanBlock.precision` is optional, and **absent
   means unstated, not `slot`.** Defaulting it resolves every block in existence
   — every break, meal, rest and leisure block — to a precise time, which is the
   harm §4.2 describes rather than the fix. Absent falls back to the register:
   `block.precision ?? precisionForBlock(block)`.
2. **Calling `precisionFor` where `precisionForBlock` belongs.** A break carries
   no natures, so the register rule _alone_ leaves every meal unstated, and
   whatever resolves the unstated case then hands it a clock time. The composed
   function is the one every surface should call.

Unstated is a real third state rather than a missing value: it means the person
declared no register and the block is not a break. A surface resolving it leans
unstructured, per §8.1 — never toward a timestamp.

An explicit `precision` is the person overriding that derivation. Exactly one
other writer exists: the engine's `placeProjectBlocks` stamps `window` on a
session it nests inside a window-precision container, so a child is never drawn
finer than the thing it sits in. It can only ever make a block ROUGHER, never
sharper, so "carries a precision" still means "something asked for this to be
softer than the register alone would give".

### 9.2 Breaks: one shape for every reason to step away

§4.2's constraint produced a single break model rather than a meal model with
exceptions. `TimeKind.break` is the umbrella for stepping away from the day:
meals are the research-backed case of it, but a coffee, a tea or a smoke is the
same shape of time and belongs to the same kind.

`BreakKind` therefore names only what changes engine behaviour, and nothing
else:

- `meal` carries the circadian food rules (eat near waking, finish well before
  bed, the midday one anchors the afternoon);
- `drink` can carry caffeine, which the energy curve reads;
- `pause` is every other reason to step away — a smoke, fresh air, a stretch.
  Deliberately unnamed as to substance: the label is the user's.

Anything not a meal is placed and protected exactly the same way, and none of
them is treated as less legitimate than the others. Breakfast, lunch and dinner
are just the three the engine seeds (`DEFAULT_BREAKS`) — they hold no privileged
position in the shape, so an 11am coffee or a 4pm tea is the same kind of thing,
saved the same way, and adding one costs no schema change. A skipped break is
kept rather than deleted: it stays configured and stays off the calendar, so
turning it back on does not mean setting it up again.

---

## Sources

Little 1983 (_Env & Behav_ 15(3)) · McGregor & Little 1998 (_JPSP_ 74(2)) ·
Christiansen et al. 1999 (_AJOT_ 53(1)) · Helgeson et al. 2019 (_JPP_ 44(2)) ·
Klug & Maier 2015 (_JOHS_ 16(1)) · Gray, Ozer & Rosenthal 2017 (_JRP_ 66) ·
Riediger & Freund 2004 (_PSPB_ 30(12)) · Salmela-Aro & Nurmi 1996 (_PAID_ 21(3)) ·
Emmons & King 1988 (_JPSP_ 54(6)) · Sheldon & Elliot 1999 (_JPSP_ 76(3)) ·
Bandura & Schunk 1981 (_JPSP_ 41(3)) · Rai et al. 2022 (_JAP_) ·
Höchli et al. 2018 (_Front. Psychol._ 9:1879) · Seijts & Latham 2001 (_JOB_ 22(3)) ·
Ericsson et al. 1993 (_Psych Rev_ 100) · Ericsson 2019 (_Front. Psychol._ 10:2396) ·
Macnamara et al. 2014 (_Psych Sci_ 25(8)) · Macnamara & Maitra 2019 (_RSOS_ 6:190327) ·
Van den Broeck et al. 2016 (_J Mgmt_ 42(5)) · Guo et al. 2023 (_JPSP_ 125(2)) ·
Payne et al. 2007 (_JAP_ 92(1)) · Fong et al. 2015 (_JPP_ 10(5)) ·
Goodman et al. 2018 (_JPP_ 13(4)) · Mak et al. 2023 (_Nature Medicine_ 29) ·
Tonietto & Malkoc 2016 (_JMR_ 53(6)) · Tonietto et al. 2021 (_JESP_ 97) ·
Campbell et al. 2025 (_Comms Psych_ 3:112) · Mellner et al. 2021 (_Front. Psychol._ 12) ·
Kreiner 2006 (_JOB_ 27) · Kreiner et al. 2009 (_AMJ_ 52(4)) · Mageau et al. 2009 (_J Pers_ 77(3)) ·
Curran et al. 2015 (_Motiv Emot_ 39) · Vallerand et al. 2003 (_JPSP_ 85(4)) ·
Deci, Koestner & Ryan 1999 (_Psych Bull_ 125(6)) · Cerasoli et al. 2014 (_Psych Bull_ 140(4)) ·
Kim et al. 2020 (_JPSP_ 118(1)) · Etkin 2016 (_JCR_ 42(6)) · Etkin et al. 2015 (_JMR_ 52(3)) ·
Dalton & Spiller 2012 (_JCR_ 39(3)) · Wrosch et al. 2003 (_PSPB_ 29(12)), 2013 (_SPPC_ 7(12)) ·
Brandstätter et al. 2013 (_PSPB_ 39(12)) · Ordóñez et al. 2009 (_AMP_ 23(1)) ·
Locke & Latham 2009 (_AMP_ 23(1)) · Harkin et al. 2016 (_Psych Bull_ 142(2)) ·
Michie et al. 2009 (_Health Psych_ 28(6)) · Patterson et al. 2022 (_IJBNPA_ 19:81) ·
Milkman et al. 2011 (_PNAS_ 108(26)), 2021 (_Nature_ 600) · Gollwitzer & Sheeran 2006 ·
Sheeran et al. 2024 (_ERSP_ 36(1)) · Liu et al. 2024 (_BMC Medicine_ 22:49) ·
Lally et al. 2010 (_EJSP_ 40(6)) · Linardon et al. 2019/2024 (_World Psychiatry_) ·
Goldberg et al. 2022 (_PLOS Dig Health_ 1(1)) · White, Uttl & Holder 2019 (_PLOS ONE_ 14(5)) ·
Mazzucchelli et al. 2010 (_JPP_ 5(2)) · Ekers et al. 2014 (_PLOS ONE_ 9(6)) ·
Stein et al. 2021 (_Psych Med_ 51(9)) · Baumel et al. 2019 (_JMIR_ 21(9)) ·
Epstein et al. 2015 (_UbiComp_), 2016 (_CHI_) · Li, Dey & Forlizzi 2010 (_CHI_) ·
Rooksby et al. 2014 (_CHI_) · Clawson et al. 2015 (_UbiComp_) · Eikey 2021 (_BJPsych Open_ 7(5)) ·
Frattaroli 2006 (_Psych Bull_ 132(6)) · Davis et al. 2016 (_JCP_ 63(1)) ·
Ghibellini & Meier 2025 (_HSSC_ 12) · Aeon et al. 2021 (_PLOS ONE_ 16(1)) ·
Fleck & Fitzpatrick 2010 (_OZCHI_) · Baumer 2015 (_CHI_)
