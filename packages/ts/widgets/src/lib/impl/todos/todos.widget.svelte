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
	//   micro  the open COUNT as the headline fact, plus the add control. No header
	//          (the shell drops it), no list — 106 px of body holds one fact well or
	//          four facts badly.
	//   strip  header + as many single-line to-do rows as fit, with the add control
	//          moved to a full-height column on the RIGHT: a landscape box has width
	//          to spare and 40 px of height it very much does not (264 × 124 → four
	//          rows instead of two).
	//   rail   header + single-line rows + a full-width add button at the bottom. The
	//          header CANNOT hold the control here: a 98 px body minus a 36 px button
	//          leaves 56 px of title, i.e. "5 on y…" (rule 7 — a control that doesn't
	//          fit is dropped, not shrunk; it moves, it doesn't disappear).
	//   card   rows become real TAP TARGETS (a `TAP_MIN_PX` checkbox + a per-row
	//          menu), done to-dos join the list, "+N more" says what didn't fit, and
	//          the add + focus controls move into the shell header (16 px there
	//          against 40 px for a bottom bar).
	//   rich   the same, with each row grown to carry its second line (the first two
	//          minutes / the next subtask) and the day's focus sessions in the foot.
	//
	// Rows GROW to fill the leftover instead of leaving a dead 40% (rule 6): the
	// height is `list ÷ rows shown`, clamped between the tier's floor and a ceiling
	// past which a row is just padding — and what a row RENDERS follows its height,
	// so a taller row carries more rather than more air.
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
	 *  Past this the leftover belongs to the box, not to the gaps between rows — a
	 *  short list in a tall tile ENDS, and the foot line is its bottom edge.
	 *
	 *  A tappable row may go further than an info row because past `ROW_TWO_LINE` it
	 *  gains a surface of its own: with a background it reads as a card and 100 px is
	 *  generous, without one it is five paragraphs floating at even intervals. */
	const ROW_MAX_TAP = 120;
	const ROW_MAX_INFO = 88;
	/** A row starts carrying a second line here, and a third here — content follows
	 *  the height it was given rather than leaving it blank. */
	const ROW_TWO_LINE = 52;
	const ROW_THREE_LINE = 84;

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
	function saveEditor(
		data: {
			title: string;
			deadline?: string;
			/** `null` = cleared by the user; absent = unchanged. */
			remindAt?: string | null;
			priority: number;
			notBefore?: string;
			emailReminder: boolean;
			firstStep?: string;
			ifThen?: string;
			subtasks?: { id?: string; title: string; done: boolean }[];
			appeal?: import('@pendi/types').TaskAppeal;
		},
		existing: Todo | null
	) {
		if (existing) {
			ctx.todos.update(existing, {
				title: data.title,
				deadline: data.deadline,
				remindAt: data.remindAt,
				priority: data.priority,
				notBefore: data.notBefore,
				firstStep: data.firstStep,
				ifThen: data.ifThen,
				subtasks: data.subtasks,
				appeal: data.appeal
			});
		} else {
			ctx.todos.add(data.title, {
				deadline: data.deadline,
				remindAt: data.remindAt ?? undefined,
				priority: data.priority,
				notBefore: data.notBefore,
				emailReminder: data.emailReminder,
				firstStep: data.firstStep,
				ifThen: data.ifThen,
				subtasks: data.subtasks,
				appeal: data.appeal
			});
		}
	}

	/** A small badge for the non-default priorities (P0/P1/P3); P2 stays plain. */
	const PRIO_BADGE: Record<number, { label: string; cls: string }> = {
		0: { label: 'P0', cls: 'bg-destructive/15 text-destructive' },
		1: { label: 'P1', cls: 'bg-amber-500/15 text-amber-600' },
		3: { label: 'P3', cls: 'bg-muted text-muted-foreground' }
	};
	/** The same three priorities as a 6 px dot — what a badge becomes on a `rail`,
	 *  where 98 px of body cannot spend 26 px on a pill. */
	const PRIO_DOT: Record<number, string> = {
		0: 'bg-destructive',
		1: 'bg-amber-500',
		3: 'bg-muted-foreground/40'
	};
	const dotOf = (t: Todo) =>
		t.status === 'done' ? 'bg-primary/60' : (PRIO_DOT[t.priority ?? 2] ?? 'bg-primary/50');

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

	/**
	 * The number's type step, chosen from the room it actually has — a fit check,
	 * not a taste call.
	 *
	 * Each step needs ~1.75× its font size, NOT 1×. `leading-none` makes the LINE box
	 * the font size, but the inline box inside it is the face's own ascent + descent,
	 * which overflows a `leading-none` line on a tall face — and the app ships five
	 * (`--font`): OpenDyslexic clipped a 36 px number inside a 46 px slot on a 320 px
	 * phone tile while Inter fitted, which is exactly the "it fits" claim that is
	 * only ever true of the face it was measured in.
	 */
	const numberClass = (h: number) =>
		h >= 84
			? 'text-5xl'
			: h >= 63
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
	 * point where a row is only padding.
	 */
	function ladderFor(box: ContentBox) {
		const tap = tierAtLeast(box.tier, 'card');
		const rich = tierAtLeast(box.tier, 'rich');
		const list = tap ? ordered : openOrdered;
		// A landscape box (a strip) puts the add control BESIDE the list, where it
		// costs width it has; anywhere else it goes under it and costs height. An
		// empty plate always takes the labelled version under the line.
		const beside = box.landscape && list.length > 0;
		// Where the add control lives. From `card` up the shell header holds it (16 px
		// there against 40 px for a bar) — EXCEPT on an empty plate, where the one
		// thing to do is add the first to-do and a bare `+` glyph is a poor invitation;
		// the header then keeps only its focus control, so there is still exactly one
		// add affordance on screen. In board edit mode nothing is operable, so no
		// control renders at all and every pixel goes to what the tile is showing.
		const addHere =
			!editing && (!tap || list.length === 0) && box.h >= ADD_PX + ROW_PX[box.tier] + ROW_GAP_PX;
		const addRes = addHere && !beside ? ADD_PX + ROW_GAP_PX : 0;
		const rowBase = tap ? TAP_MIN_PX : ROW_PX[box.tier];
		// The foot is the residue: what didn't fit, what got finished, and the day's
		// focus sessions (the last only where `rich` has the width for a phrase). Its
		// PRESENCE is decided without its own height, so it can never be the reason
		// it is needed — and it is the widget's bottom edge, which is what keeps a
		// short list in a tall box from floating (rule 6).
		const focusFoot = rich && ctx.todos.focusCount > 0;
		const overflows = tap && list.length > rowsIn(box, { reserve: addRes, rowPx: rowBase });
		const doneCount = tap ? todos.length - open.length : 0;
		const footRes = overflows || focusFoot || doneCount > 0 ? FOOT_PX + ROW_GAP_PX : 0;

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
		const more = list.length - n;
		const foot = [
			more > 0 ? `+${more} more` : null,
			doneCount > 0 ? `${doneCount} done` : null,
			focusFoot
				? `${ctx.todos.focusCount} focus session${ctx.todos.focusCount === 1 ? '' : 's'} today`
				: null
		]
			.filter(Boolean)
			.join(' · ');

		return {
			tap,
			rows: list.slice(0, n),
			rowH,
			foot: footRes ? foot : '',
			addHere,
			beside,
			/** One chip at `card`, the lot at `rich`, none where the dot speaks. */
			chipMax: box.wide ? (rich ? 3 : 1) : 0
		};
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

<!-- The header's controls, rendered by the shell from `card` up (`actionFrom`), so
     the shell KNOWS whether a control is on screen rather than guessing from a
     snippet that may emit nothing — which is also why the empty-plate variant is a
     DIFFERENT snippet rather than an `{#if}` inside this one. -->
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

{#snippet headerControls()}
	{@render focusControl()}
	<button
		type="button"
		class="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
		aria-label="Add a to-do"
		onclick={() => openEditor(null)}
	>
		<Plus class="size-4" />
	</button>
{/snippet}

<!-- An INFO row: no checkbox, because a 36 px tap target is four of these and the
     compact tiers exist to show what is on the plate, not to work it. -->
{#snippet infoRow(t: Todo, h: number, chipMax: number)}
	{@const chips = chipsFor(t, chipMax, false)}
	{@const subs = h >= ROW_TWO_LINE ? sublines(t).slice(0, 1) : []}
	<li
		class="flex min-w-0 shrink-0 items-center gap-2 rounded-lg {h >= ROW_TWO_LINE
			? 'bg-muted/30 px-1.5'
			: ''}"
		style="height:{h}px"
	>
		<span class="size-1.5 shrink-0 rounded-full {dotOf(t)}"></span>
		<span class="flex min-w-0 flex-1 flex-col justify-center">
			<span class="truncate {h >= 30 ? 'text-sm' : 'text-xs'}">{t.title}</span>
			{#each subs as s, i (i)}
				<span class="truncate text-[11px] leading-4 text-muted-foreground">{s}</span>
			{/each}
		</span>
		{#each chips as c, i (i)}
			<span class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none {c.cls}"
				>{c.label}</span
			>
		{/each}
	</li>
{/snippet}

<!-- A TAPPABLE row: the checkbox is the point of a to-do list, so it gets rule 7's
     36 px in both axes, and the row's own menu keeps edit / focus / delete
     reachable. NO negative margins in here, however much a `-mx-1.5` would buy the
     title back: a negative margin puts the control outside the list's padding box,
     which is a real `scrollWidth` overrun inside an `overflow-hidden` parent — the
     probe called every card and rich cell CLIPPED for exactly 6 px of it. -->
{#snippet tapRow(t: Todo, h: number, chipMax: number)}
	{@const chips = chipsFor(t, chipMax, true)}
	{@const subs = h >= ROW_TWO_LINE ? sublines(t).slice(0, h >= ROW_THREE_LINE ? 2 : 1) : []}
	<li
		class="group flex min-w-0 shrink-0 items-center gap-1 rounded-lg transition-colors hover:bg-muted/50 {h >=
		ROW_TWO_LINE
			? 'bg-muted/30 px-2'
			: ''}"
		style="height:{h}px"
	>
		<span class="grid size-9 shrink-0 place-items-center">
			<Checkbox
				checked={t.status === 'done'}
				onCheckedChange={(v) => ctx.todos.toggle(t, v === true)}
				aria-label="Mark {t.title} {t.status === 'open' ? 'done' : 'open'}"
			/>
		</span>
		<span class="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
			<span
				class="truncate text-sm {t.status === 'done' ? 'text-muted-foreground line-through' : ''}"
			>
				{t.title}
			</span>
			{#each subs as s, i (i)}
				<span class="truncate text-[11px] leading-4 text-muted-foreground">{s}</span>
			{/each}
		</span>
		{#each chips as c, i (i)}
			<span class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium {c.cls}"
				>{c.label}</span
			>
		{/each}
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
	</li>
{/snippet}

<WidgetShell
	title={headerTitle}
	icon={ListTodo}
	{size}
	{editing}
	actionFrom="card"
	action={editing ? undefined : todos.length ? headerControls : focusControl}
>
	{#snippet children(box)}
		{@const l = ladderFor(box)}
		{#if !tierAtLeast(box.tier, 'strip')}
			<!-- micro: ONE headline fact. The number OWNS the height it is centred in
			     (rule 6) rather than hugging its content and pinning the lump to an
			     edge — that is exactly what the underfill probe measures. -->
			{@const freeH = box.h - (l.addHere ? ADD_PX + ROW_GAP_PX : 0)}
			{@const caption = freeH - FOOT_PX - ROW_GAP_PX >= 24}
			{@const capH = caption ? freeH - FOOT_PX - ROW_GAP_PX : freeH}
			<div class="flex h-full min-h-0 w-full flex-col gap-1" class:pointer-events-none={editing}>
				{#if open.length}
					<!-- No `overflow-hidden` here on purpose: with the headroom above, a
					     face taller still than OpenDyslexic paints a pixel into the frame's
					     own padding rather than being cut inside its own box. -->
					<p
						class="flex min-h-0 flex-1 items-center justify-center text-center font-display leading-none font-semibold tabular-nums {numberClass(
							capH
						)}"
					>
						{open.length}
					</p>
					{#if caption}
						<p
							class="h-4 shrink-0 truncate text-center text-[10px] leading-4 text-muted-foreground"
						>
							on your plate
						</p>
					{/if}
				{:else}
					<p
						class="flex min-h-0 flex-1 items-center justify-center overflow-hidden text-center text-sm text-muted-foreground"
					>
						All clear
					</p>
				{/if}
				{#if l.addHere}{@render addControl('Add', 'h-9 w-full')}{/if}
			</div>
		{:else}
			<div
				class="flex h-full min-h-0 w-full gap-1 {l.beside ? '' : 'flex-col'}"
				class:pointer-events-none={editing}
			>
				<div class="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
					{#if l.rows.length}
						<ul class="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-hidden">
							{#each l.rows as t (t.id)}
								{#if l.tap}
									{@render tapRow(t, l.rowH, l.chipMax)}
								{:else}
									{@render infoRow(t, l.rowH, l.chipMax)}
								{/if}
							{/each}
						</ul>
					{:else}
						<!-- One short line, never a pitch (rule 3) — and not a restatement of
						     the header two lines above it either. -->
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
				</div>
				{#if l.addHere}
					<!-- Beside the list on a landscape strip (width it has, height it does
					     not), under it everywhere else. The label truncates; the 36 px
					     never does. -->
					{@render addControl(
						l.beside ? null : 'Add a to-do',
						l.beside ? 'h-full w-9' : 'h-9 w-full'
					)}
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>

<TodoEditor bind:open={editorOpen} todo={editorTodo} onSave={saveEditor} />
