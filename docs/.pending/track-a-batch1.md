# Track A, batch 1 — reasoning worth keeping, removed from source

## Target: DESIGN.md § form fields (a new "ceilings on free text" subsection)

(source: packages/ts/app-core/src/lib/free-text-ceilings.test.ts, module docstring)

A `maxlength` on a free-text input is not feedback. While typing, the character
that never appears is an absence; on a paste it is silent truncation — the
machine keeps the first N characters and discards the rest without a word. So
Pendi takes the attribute OFF every field that is a name, a note, a title or a
description, and lets the schema's `.max()` refuse the whole value instead: the
paste survives in the box and the person is told.

That makes a request schema's `.max()` load-bearing UI rather than wire hygiene.
It is one line in another package, easy to relax while tidying a type, and
relaxing it would leave these fields with no ceiling anywhere and nothing to
notice. `free-text-ceilings.test.ts` is the test that goes red instead, and it
asserts against the FULL request schema rather than the field, because the full
schema is what `zod4Client(...)` hands the form.

## Target: DESIGN.md § form fields (same subsection)

(source: packages/ts/app-core/src/lib/components/circles/circle-form.test.ts,
module docstring)

A refusal must never state a ceiling in a unit the input cannot show. The circle
emoji box holds ONE GLYPH and its rule is 8 UTF-16 code units, and the two never
line up on screen — 👨‍👩‍👧‍👦 is one glyph and eleven units. "8 characters" is therefore
unmappable to anything the person can see, so the sentence talks about the emoji
instead. Reaching for the shared `tooLong` copy would put the count back.

Two mechanics go with it, both of which a re-voiced field gets wrong silently:

- zod 4 checks do not abort, so a `.max()` LAYERED onto a schema that already
  has one produces two issues for one paste — zod's stock sentence above ours —
  and `Form.FieldErrors` renders every entry in the array. Pipe into the wire
  schema; never stack a second ceiling on it.
- superforms' zod4 adapter derives every default from the JSON Schema rather
  than from the schema, so a re-voiced field is only free if
  `toJSONSchema(form)` still equals `toJSONSchema(request)`. A pipe that renders
  differently empties the form, or throws at import, with nothing failing to
  compile.
