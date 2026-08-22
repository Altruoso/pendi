# Track B, batch 3 — reasoning lifted out of comments

One item. Everything else that was load-bearing either compressed in place or was
already stated in a doc of record (checked: the ledger's closed writer list and
its "read one store, never sum both" rule are `docs/GOALS.md` § "One ledger, and
which store is authoritative"; the exam meta-flow's science is the same file's
"Exams are pursuits, never hobbies"; both files now cite those headings instead
of restating them).

## → `docs/WATCHING-TOGETHER.md`, alongside the consent discussion near

## "the same `blockedEitherWayIds` treatment `visibleMemberIds` gives a comparison"

`media-comparisons.module.ts` carried this and no doc states it:

> The consent rule lives in `comparison-audience.ts` as the free functions
> `liveMemberIds` and `visibleMemberIds`. `MediaComparisonFanoutService` only
> wraps them, and `MediaComparisonsService` reads them THROUGH that wrapper
> rather than calling them directly — so a read and a fan-out can never answer
> "who is in this" differently. A second call path to the free functions would
> be a second answer to that question, and the two would drift silently: the
> read decides who sees the page, the fan-out decides who is told it changed,
> and only their agreement makes a block mean anything.

The module header now keeps only the import-direction rule it must state locally
(`MediaModule` may import that module; that module must never import
`MediaModule`), which is the part no doc can enforce from a distance.
