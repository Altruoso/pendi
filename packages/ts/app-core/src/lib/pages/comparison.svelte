<script lang="ts">
	// One comparison, with room: Today (how everyone is doing right now, each
	// measured against their OWN criterion) and Looking back (the chart over a
	// chosen window), stacked — the compact CARD is where a segmented control
	// chooses between them instead. docs/COMPARISONS.md is the doc of record.
	//
	// Nobody is ranked. Members render in the order the server sent them, never
	// sorted by total; the wire carries `aboveAxis` and no low-side flag, and
	// nothing here invents one. A WATCHER is described as watching along, never as
	// a participant with nothing in.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import {
		isComparisonWatcher,
		type Circle,
		type ComparisonMemberKind,
		type ComparisonMemberSeries,
		type PublicUser,
		type UpdateComparisonRequest
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Checkbox } from '@pendi/ui/checkbox';
	import Loader from '@pendi/ui/loader';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import ComparisonChart, { type ComparisonChartSeries } from '@pendi/ui/comparison-chart';
	import { LogOut, Pencil, Trash2, UserPlus, Repeat, Plus } from '@lucide/svelte';
	import { parseDate } from '@internationalized/date';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { comparisonEditPatch, EditComparisonForm, INVITE_MAX } from '$lib/comparison-forms.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { isGone } from '$lib/api-errors.js';
	import { errorMessage } from '$lib/error-message.js';
	import {
		canStepOut,
		invitedAs,
		isOwnedBy,
		isPendingFor,
		isWatchingOnly,
		memberUnit,
		NOT_HERE_ANYMORE,
		seriesColors,
		viewerRow
	} from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BackButton from '$lib/components/back-button.svelte';
	import BindTrackerModal from '$lib/components/comparisons/bind-tracker-modal.svelte';
	import ComparisonToday from '$lib/components/comparisons/comparison-today.svelte';
	import SeriesTrouble from '$lib/components/comparisons/series-trouble.svelte';
	import { memberAvatars } from '$lib/components/comparisons/member-avatars.svelte.js';

	let { id }: { id: string } = $props();

	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let days = $state('30');

	const windowDays = $derived(Number(days) || 30);
	const to = localDateStr();
	const from = $derived(
		parseDate(to)
			.subtract({ days: windowDays - 1 })
			.toString()
	);

	const currentUserId = $derived(auth.user?.id ?? '');
	const comparison = $derived(view === 'ready' ? comparisons.get(id) : undefined);

	const canManage = $derived(!!comparison && isOwnedBy(comparison, currentUserId));
	/** Whether stepping out is offered at all. Deliberately not `canManage`: the
	 *  server refuses the exit to the CREATOR alone, so this reads `owner` — the
	 *  one question on this page that field is the right answer to — while
	 *  managing is the viewer's own stewardship, which an heir also has. */
	const canLeave = $derived(!!comparison && canStepOut(comparison, currentUserId));
	const mine = $derived(comparison ? viewerRow(comparison, currentUserId) : undefined);
	const pending = $derived(!!comparison && isPendingFor(comparison, currentUserId));
	const watchingOnly = $derived(!!comparison && isWatchingOnly(comparison, currentUserId));
	const joined = $derived(!!comparison && mine?.status === 'accepted');

	const res = $derived(
		view === 'ready' && comparison && joined ? comparisons.series(id, from, to) : undefined
	);

	/** The chart's read is OVER with nothing to draw, which `res` alone cannot tell
	 *  from a load still in flight — both are `undefined`. `null` is deliberately
	 *  not this: that is the settled "no comparison backend in this mode", and it
	 *  draws nothing at all rather than reporting a failure. */
	const seriesFailed = $derived(res === undefined && comparisons.seriesSettled(id, from, to));

	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
	const nameOf = (u: PublicUser) => (u.id === currentUserId ? 'You' : firstName(u.name));
	const labelFor = (userId: string) => {
		const u = comparison?.members.find((m) => m.user.id === userId)?.user;
		return u ? nameOf(u) : 'Someone';
	};

	const colors = $derived(
		comparison
			? seriesColors(
					comparison.members.map((m) => m.user.id),
					currentUserId
				)
			: {}
	);

	const avatars = memberAvatars(() => comparison?.members.map((m) => m.user) ?? []);

	// `unit` and `goal` are this member's own completion criterion, passed through
	// as the pair they are: a goal without its unit is a number nobody can read.
	//
	// The return type is annotated ON THE CALLBACK, not on `chartSeries`. Left
	// inferred the object is only structurally assignable, so a field the chart
	// renamed or re-typed would be discarded here silently and fraction mode would
	// just stop engaging. Annotating the variable does NOT close that: `$derived`
	// infers its own generic first, which costs the literal the freshness that
	// excess-property checking needs.
	const chartSeries = $derived(
		(res?.series ?? []).map(
			(s): ComparisonChartSeries => ({
				userId: s.userId,
				label: labelFor(s.userId),
				color: colors[s.userId],
				avatarUrl: avatars[s.userId] ?? null,
				counts: s.counts,
				typical: s.typical,
				total: s.total,
				aboveAxis: s.aboveAxis,
				unit: s.unit,
				goal: s.goal
			})
		)
	);

	const seriesFor = (userId: string): ComparisonMemberSeries | undefined =>
		res?.series.find((s) => s.userId === userId);

	const withUnit = (n: number, unit: string | undefined) => `${n}${unit ? ` ${unit}` : ''}`;

	/** One member's numbers, in THEIR OWN unit — `memberUnit`'s answer, never the
	 *  comparison's label, because three litres printed as three cups is a false
	 *  sentence. `typical` is the median of their POSITIVE days, so a 0 there means
	 *  "nothing to say" and must never print as "0 on an ordinary day". */
	function memberLine(userId: string): string {
		const s = seriesFor(userId);
		if (!s) return '';
		if (s.total === 0) return `Nothing logged these ${windowDays} days.`;
		const unit = memberUnit(s, comparison?.unit);
		return `${withUnit(s.typical, unit)} on an ordinary day · ${withUnit(s.total, unit)} in ${windowDays} days`;
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		comparisons.start();
		view = 'ready';
	});

	// Rename, re-emoji, re-unit, move or REMOVE the shared goal. `EditComparisonForm`
	// and the merge it is sent as live in `comparison-forms.ts` beside the create
	// form's schema, and what a save MEANS (absent leaves, `null` clears, `0` is a
	// goal of zero) is argued and tested there.
	let editOpen = $state(false);

	function editSeed() {
		return {
			name: comparison?.name ?? '',
			unit: comparison?.unit ?? '',
			// `undefined` is this field's one spelling of "there isn't one" — for a
			// comparison that never had a goal and for a box just emptied alike.
			emoji: comparison?.emoji,
			target: comparison?.target
		};
	}

	const editForm = superForm(defaults(editSeed(), zod4(EditComparisonForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(EditComparisonForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				const patch: UpdateComparisonRequest = comparisonEditPatch(f.data);
				await comparisons.update(id, patch);
				editOpen = false;
			} catch (e) {
				toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't save that just now."));
			}
		}
	});
	const {
		form: editData,
		enhance: editEnhance,
		submitting: savingEdit,
		reset: resetEdit
	} = editForm;

	function openEdit() {
		if (!comparison) return;
		resetEdit({ data: editSeed() });
		editOpen = true;
	}

	let inviteOpen = $state(false);
	let inviting = $state(false);
	let candidates = $state<PublicUser[] | undefined>(undefined);
	let chosen = $state<string[]>([]);
	let inviteKind = $state('in');
	const inviteAs = $derived<ComparisonMemberKind>(
		inviteKind === 'watch' ? 'watcher' : 'participant'
	);

	/** The list stops at the ceiling one invitation may name (`INVITE_MAX`, read
	 *  off the request in `comparison-forms.ts`), said on the checkboxes rather
	 *  than through a form harness because the only invalid thing in this modal is
	 *  a COUNT, and a count has no input for a field error to sit under.
	 *  `undefined` means no ceiling is known and is read as no ceiling — the server
	 *  does the refusing rather than the page inventing a limit of its own. */
	const inviteAtCap = $derived(INVITE_MAX !== undefined && chosen.length >= INVITE_MAX);

	async function openInvite() {
		if (!comparison?.audienceId) return;
		inviteOpen = true;
		chosen = [];
		inviteKind = 'in';
		candidates = undefined;
		const circle = await api.getCircle(comparison.audienceId).catch((): Circle | null => null);
		const already = new Set(comparison.members.map((m) => m.user.id));
		candidates = (circle?.members ?? []).map((m) => m.user).filter((u) => !already.has(u.id));
	}

	async function sendInvites() {
		if (!chosen.length) return;
		inviting = true;
		try {
			await comparisons.invite(id, { userIds: chosen, inviteAs });
			toast.success(chosen.length === 1 ? 'Offer sent.' : `${chosen.length} offers sent.`);
			inviteOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't send those just now."));
		} finally {
			inviting = false;
		}
	}

	let acceptOpen = $state(false);
	let accepting = $state(false);
	const offeredAs = $derived(comparison ? invitedAs(comparison, currentUserId) : 'participant');

	async function acceptWith(trackerId?: string) {
		accepting = true;
		try {
			await comparisons.accept(id, trackerId ? { trackerId } : {});
			acceptOpen = false;
			toast.success(trackerId ? "You're in 🧡" : "You're watching along 🧡");
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			accepting = false;
		}
	}

	async function declineIt() {
		try {
			await comparisons.decline(id);
			void goto(resolve('/social'), { replaceState: true });
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		}
	}

	let rebindOpen = $state(false);
	let rebinding = $state(false);
	let leaveOpen = $state(false);
	let deleteOpen = $state(false);

	/** For a WATCHER this is the first tracker in, which makes them a participant
	 *  from that instant, with no promotion step. */
	async function rebind(trackerId: string) {
		// Captured BEFORE the await: the store absorbs the answer, so by the time
		// this resolves the viewer is already a participant and the state deciding
		// which sentence to say has moved on.
		const wasWatching = watchingOnly;
		rebinding = true;
		try {
			await comparisons.bind(id, { trackerId });
			rebindOpen = false;
			toast.success(wasWatching ? "You're comparing alongside them now 🧡" : 'Tracker set.');
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't change that just now."));
		} finally {
			rebinding = false;
		}
	}

	async function leave() {
		try {
			await comparisons.leave(id);
			void goto(resolve('/social'), { replaceState: true });
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't step out just now."));
		}
	}

	async function removeIt() {
		try {
			await comparisons.remove(id);
			void goto(resolve('/social'), { replaceState: true });
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't delete that just now."));
		}
	}
