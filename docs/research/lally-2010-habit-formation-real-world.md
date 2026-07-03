# How are habits formed: Modelling habit formation in the real world

**Lally, P., van Jaarsveld, C. H. M., Potts, H. W. W., & Wardle, J. (2010).**
_European Journal of Social Psychology_, 40(6), 998–1009.
DOI: [10.1002/ejsp.674](https://doi.org/10.1002/ejsp.674)

> **Vendoring note:** the publisher PDF is bronze open access at Wiley but
> bot-gated, so this file is a citation extraction (abstract + published
> figures), not the full text. The open-access follow-up that restates and
> extends the tracking methodology is vendored in full alongside:
> `lally-2022-tracking-habit-formation.pdf`.

## Study

96 volunteers each chose one eating, drinking, or activity behaviour to carry
out daily in a consistent context (e.g. "after breakfast") for 12 weeks,
completing the Self-Report Habit Index daily and recording whether they
performed the behaviour.

## Findings Pendi relies on

- **Automaticity grows with repetition frequency in a stable context** and
  follows an asymptotic curve; the modelled time to reach 95% of each
  person's asymptote ranged **18–254 days** (median ≈ 66).
- **Missing a single opportunity did not materially affect the habit
  formation process** — but repetition frequency is the engine of the curve,
  so systematically skipped days are lost repetitions.
- Consistency of **context** (the cue) is what carries the association;
  the behaviour must actually occur in that context for the association to
  strengthen.

## Where the engine uses this

Goal placement (packages/ts/engine/src/schedule.ts): the user's declared
`cadencePerWeek` is treated as canonical repetition frequency — placement
covers it across day-groups rather than silently dropping days that don't
share one clock time, and (dial-gated, loadShape "shorter-varied") a day that
cannot hold the full session length gets a shorter sitting rather than a
skip: the repetition happens, the context association still fires.
