# Tasks interrupted: How anticipating time pressure on resumption of an interrupted task causes attention residue and low performance on interrupting tasks and how a "Ready-to-Resume" plan mitigates them

**Leroy, S., & Glomb, T. M. (2018).**
_Organization Science_, 29(3), 380–397.
DOI: [10.1287/orsc.2017.1184](https://doi.org/10.1287/orsc.2017.1184)

> **Vendoring note:** closed access (INFORMS) with no open-access copy at
> fetch time, so this file is a citation extraction, not the full text.

## Study

Experiments where participants were interrupted mid-task. The intervention:
a brief **"Ready-to-Resume" plan** — about a minute spent noting where one
stopped and what the next step will be — before turning to the interrupting
task.

## Findings Pendi relies on

- Anticipating time pressure on the interrupted task produces attention
  residue that degrades performance on the next task.
- The **Ready-to-Resume plan eliminated most of that residue**: externalizing
  "where I stopped + what comes next" lets the mind release the open task
  (the closure Leroy 2009 identified, produced deliberately in ~1 minute).

## Where the engine uses this

The wrap-up phase's note (docs/ATTENTION_STYLE.md §7): `phases.wrapUp` is a
deterministic ready-to-resume template ("where you stopped, and the very
next step"), and the wrap-up clamp starts near this intervention's ~1-minute
scale (3–8 min, a calibrated default labeled as such). Writing the note is
also a response-demanding act, which is exactly what interrupts hyperfocus
(Ashinoff & Abu-Akel 2021).