</script>

<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<BackButton fallback="/social" label="Back" hierarchical class="size-9 min-h-9 min-w-9" />
		<h1 class="flex min-w-0 items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<span class="shrink-0">{comparison?.emoji ?? '📊'}</span>
			<span class="truncate">{comparison?.name ?? 'Tracking together'}</span>
		</h1>
	</header>

	{#if view === 'auth' || (view === 'ready' && comparison === undefined)}
		<div class="flex min-h-[40vh] items-center justify-center">
			<Loader />
		</div>
	{:else if view === 'guest'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
			<p class="text-sm text-muted-foreground">Log in to see this.</p>
			<Button href="/login">Log in</Button>
		</div>
	{:else if comparison === null}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 text-center">
			<p class="text-sm font-medium">Not here anymore</p>
			<p class="text-xs text-muted-foreground">You may have stepped out of it, or it was ended.</p>
			<Button class="mt-2" variant="outline" href={resolve('/social')}>Back to Social</Button>
		</div>
	{:else if comparison}
		{#if comparison.target !== undefined}
			<!-- The one number belonging to the comparison rather than to a person, so the
			     shared unit is the right label here. -->
			<p class="text-sm text-muted-foreground">
				A shared goal of {withUnit(comparison.target, comparison.unit)} a day — where somebody's own tracker
				sets one, theirs counts.
			</p>
		{/if}

		{#if pending}
			<!-- Which form appears is decided by what you were invited AS, read off your
			     own pending row: a tracker picker asks somebody invited to watch a
			     question they have no answer to, and the server would refuse it. -->
			<section class="mt-4 space-y-2.5 rounded-xl border p-4">
				<p class="text-sm font-medium">
					{offeredAs === 'watcher'
						? 'An invitation to follow along'
						: 'An invitation to track this together'}
				</p>
				<p class="text-xs text-muted-foreground">
					{offeredAs === 'watcher'
						? "You'd see how this is going and put nothing in."
						: "Pick one of your trackers and you're in."}
				</p>
				<div class="flex flex-wrap gap-2">
					{#if offeredAs === 'watcher'}
						<Button size="sm" disabled={accepting} onclick={() => void acceptWith()}>
							{accepting ? 'One moment…' : 'Start watching'}
						</Button>
					{:else}
						<Button size="sm" onclick={() => (acceptOpen = true)}>Pick a tracker</Button>
					{/if}
					<Button size="sm" variant="ghost" onclick={() => void declineIt()}>Not now</Button>
				</div>
			</section>
		{:else}
			<!-- What keeps this a scale and not a ranking is the shared GEOMETRY: a fixed
			     headroom puts every reference at the same place on every track, and
			     scaling a row to whoever logged most is what would flip it. -->
			<section class="mt-4 space-y-2.5">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Today</h2>
				<ComparisonToday {comparison} {currentUserId}>
					{#snippet mineAction()}
						{#if watchingOnly}
							<!-- The one direction that moves: there is deliberately no control
							     for the reverse, because everybody else agreed to an arrangement
							     with a known set of people contributing. Leaving is the honest
							     exit, and it is right below. The compact card carries this same
							     offer in the same words — keep the two in step. -->
							<Button size="sm" variant="ghost" class="gap-1.5" onclick={() => (rebindOpen = true)}>
								<Plus class="size-3.5" /> Put one in too
							</Button>
						{:else}
							<Button
								size="sm"
								variant="ghost"
								class="gap-1.5 text-muted-foreground"
								onclick={() => (rebindOpen = true)}
							>
								<Repeat class="size-3.5" />
								{mine?.hasBound ? 'Change' : 'Pick one'}
							</Button>
						{/if}
					{/snippet}
				</ComparisonToday>
			</section>

			<section class="mt-7 space-y-3">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Looking back
				</h2>

				<SegmentedControl
					bind:value={days}
					onValueChange={(v) => {
						// Deselecting is allowed by the control and means nothing here.
						// Without it, tapping the lit chip empties the value, `windowDays`
						// falls back to 30, and the chart changes window with no chip lit.
						if (!v) days = '30';
					}}
					items={[
						{ value: '7', label: '7 days' },
						{ value: '30', label: '30 days' },
						{ value: '90', label: '90 days' }
					]}
					size="sm"
					aria-label="How far back to look"
				/>

				{#if res}
					<!-- The label names who is actually PLOTTED. A watcher has no series, so
					     "everyone watching" would hand a screen reader the membership
					     exactly inverted. -->
					<ComparisonChart
						series={chartSeries}
						band={res.band}
						outlierPoints={res.outlierPoints}
						from={res.from}
						to={res.to}
						unit={comparison.unit}
						target={comparison.target}
						ariaLabel={`${comparison.name} per day for everyone putting one in, last ${windowDays} days`}
						class="h-56"
					/>
				{:else if seriesFailed}
					<!-- Ahead of the skeleton on purpose: both states read `undefined` off
					     `res`, and the skeleton is only honest while something is on its
					     way. -->
					<SeriesTrouble comparisonId={id} what={`the last ${windowDays} days`} />
				{:else if res === undefined}
					<div class="h-56 animate-pulse rounded-xl bg-muted"></div>
				{/if}

				<ul class="space-y-1.5">
					{#each comparison.members as m (m.user.id)}
						{@const watching = isComparisonWatcher(m.kind)}
						<li class="flex items-baseline gap-2 text-xs">
							{#if m.status === 'accepted' && !watching}
								<span
									class="size-2 shrink-0 translate-y-px rounded-full"
									style="background: {colors[m.user.id]}"
									aria-hidden="true"
								></span>
							{:else}
								<span class="size-2 shrink-0" aria-hidden="true"></span>
							{/if}
							<span class="shrink-0 text-sm font-medium">{nameOf(m.user)}</span>
							<span class="min-w-0 flex-1 truncate text-muted-foreground">
								{#if m.status === 'pending'}
									Not in yet
								{:else if watching}
									Watching along
								{:else if !m.hasBound}
									No tracker in yet
								{:else if res === undefined}
									&nbsp;
								{:else}
									{memberLine(m.user.id)}
								{/if}
							</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if canManage || (mine && joined && canLeave)}
			<section class="mt-7 flex flex-col items-start gap-1">
				{#if canManage}
					<Button variant="ghost" class="gap-1.5" onclick={openEdit}>
						<Pencil class="size-4" /> Edit what you're tracking
					</Button>
					{#if comparison.scope === 'circle'}
						<Button variant="ghost" class="gap-1.5" onclick={openInvite}>
							<UserPlus class="size-4" /> Invite more of the circle
						</Button>
					{/if}
					<Button
						variant="ghost"
						class="gap-1.5 text-destructive"
						onclick={() => (deleteOpen = true)}
					>
						<Trash2 class="size-4" /> End this for everyone
					</Button>
				{/if}
				<!-- Leaving is one tap away and never asks why, an HEIR steward included:
				     they can edit this one but never asked to look after it. -->
				{#if mine && joined && canLeave}
					<Button
						variant="ghost"
						class="gap-1.5 text-muted-foreground"
						onclick={() => (leaveOpen = true)}
					>
						<LogOut class="size-4" />
						{watchingOnly ? 'Stop watching this' : 'Step out of this'}
					</Button>
				{/if}
			</section>
		{/if}
	{/if}
</main>

{#if comparison}
	<!-- The same fields as the create form in `start-comparison-modal.svelte`, in the
	     same words: one form met twice. -->
	<ResponsiveModal
		bind:open={editOpen}
		title="Edit what you're tracking"
		description="Everyone sees this name, unit and goal — your own tracker keeps its own."
		class="sm:max-w-md"
	>
		<form method="POST" use:editEnhance class="space-y-4">
			<Form.Field form={editForm} name="name" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">What you're tracking</Form.Label>
						<div class="flex gap-2">
							<EmojiPicker
								value={$editData.emoji}
								onSelect={(e) => ($editData.emoji = e)}
								title="Pick an emoji for this"
							/>
							<!-- No `maxlength` on any free-text field here: a hard stop is
							     invisible while typing and silent truncation on a paste. The
							     schema takes the whole paste and says it is a little long. -->
							<Input {...props} bind:value={$editData.name} />
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<div class="grid grid-cols-2 gap-2">
				<Form.Field form={editForm} name="unit" class="space-y-1.5">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs">Unit</Form.Label>
							<Input {...props} bind:value={$editData.unit} placeholder="glasses" />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field form={editForm} name="target" class="space-y-1.5">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs">Shared daily goal</Form.Label>
							<!-- An emptied number input hands back `null`, which is neither a
							     goal nor the absence of one; `undefined` is how this field
							     spells "no shared default". Nothing else is normalised — a
							     typed negative goes to the validator, because clamping it to 0
							     would swap it for a goal OF zero, a real and different
							     statement. -->
							<Input
								{...props}
								type="number"
								step="any"
								bind:value={
									() => $editData.target,
									(v) =>
										($editData.target = typeof v === 'number' && Number.isFinite(v) ? v : undefined)
								}
								placeholder="—"
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
			<!-- What clearing this removes is the DEFAULT, and the copy must not promise
			     more: a member measured against a goal on their own tracker keeps it, so
			     in a group where everyone has one this changes nothing anybody sees. -->
			<div class="flex items-center justify-between gap-2">
				<p class="text-xs text-muted-foreground">
					A default for anyone whose own tracker sets no goal — where somebody has one, theirs
					counts. Empty means the group is simply tracking.
				</p>
				{#if $editData.target !== undefined}
					<Button
						size="sm"
						variant="ghost"
						class="shrink-0 text-muted-foreground"
						onclick={() => ($editData.target = undefined)}
					>
						Clear the default
					</Button>
				{/if}
			</div>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (editOpen = false)} disabled={$savingEdit}>
					Cancel
				</Button>
				<Form.Button disabled={$savingEdit}>
					{$savingEdit ? 'Saving…' : 'Save'}
				</Form.Button>
			</div>
		</form>
	</ResponsiveModal>

	<ResponsiveModal
		bind:open={inviteOpen}
		title="Invite more of the circle"
		description="Everyone you name here joins the same way — invite again to add some of each."
		class="sm:max-w-md"
	>
		<div class="space-y-3">
			<div class="space-y-1.5">
				<p class="text-xs font-medium">How they join</p>
				<SegmentedControl
					bind:value={inviteKind}
					onValueChange={(v) => {
						// No third arrangement, so an empty value falls back to the default
						// rather than leaving the row unlit and the form silently meaning it.
						if (!v) inviteKind = 'in';
					}}
					items={[
						{ value: 'in', label: 'They put one in' },
						{ value: 'watch', label: 'They just watch' }
					]}
					size="sm"
					aria-label="How they join"
				/>
				<p class="text-xs text-muted-foreground">
					{inviteAs === 'watcher'
						? 'They see how this is going and put nothing in. They can put a tracker in later if they want to.'
						: 'They each pick one of their own trackers to put in.'}
				</p>
			</div>
			{#if candidates === undefined}
				<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
			{:else if candidates.length}
				<div class="max-h-56 space-y-1.5 overflow-y-auto scroll-fade-y [--scroll-fade:8px]">
					{#each candidates as u (u.id)}
						{@const picked = chosen.includes(u.id)}
						{@const held = inviteAtCap && !picked}
						<label
							class="flex items-center gap-2.5 rounded-lg border p-2.5 {held
								? 'opacity-50'
								: 'cursor-pointer hover:bg-muted/60'}"
						>
							<Checkbox
								checked={picked}
								disabled={held}
								onCheckedChange={(v) =>
									(chosen = v ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))}
							/>
							<AvatarChip user={u} class="size-7" />
							<span class="min-w-0 flex-1 truncate text-sm">{u.name}</span>
						</label>
					{/each}
				</div>
				{#if inviteAtCap}
					<!-- `role="status"` because for somebody who cannot see the rows dim
					     this sentence is the ONLY cue: the unticked checkboxes go disabled
					     at the same moment, which takes them out of the tab order, so
					     without an announcement the list stops answering and never says
					     why. -->
					<p role="status" class="text-xs text-muted-foreground">
						That's {INVITE_MAX} — as many as one invitation can name. Send these, then invite the rest.
					</p>
				{/if}
			{:else}
				<p class="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
					Everyone in the circle has already been offered this one.
				</p>
			{/if}
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (inviteOpen = false)} disabled={inviting}>
					Cancel
				</Button>
				<Button disabled={inviting || !chosen.length} onclick={sendInvites}>
					{inviting ? 'Sending…' : 'Send'}
				</Button>
			</div>
		</div>
	</ResponsiveModal>

	<!-- What binding SHARES is said by the picker, once, under the list — see
	     tracker-pick-list.svelte; these props describe the moment only. -->
	<BindTrackerModal
		bind:open={rebindOpen}
		title={watchingOnly
			? `Put a tracker into “${comparison.name}”`
			: `Your tracker for “${comparison.name}”`}
		description={watchingOnly
			? "You'll be comparing alongside them from now on."
			: 'Change it whenever you like.'}
		initialTrackerId={mine?.trackerId}
		confirmLabel={watchingOnly ? "I'm in" : 'Save'}
		busy={rebinding}
		onPick={rebind}
	/>

	<BindTrackerModal
		bind:open={acceptOpen}
		title={`Join “${comparison.name}”`}
		description="You can change it later, or step out any time."
		confirmLabel="I'm in"
		busy={accepting}
		onPick={(trackerId) => void acceptWith(trackerId)}
	/>

	<ConfirmDialog
		bind:open={leaveOpen}
		title={watchingOnly ? `Stop watching ${comparison.name}?` : `Step out of ${comparison.name}?`}
		description={watchingOnly
			? "You'll stop seeing this one. Someone can offer it again any time."
			: 'Your days stop being shared here. Someone can offer it again any time.'}
		confirmLabel={watchingOnly ? 'Stop watching' : 'Step out'}
		cancelLabel="Stay"
		onConfirm={() => void leave()}
	/>

	<ConfirmDialog
		bind:open={deleteOpen}
		destructive
		title={`End ${comparison.name} for everyone?`}
		description="It disappears for everyone in it. Nobody's own tracker is touched."
		confirmLabel="End it"
		cancelLabel="Keep it"
		onConfirm={() => void removeIt()}
	/>
{/if}
