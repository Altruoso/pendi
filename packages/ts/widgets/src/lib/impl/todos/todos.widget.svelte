<script lang="ts">
	// The to-do plate — a pure list driven entirely by ctx.todos.* (the app owns the
	// api/optimistic writes + the focus dialog). No client, no toast, no Pomodoro here.
	//
	// ONE LIST, SIZED FROM THE MEASURED BOX. The old build branched on `cw < 150 &&
	// ch < 150` and on `cw / ch > 1.6`, both calibrated against desk-sized boxes, so
	// every phone tile fell through to the full header + three-button add row +
	// scrolling list: "On your plate" wrapped to three lines inside 159 px and the
	// helper sentence under the list was cut mid-word. It now renders through the
	// shared `WidgetShell` (frame, one-line header that suppresses itself at micro)
	// and picks its layout off `box` — the tier for "how much layout", `box.wide` /
	// `box.landscape` for the shape questions the ladder cannot answer:
	//
	//   micro  the top of the LIST, plus a count line and the add control. The tile
	//          that shipped here rendered the count as a 48 px numeral and nothing
	//          else — "5 / on your plate / + Add" — which is the one fact a to-do
	//          plate is least often opened for, inside the box the mobile board
	//          actually seeds this widget at. 106 px of body (a 320 phone) holds two
	//          titles whole, 141 px holds four; the header is suppressed at this tier
	//          so the count moves to the foot line, where it names the tile as well
	//          as counting it.
	//   strip  header + as many single-line to-do rows as fit, with the add control
	//          moved to a full-height column on the RIGHT: a landscape box has width
	//          to spare and 40 px of height it very much does not (264 × 124 → four
	//          rows instead of two).
	//   rail   the same rows, now TAPPABLE wherever a `TAP_MIN_PX` checkbox still
	//          leaves a title worth reading, plus a full-width add button under them.
	//          The header cannot hold the add control here: a 98 px body minus a
	//          36 px button leaves 56 px of title (rule 7 — a control that doesn't
	//          fit moves, it doesn't disappear). A single-cell-wide row has no width
	//          for a subline, so it spends its height on a two- (or three-) line
	//          TITLE and its trailing 6 px on the urgency mark: 83 px of title is
	//          nine characters on one line and twenty on two, and "overdue" has to
	//          reach the size the board seeds by default.
	//   card   done to-dos join the list, each row gains its own menu (edit / focus /
	//          delete) and a chip, "+N more" says what didn't fit, and the add +
	//          focus controls move into the shell header (16 px there against 40 px
	//          for a bottom bar).
	//   rich   the same, with each row grown to carry its second line (the first two
	//          minutes / the next subtask) and the day's focus sessions in the foot.
	//
	// Rows GROW to fill the leftover instead of leaving a dead 40% (rule 6): the
	// height is `list ÷ rows shown`, clamped between the tier's floor and a ceiling
	// past which a row is just padding — and what a row RENDERS follows its height,
	// TITLE FIRST (`rowText`): the title takes the line boxes it NEEDS before a
	// subline gets one, because the title is what names the task and a subline is
	// context about a task you have already identified. "Needs" is MEASURED, in the
	// face and at the width the row really has (`text-fit.ts`): the pass that
	// booked every line box that FIT instead reserved three of them for a one-line
	// title and left the sublines nothing on every board but one. Past the ceiling
	// the remainder is NOT left between the last row and the foot (which is how a
	// 932 px column opened a 120 px dead band above "1 done"): the list ends where
	// its rows end, and what neither the rows nor the foot can spend goes to the
	// add control, which grows into it as a drop zone. A plate always has room for
	// one more.
	//
	// WHAT IS NOT ON THE TILE ANY MORE. The empty-state pitch ("Deadlines, errands,
	// the small stuff…") is gone — an empty state gets one short line (rule 3). The
	// inline add-input and its two sibling buttons are gone with it; every size now
	// has exactly ONE add affordance and it always means the same thing (rule 8) —
	// it opens the full editor, which is the same manual path the AI tools map onto
	// ("AI is a feature, never a gate").
	import type { WidgetProps } from '../../types.js';
	import type { Todo } from '@pendi/types';
	import { Checkbox } from '@pendi/ui/checkbox';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { EllipsisVertical, ListTodo, Pencil, Plus, Timer, Trash2 } from '@lucide/svelte';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		ROW_GAP_PX,
		ROW_PX,
		TAP_MIN_PX,
		rowsIn,
		tierAtLeast,
		type ContentBox
	} from '../../sizes.js';
	import TodoEditor from './todo-editor.svelte';
	import type { TodoDraft } from './todo-form.js';
	import { lineCount, textWidth, type TextFace } from './text-fit.js';

	let { ctx, editing, size }: WidgetProps = $props();

	// ── The chrome's own pixels, so the row budget never counts them twice ───────
	/** The add control, at rule 7's floor. Height when it sits under the list, width
	 *  when it sits beside it. */
	const ADD_PX = TAP_MIN_PX;
	/** The foot line ("+N more", the day's focus sessions) — an 11 px line boxed at
	 *  exactly `h-4`, so `box.h − reserve` is arithmetic and not an estimate. */
	const FOOT_PX = 16;
	/** How tall a row may grow before it stops being a row and starts being padding.
	 *  A tappable row carries at most a title plus two 16 px lines (52 px) and a
	 *  36 px checkbox, so ~28 px of air is generous and ~60 px reads as five
	 *  unrelated bands rather than a list; an info row is one or two 11–14 px lines.
	 *  Past this the leftover belongs to the box, not to the gaps between rows — and
	 *  it is spent on the add control (see `slack` in {@link ladderFor}), never left
	 *  as a hole above the foot line.
	 *
	 *  A tappable row may go further than an info row because past `ROW_SURFACE_PX`
	 *  it gains a surface of its own: with a background it reads as a card and 100 px
	 *  is generous, without one it is five paragraphs floating at even intervals. */
	const ROW_MAX_TAP = 120;
	const ROW_MAX_INFO = 88;
	/** The narrowest title still worth putting beside a checkbox. Rule 8 gives a
	 *  contested row to the CONTROL — but a row that keeps the control and prints
	 *  "Send th…" has kept neither, so the checkbox rides only where twice a tap
	 *  target is left for the words. That is the one line in this widget that is a
	 *  sub-decision INSIDE a tier (sizes.ts sanctions those explicitly), and it puts
	 *  a 320-phone rail (98 px of body → 58 px of title) on the urgency mark and
	 *  every other rail (≥ 78 px) on a real checkbox. */
	const TITLE_MIN_PX = 2 * TAP_MIN_PX;
	/** The narrowest a row's SECOND line may be and still be worth its height. A
	 *  subline is the user's own sentence ("Write one sentence about what the brief
	 *  actually asked for."), so a slot that prints "Write one sente…" has spent a
	 *  line box on nothing — and that line box is the title's second line, which is
	 *  the fact the row exists to carry. Twice a tap target was the old bar and it
	 *  admitted 77 px at a 390 rail and 97 px at a 430 column, both of which printed
	 *  exactly the fragment the bar was written to forbid. Three tap targets is
	 *  ~108 px, which puts every single-cell-wide box on the title alone and lets
	 *  the sublines in from the balanced card up. */
	const SUB_MIN_PX = 3 * TAP_MIN_PX;
	/** The inset a row wears once it is tall enough to carry a surface (`px-2`), and
	 *  the only other thing between the box's edge and the words. */
	const ROW_PAD_PX = 16;
	/** A row grows a surface of its own here (`bg-muted/30` + `px-2`), which is what
	 *  turns a list of lines into a list of cards. It costs `ROW_PAD_PX` of title, so
	 *  it is deliberately NOT the same threshold as the title's second line: at a
	 *  390-phone rail the rows come out 46 px and the words matter more than the
	 *  surface. */
	const ROW_SURFACE_PX = 52;
	/** The two type steps a title is set in, as {line box, em}: `text-sm`
	 *  (0.875rem over a 1.25rem line) everywhere the height allows it, `text-xs`
	 *  (0.75rem over 1rem) on the shortest info rows. The `em` is what the string
	 *  is MEASURED at (see {@link titleNeeds}); the line box is what it costs. */
	const TITLE_SM = { line: 20, em: 0.875 };
	const TITLE_XS = { line: 16, em: 0.75 };
	/** A subline is one truncated `text-[11px] leading-4` line, and `gap-0.5` is
	 *  the 2 px above it. `SLACK` is what a row keeps clear of its own edges — the
	 *  app ships five faces (`--font`) and OpenDyslexic's inline box is materially
	 *  taller than Inter's inside the same line box. */
	const SUB_LINE_PX = 16;
	const LINE_GAP_PX = 2;
	const ROW_TEXT_SLACK_PX = 4;
	/** The urgency mark's own column — `w-1.5`, whatever height its rank gives it
	 *  ({@link markOf}). Its WIDTH is what a row budget cares about, and that is
	 *  fixed. */
	const MARK_W_PX = 6;
	/** The gaps a row sets between its children: `gap-1` on a tappable row (which
	 *  is already spending 36 px on the tick), `gap-2` on an info row. */
	const TAP_GAP_PX = 4;
	const INFO_GAP_PX = 8;
	/** The chip's own chrome — `px-1.5` either side of its label. */
	const CHIP_PAD_PX = 12;
	const CHIP_TEXT_PX = 10;

	const todos = $derived(ctx.todos.items);
	const open = $derived(todos.filter((t) => t.status === 'open'));
	const today = new Date().toISOString().slice(0, 10);

	// Priority-aware order: open before done, then by priority (P0 first), then by
	// nearest deadline — so what matters most sits at the top of the list.
	const ordered = $derived(
		[...todos].sort((a, b) => {
			const da = a.status === 'done',
				db = b.status === 'done';
			if (da !== db) return da ? 1 : -1;
			const pa = a.priority ?? 2,
				pb = b.priority ?? 2;
			if (pa !== pb) return pa - pb;
			return (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999');
		})
	);
	/** What the compact tiers list. A done to-do is a nice thing to see and a poor
	 *  use of the two rows a 264 × 124 strip has, so it waits for `card`. */
	const openOrdered = $derived(ordered.filter((t) => t.status === 'open'));

	/** The header carries the count so the tile needs no badge beside it — one
	 *  truncatable line instead of a line plus chrome (rule 5). */
	const headerTitle = $derived(open.length ? `${open.length} on your plate` : 'On your plate');

	// The deadline / reminder / priority editor (a new to-do, or editing one).
	let editorOpen = $state(false);
	let editorTodo = $state<Todo | null>(null);
	function openEditor(t: Todo | null) {
		editorTodo = t;
		editorOpen = true;
	}
	/** The editor validated this against the same DTOs these ports carry, so this
	 *  is a routing step and nothing else — the only thing it decides is which
	 *  port the draft goes to, and that a `null` (the user cleared the box) is
	 *  meaningless on a to-do that does not exist yet, so the create door takes
	 *  every clear back to absence. */
	function saveEditor(data: TodoDraft, existing: Todo | null) {
		if (existing) {
			ctx.todos.update(existing, {
				title: data.title,
				deadline: data.deadline,
				remindAt: data.remindAt,
				priority: data.priority,
				notBefore: data.notBefore,
				notes: data.notes,
				estimatedMin: data.estimatedMin,
				firstStep: data.firstStep,
				ifThen: data.ifThen,
				subtasks: data.subtasks,
				appeal: data.appeal
			});
		} else {
			ctx.todos.add(data.title, {
				deadline: data.deadline ?? undefined,
				remindAt: data.remindAt ?? undefined,
				priority: data.priority,
				notBefore: data.notBefore ?? undefined,
				notes: data.notes ?? undefined,
				estimatedMin: data.estimatedMin ?? undefined,
				emailReminder: data.emailReminder,
				firstStep: data.firstStep ?? undefined,
				ifThen: data.ifThen ?? undefined,
				subtasks: data.subtasks,
				appeal: data.appeal ?? undefined
			});
		}
	}

	/** A small badge for the non-default priorities (P0/P1/P3); P2 stays plain. */
	const PRIO_BADGE: Record<number, { label: string; cls: string }> = {
		0: { label: 'P0', cls: 'bg-destructive/15 text-destructive' },
		1: { label: 'P1', cls: 'bg-amber-500/15 text-amber-600' },
		3: { label: 'P3', cls: 'bg-muted text-muted-foreground' }
	};
	/**
	 * What a chip becomes when there is no width for a pill: a 6 px-wide mark
	 * whose LENGTH is how pressing the to-do is, plus the sentence it stands for.
	 *
	 * It is ranked the way {@link chipsFor} ranks the chips (rule 2 — when is it
	 * due, then how urgent), because on a single-cell-wide box this mark is the
	 * ONLY urgency signal a row can carry. Keying it off priority alone is what
	 * left every phone `rail` unable to say "overdue" while the 1×1 tile at the
	 * same width said it fine.
	 *
	 * LENGTH IS THE CHANNEL, HUE ONLY BACKS IT UP. Six hues carried this on their
	 * own, and four of them were under WCAG 2.2 SC 1.4.11's 3:1 against the row
	 * they sat on in the default `dawn` theme — `bg-primary` 2.72, `bg-amber-500`
	 * 1.92, `bg-primary/50` 1.63, `bg-muted-foreground/40` 1.76 — which is a
	 * signal a low-vision user cannot see at all, and one a colour-blind user
	 * cannot tell from its neighbour even where it is visible (the accent and
	 * amber-500 are 15° of hue apart). An `aria-label` answers SC 1.1.1 for
	 * assistive tech; it is not a visual channel and does not answer 1.4.1.
	 *
	 * So the rank is carried by an achromatic, ordinal channel — a longer mark is
	 * more pressing — and the two colours left are the only two that clear 3:1 on
	 * every shipped theme AND every accent: `--destructive` (4.07–6.51 across
	 * dawn/light/dusk/dark/contrast/sand/umber, on the row surface) and
	 * `--muted-foreground` (4.64–11.28). `--primary` cannot be one of them: it is
	 * seven different colours (`data-accent`) and honey/clementine land at 1.8–2.8
	 * in the light families.
	 */
	const MARK_URGENT = 'bg-destructive';
	const MARK_QUIET = 'bg-muted-foreground';
	/** How long the mark sets at each rank. Three steps, not six: at 6 px wide the
	 *  eye reads length in coarse increments, and the exact reason (`Overdue` vs
	 *  `Top priority`) is on the chips from `card` up and in the label always. */
	const MARK_LEN = [6, 10, 16];
	function markOf(t: Todo): { rank: number; cls: string; label: string } {
		if (t.status === 'done') return { rank: 0, cls: MARK_QUIET, label: 'Done' };
		if (t.deadline && t.deadline < today) return { rank: 2, cls: MARK_URGENT, label: 'Overdue' };
		if (t.priority === 0) return { rank: 2, cls: MARK_URGENT, label: 'Top priority' };
		if (t.deadline === today) return { rank: 1, cls: MARK_QUIET, label: 'Due today' };
		if (t.priority === 1) return { rank: 1, cls: MARK_QUIET, label: 'High priority' };
		if (t.priority === 3) return { rank: 0, cls: MARK_QUIET, label: 'Low priority' };
		return {
			rank: 0,
			cls: MARK_QUIET,
			label: t.deadline ? `Due ${t.deadline.slice(5)}` : 'No deadline'
		};
	}
	/** The mark's length in a row of `h` — never taller than the row it marks, and
	 *  never so short that the three ranks stop being three (a 17 px `micro` row
	 *  still sets them 13 / 10 / 6). */
	const markLen = (rank: number, h: number) => Math.min(MARK_LEN[rank], Math.max(6, h - 4));

	const deadlineChip = (d?: string) => {
		if (!d) return null;
		if (d < today) return { label: 'overdue', cls: 'bg-destructive/10 text-destructive' };
		if (d === today) return { label: 'today', cls: 'bg-primary/10 text-primary' };
		return { label: d.slice(5), cls: 'bg-muted text-muted-foreground' };
	};

	/**
	 * The chips a row shows, most decision-carrying first (rule 2): when is it due,
	 * how urgent is it, how far in is it. `max` is what the box can hold — one at
	 * `card`, all of them at `rich`, none on a narrow rail where the dot says it.
	 */
	function chipsFor(t: Todo, max: number, withPriority: boolean) {
		if (max <= 0 || t.status !== 'open') return [];
		const out: { label: string; cls: string }[] = [];
		const d = deadlineChip(t.deadline);
		if (d) out.push(d);
		const p = t.priority !== undefined && t.priority !== 2 ? PRIO_BADGE[t.priority] : undefined;
		if (withPriority && p) out.push(p);
		if (t.subtasks?.length)
			out.push({
				label: `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}`,
				cls: 'bg-muted text-muted-foreground'
			});
		return out.slice(0, max);
	}

	/**
	 * The user's own words under the title, when a row is tall enough to hold them:
	 * the two-minute first step, the next unticked subtask, the if-then. All data
	 * the user (or the editor's AI prefill) wrote — never a gloss on what the widget
	 * is for, which is what rule 3 cuts.
	 */
	function sublines(t: Todo): string[] {
		if (t.status !== 'open') return [];
		const out: string[] = [];
		if (t.firstStep) out.push(t.firstStep);
		const next = t.subtasks?.find((s) => !s.done);
		if (next) out.push(`Next: ${next.title}`);
		if (!out.length && t.ifThen) out.push(t.ifThen);
		return out;
	}

	// ── The face the rows are really set in ─────────────────────────────────────
	// Read off the live body rather than assumed, because the app ships five
	// (`--font`) and they are not interchangeable: the same title is one line in
	// Inter and two in OpenDyslexic at the same width. Family/weight/style are
	// inherited, so the body carries exactly what a title span will resolve to;
	// only the SIZE differs, and that is a `rem` step this resolves against the
	// live root (`text-sm` is 0.875rem, not "14px, probably").
	let bodyEl = $state<HTMLElement | null>(null);
	/** Bumped when a webfont lands — metrics taken against the fallback face
	 *  before `@font-face` resolves are wrong the moment it does. */
	let fontEpoch = $state(0);
	let face = $state<TextFace | null>(null);

	$effect(() => {
		const el = bodyEl;
		if (!el) return;
		const epoch = fontEpoch;
		const cs = getComputedStyle(el);
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
		const next: TextFace = {
			style: cs.fontStyle,
			weight: cs.fontWeight,
			family: cs.fontFamily,
			tracking: cs.letterSpacing,
			rem,
			epoch
		};
		// Write only on a real change: this effect READS nothing it writes, but a
		// fresh object every measurement pass would invalidate every derived row.
		const f = face;
		if (
			!f ||
			f.style !== next.style ||
			f.weight !== next.weight ||
			f.family !== next.family ||
			f.tracking !== next.tracking ||
			f.rem !== next.rem ||
			f.epoch !== next.epoch
		)
			face = next;
	});

	$effect(() => {
		const fonts = document.fonts;
		if (!fonts) return;
		let live = true;
		const bump = () => {
			if (live) fontEpoch += 1;
		};
		void fonts.ready.then(bump);
		fonts.addEventListener('loadingdone', bump);
		return () => {
			live = false;
			fonts.removeEventListener('loadingdone', bump);
		};
	});

	/** How many lines this title really takes in the width it really has — the
	 *  measurement rule 2 needs INSIDE a row, and `null` while the face is still
	 *  unknown (one frame, and a non-DOM render). */
	function titleNeeds(title: string, avail: number, em: number): number | null {
		if (!face) return null;
		// A pixel off the width, not a slack constant: `measureText` is the
		// browser's own shaper, but the row's own sub-pixel rounding is not, and
		// rounding a hair the wrong way costs a whole line of TITLE (the fact the
		// row exists to carry) to save a subline (context about it).
		return lineCount(title, avail - 1, em * face.rem, face);
	}

	/**
	 * How a row spends the height it was handed — TITLE FIRST, always.
	 *
	 * This is rule 2 applied INSIDE a row rather than to the list. The title is
	 * the fact a to-do row exists to carry; a subline is context about a task the
	 * user has already identified. The old build inverted that: the title only
	 * clamped to two lines when there were NO sublines, so the moment a to-do had
	 * a first step the row printed "Draft the cas…" over "Write one sente…" over
	 * "Next: Outline thr…" — three cut lines, and the one that names the task cut
	 * hardest. And its threshold for a second line was the row's SURFACE
	 * threshold (52 px), which a 360/390-phone rail misses by six pixels, so the
	 * board's default phone tile printed five ellipses with ~26 px of air in each
	 * row.
	 *
	 * So: the title takes the lines IT NEEDS — measured, in the face and at the
	 * width it will really be set at ({@link titleNeeds}) — and the sublines spend
	 * what is left over.
	 *
	 * "Needs" and not "may have", which is the trap the first pass at this fell
	 * into: booking `titleMax` line boxes because they FIT reserved three of them
	 * for a one-line title and left the sublines nothing on every card and rich
	 * box on the board but the 744 one. A budget for the worst case is only
	 * honest when the worst case is what happens, and a title is a string, not a
	 * worst case.
	 *
	 * Where nothing can use the leftover — the box is too narrow for a subline to
	 * say anything ({@link SUB_MIN_PX}), or this to-do simply has none — the title
	 * takes the whole height rather than leaving it blank: a 180 × 575 tablet
	 * column gives its rows 94 px, which is 40 px of title over 54 px of nothing
	 * at two lines and the whole of "Order watercolour paper" at three. `titleMax`
	 * is the ceiling: past it a row stops being a row (rule 1's "wraps into a
	 * wall").
	 *
	 * `step` is the title's own type step — `text-sm` everywhere the height allows
	 * it, `text-xs` on the shortest info rows.
	 */
	function rowText(
		h: number,
		title: string,
		avail: number,
		supply: number,
		titleMax: number,
		step = TITLE_SM
	) {
		// The slack is what keeps text off the row's own painted edge, so a row
		// with no surface has no edge to keep off — the 4 px gap to its neighbour
		// absorbs a tall face's overhang. Charging it anyway is what cost the
		// 360-phone rail its second line: its rows come out at exactly 40 px, which
		// is exactly two `text-sm` line boxes and 4 px short of 44.
		//
		// Two line boxes really do hold two lines on all five faces (`--font`).
		// Measured, because OpenDyslexic's DECLARED box is 25 px inside a 20 px
		// `text-sm` line and that number is what makes this look unsafe: its ink
		// ("Rgjpqy", `actualBoundingBox`) is 15.51 px and sits 4.31–19.82 px down
		// the line box, so the second line's descenders land 0.18 px inside the
		// 40 px clamp. Inter, Atkinson, Grotesk and the system face have 2–3 px of
		// room each.
		const slack = h >= ROW_SURFACE_PX ? ROW_TEXT_SLACK_PX : 0;
		/** Every line box this row could give the title, if nothing else wanted one. */
		const cap = Math.max(1, Math.min(titleMax, Math.floor((h - slack) / step.line)));
		// Two is the fallback for the one frame before the face is known: it is
		// the count a title most often takes, and being wrong either way costs a
		// subline for a frame, never an overflow (the clamp is the bound).
		const needs = titleNeeds(title, avail, step.em);
		const wants = Math.min(cap, Math.max(1, needs ?? 2));
		// Each subline is its own line box plus the `gap-0.5` above it — the old
		// budget charged ONE gap for both and ran 2 px over on a two-subline row.
		const subMax = Math.min(
			supply,
			2,
			Math.max(0, Math.floor((h - slack - wants * step.line) / (SUB_LINE_PX + LINE_GAP_PX)))
		);
		// Nothing else is going to spend it, so the title may as well.
		return { titleLines: subMax > 0 ? wants : cap, subMax };
	}

	/** `line-clamp-N` for a count `rowText` produced. A lookup, not interpolation:
	 *  Tailwind scans source text, so `line-clamp-{n}` generates nothing.
	 *
	 *  `break-words` rides along on the multi-line steps: a title is the user's own
	 *  words and "watercolour" is 77 px, so inside a 68 px line it overhangs the
	 *  clamp's `overflow-hidden` and is sliced mid-word with no ellipsis at all —
	 *  the one truncation that does not look like truncation. */
	const CLAMP: Record<number, string> = {
		1: 'truncate',
		2: 'line-clamp-2 break-words',
		3: 'line-clamp-3 break-words'
	};

	/**
	 * The count's type step at `nano`, chosen from the room it actually has — a fit
	 * check, not a taste call. (`nano` is smaller than any cell the shipped boards
	 * hand out; it is the floor for embedded previews and denser grids.)
	 *
	 * Each step needs ~1.75× its font size, NOT 1×. `leading-none` makes the LINE box
	 * the font size, but the inline box inside it is the face's own ascent + descent,
	 * which overflows a `leading-none` line on a tall face — and the app ships five
	 * (`--font`): OpenDyslexic clipped a 36 px number inside a 46 px slot while Inter
	 * fitted, which is exactly the "it fits" claim that is only ever true of the face
	 * it was measured in.
	 */
	const numberClass = (h: number) =>
		h >= 63
			? 'text-4xl'
			: h >= 53
				? 'text-3xl'
				: h >= 42
					? 'text-2xl'
					: h >= 35
						? 'text-xl'
						: 'text-base';

	/**
	 * Rule 2 for this widget, in one place: what the measured box can hold.
	 *
	 * `box.h` is the WHOLE body, so every fixed thing this body renders — the add
	 * control when it lives under the list, the foot line — is subtracted BEFORE
	 * the rows are counted. The rows then grow to spend whatever is left, up to the
	 * point where a row is only padding; past that the add control takes the rest.
	 */
	function ladderFor(box: ContentBox) {
		/** The balanced 2×2 and up — where a row can afford chrome around the title. */
		const full = tierAtLeast(box.tier, 'card');
		const rich = tierAtLeast(box.tier, 'rich');
		/** The shell suppresses its header below `strip`, so at `micro` the tile has
		 *  to name itself — the count line at the foot is what does it. */
		const named = tierAtLeast(box.tier, 'strip');
		// Ticking a to-do off is half of what a plate is FOR, so the checkbox is not
		// a `card`-and-up luxury (rule 8): it rides wherever a row can hold rule 7's
		// 36 px AND still leave `TITLE_MIN_PX` for the words. `box.tall` gates it to
		// boxes with two grid rows of height, because a single-row box spends the
		// same pixels on FOUR single-line facts instead of two tappable ones and
		// rule 2 prefers the four. What that comes to: every 1×2 and 1×3 rail wider
		// than a 320 phone's, and every `card`/`rich`.
		const tap = full || (box.tall && box.w - TAP_MIN_PX - ROW_GAP_PX >= TITLE_MIN_PX);
		/** The per-row menu is SECONDARY (rule 7) — a second 36 px column the narrow
		 *  boxes cannot spare. Edit / focus / delete stay reachable from `card` up
		 *  and in the editor the add control opens. */
		const menu = full;
		/** Does a row's SECOND line have room to say anything? "Write one sente…" in
		 *  97 px is not a sentence, and the height it costs buys a second line of
		 *  TITLE instead — the same width test as the checkbox, run against the
		 *  surface a tall row wears and against {@link SUB_MIN_PX}, which is the bar
		 *  a sentence has to clear rather than the bar a word does. */
		const subLines = box.w - TAP_MIN_PX - ROW_GAP_PX - ROW_PAD_PX >= SUB_MIN_PX;
		/** Roughly what a row leaves the words once its surface, its tick control
		 *  and its mark are paid for. Box-level and therefore approximate — the
		 *  chips a row carries are its own — so it decides only what has to be
		 *  decided for the whole list: whether the surface can afford its full
		 *  inset. `px-2` is 16 px of a 68 px title on a 360-phone column, three
		 *  characters of every line spent on decoration, so the narrow boxes keep
		 *  the surface and halve the padding (rule 2: information outranks it).
		 *  What each ROW really has left is added up per row ({@link titleRoom}). */
		const titleW =
			box.w -
			ROW_PAD_PX -
			(tap
				? TAP_MIN_PX + ROW_GAP_PX + (box.wide ? 0 : MARK_W_PX + TAP_GAP_PX)
				: MARK_W_PX + INFO_GAP_PX) -
			(menu ? TAP_MIN_PX + ROW_GAP_PX : 0);
		const roomy = titleW >= TITLE_MIN_PX;
		/** A done to-do is a nice thing to see and a poor use of the two rows a
		 *  264 × 124 strip has, so it waits for the balanced card. */
		const list = full ? ordered : openOrdered;
		// Where the add control lives. From `card` up the shell header holds it
		// (16 px there against 40 px for a bar) — EXCEPT on an empty plate, where the
		// one thing to do is add the first to-do and a bare `+` glyph is a poor
		// invitation. Below `card` there is no header control at all (`actionFrom`),
		// so the body always carries it. In board edit mode nothing is operable, so
		// no control renders and every pixel goes to what the tile is showing.
		const bodyAdd = !editing && (!full || list.length === 0);
		// A landscape box (a strip) puts that control BESIDE the list, where it costs
		// width it has; anywhere else it goes under it and costs height.
		const beside = bodyAdd && box.landscape && list.length > 0;
		const addRes = bodyAdd && !beside ? ADD_PX + ROW_GAP_PX : 0;
		const rowBase = tap ? TAP_MIN_PX : ROW_PX[box.tier];
		// The foot is the residue: the count where no header carries it, what didn't
		// fit, what got finished, and the day's focus sessions (the last only where
		// `rich` has the width for a phrase). Its PRESENCE is decided without its own
		// height, so it can never be the reason it is needed.
		const focusFoot = rich && ctx.todos.focusCount > 0;
		const countFoot = !named && open.length > 0;
		// "+N more" is a fact about the list and costs a row of the list to say, so
		// it waits for a box with rows to spare: a 264 × 124 strip fits FOUR titles
		// or three and a line saying two are missing, and rule 2 takes the four.
		const overflows = full && list.length > rowsIn(box, { reserve: addRes, rowPx: rowBase });
		const doneCount = full ? todos.length - open.length : 0;
		const footRes = countFoot || overflows || focusFoot || doneCount > 0 ? FOOT_PX + ROW_GAP_PX : 0;

		const listH = box.h - addRes - footRes;
		const n = Math.min(list.length, rowsIn(box, { reserve: addRes + footRes, rowPx: rowBase }));
		const rowH =
			n > 0
				? Math.max(
						rowBase,
						Math.min(
							tap ? ROW_MAX_TAP : ROW_MAX_INFO,
							Math.floor((listH + ROW_GAP_PX) / n) - ROW_GAP_PX
						)
					)
				: rowBase;
		// What the rows could not spend, because a row past its ceiling is padding.
		// It goes to the add control rather than to a hole above the foot line: on a
		// 300 × 932 column six capped rows leave 120 px, which used to open a dead
		// band and now opens a drop zone. That is also why a `card`-and-up tile with
		// a short list takes its add control BACK out of the header — one add
		// affordance, in the place that has the room for it.
		const slack = listH - (n > 0 ? n * rowH + (n - 1) * ROW_GAP_PX : 0);
		const addHere = bodyAdd || (!editing && full && slack >= ADD_PX + ROW_GAP_PX);
		const more = list.length - n;
		const foot = countFoot
			? `${open.length} on your plate`
			: [
					more > 0 ? `+${more} more` : null,
					doneCount > 0 ? `${doneCount} done` : null,
					focusFoot
						? `${ctx.todos.focusCount} focus session${ctx.todos.focusCount === 1 ? '' : 's'} today`
						: null
				]
					.filter(Boolean)
					.join(' · ');

		// A row's surface and the inset that comes with it — as a CLASS and as the
		// pixels that class costs, side by side, because a row that budgets its
		// words against a padding it does not wear is the estimate this widget
		// keeps having to delete. `chipMax === 0` also decides whether the mark
		// rides in the row, so the width budget and the markup read the same flag.
		const surface = rowH >= ROW_SURFACE_PX;
		const padPx = surface ? (roomy ? (tap ? 16 : 12) : tap ? 8 : 4) : 0;
		const padCls = surface
			? roomy
				? tap
					? 'bg-muted/30 px-2'
					: 'bg-muted/30 px-1.5'
				: tap
					? 'bg-muted/30 px-1'
					: 'bg-muted/30 px-0.5'
			: '';

		return {
			tap,
			menu,
			subLines,
			roomy,
			padPx,
			padCls,
			rows: list.slice(0, n),
			rowH,
			foot: footRes ? foot : '',
			addHere,
			beside,
			/** The empty plate wherever the box has HEIGHT: the body IS the
			 *  invitation, rather than one line at the vertical centre and a bar
			 *  welded to the bottom edge.
			 *
			 *  `box.tall` and not just `full`, because the hole is worst on the
			 *  narrow towers: a 181 × 575 tablet column left "All clear" floating in
			 *  487 px with a 36 px bar at the foot, which is a 233 px void — 41% of
			 *  the cell, rule 3's dead 40% exactly. (The gallery's band probe cannot
			 *  see it: the line is a `flex-1` leaf, so its RECT covers the void it is
			 *  centred in. Measured by hand, not by re-running the table.) */
			invite: addHere && (full || box.tall) && list.length === 0,
			/** Nothing to list — as opposed to "nothing FITS", which is the
			 *  pre-measure frame and paints no consoling line it would contradict. */
			empty: list.length === 0,
			/** The add control spends the leftover instead of sitting on it. */
			addGrows: addHere && !beside && full && slack > 0,
			/** One chip at `card`, the lot at `rich`, none where the mark speaks. */
			chipMax: box.wide ? (rich ? 3 : 1) : 0
		};
	}

	/** What {@link ladderFor} decided, as the rows receive it. */
	type Ladder = ReturnType<typeof ladderFor>;
	/** The widest a chip can set — "overdue" is the longest label `chipsFor` can
	 *  produce, and it is ~50 px at `text-[10px]` plus its `px-1.5`. */
	const CHIP_MAX_PX = 56;

	/**
	 * The width a row really leaves its title — the row's own box model, added up
	 * rather than approximated, because this is what {@link rowText} measures the
	 * title against and an over-stated width buys a truncated title.
	 *
	 * Everything but the chips is a fixed box this file also writes the class for
	 * (the 36 px tick, the 36 px menu, the 6 px mark, the row's inset, `gap-1` /
	 * `gap-2` between them). The chips are user-facing strings, so they are
	 * measured too.
	 */
	function titleRoom(
		boxW: number,
		l: { tap: boolean; menu: boolean; padPx: number },
		chips: { label: string }[],
		markInRow: boolean
	) {
		const gap = l.tap ? TAP_GAP_PX : INFO_GAP_PX;
		const chipsW = chips.reduce((sum, c) => {
			const w = textWidth(c.label, CHIP_TEXT_PX, face);
			// Before the face is known, the widest a chip can be — the pre-measure
			// frame must never budget optimistically (it is the frame that overflows).
			return sum + (w === null ? CHIP_MAX_PX : CHIP_PAD_PX + w);
		}, 0);
		const lead = l.tap ? TAP_MIN_PX : MARK_W_PX;
		const trail = (markInRow && l.tap ? MARK_W_PX : 0) + (l.menu ? TAP_MIN_PX : 0);
		const kids = 2 + chips.length + (markInRow && l.tap ? 1 : 0) + (l.menu ? 1 : 0);
		return Math.max(0, boxW - l.padPx - lead - trail - chipsW - (kids - 1) * gap);
	}

	/**
	 * What one row shows: the chips it can afford, the lines the title takes, and
	 * the sublines that fit under it. One place, because all three are the same
	 * decision about the same width.
	 *
	 * The loop is rule 2 INSIDE a row. `chipsFor` ranks the chips already (when is
	 * it due, how urgent, how far in) — and the title outranks every one of them,
	 * because a row reading "Send the studio inv…" beside three pills has spent
	 * its width saying LESS, not more. So the trailing chip gives way whenever the
	 * title would be cut for want of its pixels: a 304 × 464 rich tower was
	 * spending 90 px of a 196 px row on `today · P0 · 1/2` and clipping the four
	 * words that say which to-do it is.
	 *
	 * Never the LAST chip, though. From `card` up that first chip is the row's
	 * urgency signal (below it, the mark is), and a row carrying neither is the
	 * regression this widget has already shipped once.
	 */
	function rowPlan(t: Todo, boxW: number, l: Ladder, step = TITLE_SM) {
		const markInRow = l.chipMax === 0;
		const supply = sublines(t);
		let chips = chipsFor(t, l.chipMax, l.tap);
		for (;;) {
			const avail = titleRoom(boxW, l, chips, markInRow);
			const lines = rowText(
				l.rowH,
				t.title,
				avail,
				l.subLines && avail >= SUB_MIN_PX ? supply.length : 0,
				avail >= TITLE_MIN_PX ? 3 : 2,
				step
			);
			const needs = titleNeeds(t.title, avail, step.em);
			if (chips.length > 1 && needs !== null && needs > lines.titleLines) {
				chips = chips.slice(0, -1);
				continue;
			}
			return { chips, clamp: CLAMP[lines.titleLines], subs: supply.slice(0, lines.subMax) };
		}
	}
</script>

<!-- ONE add affordance, one meaning, at every size: it opens the editor — the same
     form `ctx.todos.add` takes, so the manual path never narrows as the tile does.
     `label` drops on a narrow box; the 36 px target never does (rule 7). -->
{#snippet addControl(label: string | null, cls: string)}
	<button
		type="button"
		class="flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs font-medium text-muted-foreground transition-colors hover:border-solid hover:bg-muted/60 hover:text-foreground {cls}"
		onclick={() => openEditor(null)}
		aria-label="Add a to-do"
	>
		<Plus class="size-4 shrink-0" />
		{#if label}<span class="min-w-0 truncate">{label}</span>{/if}
	</button>
{/snippet}

<!-- The empty plate at `card` and up. The body IS the invitation: one dashed zone
     that owns the whole box, with the line and the call to action as its two
     halves, instead of "All clear" floating at the vertical centre of a 616 px
     tile with a 36 px bar welded to the bottom edge (rule 6).

     The two spans are each `flex-1` on purpose. It reads as one centred pair
     (`items-end` above the middle, `items-start` below it) AND each half owns the
     height it is centred in — which is the same thing rule 6 asks a text block to
     do, and the only arrangement the gallery's reach probe can see, since it
     measures leaves and an icon beside the words would shrink the pair to a dot
     in the middle of a very large box. The `+` is therefore a character here
     rather than the lucide glyph the bar version uses. -->
{#snippet emptyInvite()}
	<!-- `items-stretch` IS NOT REDUNDANT — see the note on the tree's empty plot.
	     WebKit through iOS 18 sets `align-items: flex-start` on `button`, so both
	     rows below shrink-wrap and hug the left instead of centring across the
	     invite. Chromium and iOS 26 don't, so the audit cannot catch this. -->
	<button
		type="button"
		class="flex min-h-9 w-full min-w-0 flex-1 flex-col items-stretch rounded-xl border border-dashed text-muted-foreground transition-colors hover:border-solid hover:bg-muted/60 hover:text-foreground"
		onclick={() => openEditor(null)}
		aria-label="Add a to-do"
	>
		<span class="flex min-h-0 flex-1 items-end justify-center px-2 pb-0.5 text-sm">All clear</span>
		<span class="flex min-h-0 flex-1 items-start justify-center px-2 pt-0.5 text-xs font-medium"
			>+ Add a to-do</span
		>
	</button>
{/snippet}

<!-- The header's controls, rendered by the shell from `card` up (`actionFrom`), so
     the shell KNOWS whether a control is on screen rather than guessing from a
     snippet that may emit nothing. The focus control is unconditional for exactly
     that reason — what varies is the `+`, which stands down wherever the BODY is
     already carrying an add affordance (an empty plate's invitation, or the drop
     zone a short list leaves behind). One add affordance on screen, always. -->
{#snippet focusControl()}
	<button
		type="button"
		class="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
		aria-label="Start a focus session"
		onclick={() => ctx.todos.startFocus(null)}
	>
		<Timer class="size-4" />
	</button>
{/snippet}

{#snippet headerControls(box: ContentBox)}
	{@render focusControl()}
	{#if !ladderFor(box).addHere}
		<button
			type="button"
			class="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			aria-label="Add a to-do"
			onclick={() => openEditor(null)}
		>
			<Plus class="size-4" />
		</button>
	{/if}
{/snippet}

<!-- The urgency mark: 6 px wide, as long as the to-do is pressing ({@link markOf}).
     LENGTH is the channel a low-vision or colour-blind reader gets for free;
     `--destructive` vs `--muted-foreground` backs it up in hue, and both clear
     3:1 on every shipped theme where four of the six hues this replaces did not.
     The label is what assistive tech reads (SC 1.1.1) — never the only channel. -->
{#snippet urgencyMark(mark: { rank: number; cls: string; label: string }, h: number)}
	<span
		class="w-1.5 shrink-0 rounded-full {mark.cls}"
		style="height:{markLen(mark.rank, h)}px"
		role="img"
		aria-label={mark.label}
	></span>
{/snippet}

<!-- An INFO row: no checkbox, because a 36 px tap target is four of these and the
     compact tiers exist to show what is on the plate, not to work it. -->
{#snippet infoRow(t: Todo, boxW: number, l: Ladder)}
	{@const h = l.rowH}
	{@const mark = markOf(t)}
	{@const plan = rowPlan(t, boxW, l, h >= 30 ? TITLE_SM : TITLE_XS)}
	<li class="flex min-w-0 shrink-0 items-center gap-2 rounded-lg {l.padCls}" style="height:{h}px">
		{@render urgencyMark(mark, h)}
		<span class="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
			<!-- The title takes the lines it MEASURES at ({@link rowText}) before a
			     subline gets one, rather than centring three clipped words in a band. -->
			<span class="{plan.clamp} {h >= 30 ? 'text-sm' : 'text-xs'}">{t.title}</span>
			{#each plan.subs as s, i (i)}
				<span class="truncate text-[11px] leading-4 text-muted-foreground">{s}</span>
			{/each}
		</span>
		{#each plan.chips as c, i (i)}
			<span class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none {c.cls}"
				>{c.label}</span
			>
		{/each}
	</li>
{/snippet}

<!-- A TAPPABLE row: the checkbox is the point of a to-do list, so it gets rule 7's
     36 px in both axes, and the row's own menu keeps edit / focus / delete
     reachable wherever the width runs to a second control. NO negative margins in
     here, however much a `-mx-1.5` would buy the title back: a negative margin puts
     the control outside the list's padding box, which is a real `scrollWidth`
     overrun inside an `overflow-hidden` parent — the probe called every card and
     rich cell CLIPPED for exactly 6 px of it. -->
{#snippet tapRow(t: Todo, boxW: number, l: Ladder)}
	{@const h = l.rowH}
	{@const mark = markOf(t)}
	{@const plan = rowPlan(t, boxW, l)}
	<li
		class="group flex min-w-0 shrink-0 items-center gap-1 rounded-lg transition-colors hover:bg-muted/50 {l.padCls}"
		style="height:{h}px"
	>
		<!-- The 36 px span is the TARGET, not a frame around a smaller one. The
		     shadcn checkbox is a `size-4` button that extends its own hit box with an
		     `after:` pseudo-element, and the shipped insets (`-inset-x-3
		     -inset-y-2`) make that box 40 × 32 — four pixels under rule 7 on the
		     vertical, inside a 36 px span with no handler of its own to make up the
		     difference. `-inset-2.5` is 16 + 2×10 = 36 on BOTH axes, so the pressable
		     area is exactly the span and nothing overhangs the list's padding box
		     (see the note above about `scrollWidth`). -->
		<span class="grid size-9 shrink-0 place-items-center">
			<Checkbox
				class="after:-inset-2.5"
				checked={t.status === 'done'}
				onCheckedChange={(v) => ctx.todos.toggle(t, v === true)}
				aria-label="Mark {t.title} {t.status === 'open' ? 'done' : 'open'}"
			/>
		</span>
		<span class="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
			<!-- The title takes the lines it MEASURES at ({@link rowText}) before a
			     subline gets one: a row that names the task in full and says nothing
			     else beats one that says the next step of a task you cannot identify.
			     What it does NOT do any more is book every line the row can hold. -->
			<span
				class="{plan.clamp} text-sm {t.status === 'done'
					? 'text-muted-foreground line-through'
					: ''}"
			>
				{t.title}
			</span>
			{#each plan.subs as s, i (i)}
				<span class="truncate text-[11px] leading-4 text-muted-foreground">{s}</span>
			{/each}
		</span>
		{#each plan.chips as c, i (i)}
			<span class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium {c.cls}"
				>{c.label}</span
			>
		{/each}
		{#if l.chipMax === 0}
			<!-- No width for a pill, so the chip becomes the mark — the same one the
			     info rows wear. Without it a 1×2 phone tile (the board's default
			     placement for this widget) carried no overdue / due-today / P0 signal
			     at all, while the 1×1 at the same width carried one. -->
			{@render urgencyMark(mark, h)}
		{/if}
		{#if l.menu}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					class="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
					aria-label="Options for {t.title}"
				>
					<EllipsisVertical class="size-4" />
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end">
					{#if t.status === 'open'}
						<DropdownMenu.Item onclick={() => openEditor(t)}>
							<Pencil class="size-4" /> Edit details
						</DropdownMenu.Item>
						<DropdownMenu.Item onclick={() => ctx.todos.startFocus(t)}>
							<Timer class="size-4" /> Start a focus session
						</DropdownMenu.Item>
					{/if}
					<DropdownMenu.Item class="text-destructive" onclick={() => ctx.todos.remove(t)}>
						<Trash2 class="size-4" /> Delete
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	</li>
{/snippet}

<WidgetShell
	title={headerTitle}
	icon={ListTodo}
	{size}
	{editing}
	actionFrom="card"
	action={editing ? undefined : headerControls}
>
	{#snippet children(box)}
		{@const l = ladderFor(box)}
		{#if box.tier === 'nano'}
			<!-- Smaller than any cell the shipped boards hand out (an embedded preview,
			     a denser grid): ONE glyph, owning the height it is centred in. -->
			<p
				class="flex h-full min-h-0 items-center justify-center text-center font-display leading-none font-semibold tabular-nums {numberClass(
					box.h
				)}"
			>
				{open.length}
			</p>
		{:else}
			<!-- `bind:this` is the widget's own type sample: the family, weight and
			     tracking a title will inherit, read off the live body rather than
			     assumed, so the row budget measures the face the user actually set
			     (`--font` ships five, and they are not interchangeable). -->
			<div
				bind:this={bodyEl}
				class="flex h-full min-h-0 w-full gap-1 {l.beside ? '' : 'flex-col'}"
				class:pointer-events-none={editing}
			>
				<div class="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
					{#if l.rows.length}
						<!-- `shrink-0`, NOT `flex-1`: the list ends where its rows end. Left
						     to grow it stretched to the container's bottom and pushed the
						     foot line down with it, which is the 120 px dead band a 300 × 932
						     column opened between "Renew the library books" and "1 done".
						     The leftover is spent below, on the add control. -->
						<ul class="flex min-h-0 min-w-0 shrink-0 flex-col gap-1 overflow-hidden">
							{#each l.rows as t (t.id)}
								{#if l.tap}
									{@render tapRow(t, box.w, l)}
								{:else}
									{@render infoRow(t, box.w, l)}
								{/if}
							{/each}
						</ul>
					{:else if l.invite}
						{@render emptyInvite()}
					{:else if l.empty}
						<!-- One short line, never a pitch (rule 3) — and not a restatement of
						     the header two lines above it either. It owns the height and
						     centres inside it, so the compact tiers fill their box. -->
						<p
							class="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden text-center text-sm text-muted-foreground"
						>
							All clear
						</p>
					{/if}
					{#if l.foot}
						<p class="h-4 shrink-0 truncate text-[11px] leading-4 text-muted-foreground">
							{l.foot}
						</p>
					{/if}
					{#if l.addHere && !l.beside && !l.invite}
						<!-- Under the list, growing into whatever the rows could not spend so
						     a short list in a tall tile ends in a drop zone rather than in a
						     hole. The label follows the width the box really has; the 36 px
						     never does (rule 7). -->
						{@render addControl(
							box.wide ? 'Add a to-do' : 'Add',
							l.addGrows ? 'min-h-9 w-full flex-1' : 'h-9 w-full'
						)}
					{/if}
				</div>
				{#if l.addHere && l.beside}
					<!-- Beside the list on a landscape strip: width it has, 40 px of height
					     it very much does not. -->
					{@render addControl(null, 'h-full w-9')}
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>

<TodoEditor bind:open={editorOpen} todo={editorTodo} onSave={saveEditor} />
