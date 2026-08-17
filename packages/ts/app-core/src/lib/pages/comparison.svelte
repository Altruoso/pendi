<script lang="ts">
	// One comparison, with room — and it is two questions, not one.
	//
	//  - **Today** is "how are we all doing right now": a face, a name, and how
	//    far along each person is — measured against their OWN criterion, which
	//    is the goal on their own tracker where they set one, the group's shared
	//    default where it honestly applies, and an ordinary day among the people
	//    counting in their unit otherwise. So "8 of 12 cups" sits above "3 of 8
	//    litres" and both are true. A logged day draws a bar in every case; what
	//    changes is only what it is a fraction OF, and the fixed headroom keeps
	//    every reference at the same place on the track so the column still lines
	//    up. A day with nothing logged draws none, because absence is absence and
	//    not a zero. The qualifier matters: a goal of ZERO is a real thing to have
	//    set and still falls to the ordinary day, since no bar can be a fraction
	//    of nothing — so the thing to read the row from is `todayReference`'s
	//    answer, never `target` and never `unit`.
	//  - **Looking back** is the chart at a size you can actually read, a window
	//    control, and everyone's real numbers over it.
	//
	// Both are on this page, stacked, and the segmented control that chooses
	// between them lives on the compact CARD instead — a card has room for one of
	// them well, a page has room for both, and hiding half of a page behind a
	// control is chrome for its own sake.
	//
	// The one rule this page exists to keep: nobody is ranked. Members render in
	// the order the server sent them — never sorted by total — and a person who
	// logs more than the others is described exactly that way, once, with their
	// number, and never with a badge. The wire carries `aboveAxis` and carries no
	// low-side flag on purpose; nothing here invents one. A WATCHER is described
	// as watching along, never as a participant with nothing in — they are doing
	// something generous, and the surface says so.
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
	/** How far back Looking back looks, as the window control's own value. Only
	 *  ever one of its three options — the control hands back '' when the lit
	 *  chip is tapped again, and it is guarded there rather than only here, so
	 *  the chart and the chips can never disagree about which window is showing. */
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

	// Stewardship, not authorship: `isOwnedBy` reads the viewer's own member row,
	// because `comparison.owner` is the historical creator and may name somebody who
	// has since left. Named for what it gates so it cannot drift back.
	const canManage = $derived(!!comparison && isOwnedBy(comparison, currentUserId));
	/** Whether stepping out is offered at all. The server refuses it to the
	 *  CREATOR alone, who ends it instead, so `canStepOut` reads `owner` — the one
	 *  question on this page that field is the right answer to, and deliberately
	 *  not `canManage` above, which an heir steward also has. */
	const canLeave = $derived(!!comparison && canStepOut(comparison, currentUserId));
	const mine = $derived(comparison ? viewerRow(comparison, currentUserId) : undefined);
	const pending = $derived(!!comparison && isPendingFor(comparison, currentUserId));
	/** In, and reading without contributing — the one state binding a tracker is
	 *  an upgrade from. A participant who has not bound one is mid-join instead. */
	const watchingOnly = $derived(!!comparison && isWatchingOnly(comparison, currentUserId));
	/** The server refuses the chart to anyone who has not answered yet, so a
	 *  pending viewer is offered the answer rather than two spinners. */
	const joined = $derived(!!comparison && mine?.status === 'accepted');

	const res = $derived(
		view === 'ready' && comparison && joined ? comparisons.series(id, from, to) : undefined
	);

	/**
	 * The chart's read is OVER and there is nothing to draw — a failure, as
	 * opposed to a load still in flight, which `res` alone cannot tell apart
	 * because both are `undefined`.
	 *
	 * `null` is deliberately not this. That is the settled "no comparison backend
	 * in this mode", and the answer to it is to draw nothing at all rather than to
	 * report a failure — the same distinction the member list below already draws.
	 */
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

	// Faces for the chart's own labels, resolved once each. Absence is ordinary —
	// somebody with no photo, and somebody the viewer may not resolve, both come
	// back empty and both simply draw without one.
	const avatars = memberAvatars(() => comparison?.members.map((m) => m.user) ?? []);

	// `unit` and `goal` are this member's own completion criterion, resolved
	// server-side and passed through untouched — the chart needs both to draw a
	// fraction-mode axis where 8 of 12 cups sits at the height 3 of 8 litres does.
	// Passed as the pair they are: a goal without its unit is a number nobody can
	// read, and splitting them here is how one person's twelve ends up labelled
	// with somebody else's litres.
	//
	// The RETURN TYPE is annotated, and it has to be on the callback rather than on
	// `chartSeries`. Left inferred, this object is only structurally assignable to
	// the prop, so a field the chart renamed, dropped or re-typed would be silently
	// discarded here with nothing at all to see — fraction mode would simply stop
	// engaging and every line would quietly fall back to raw values. Annotating the
	// variable does NOT close that: `$derived` infers its own generic first, which
	// costs the literal the freshness excess-property checking needs. Annotating the
	// callback's return keeps the literal fresh against `ComparisonChartSeries`, so
	// a rename on the chart side becomes a compiler error here instead of a chart
	// that quietly stops normalising.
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

	/** One member's numbers, said plainly and IN THEIR OWN UNIT. `typical` is the
	 *  median of their POSITIVE days, so a 0 there means "nothing to say" and must
	 *  never be printed as "0 on an ordinary day". The unit is `memberUnit`'s
	 *  answer rather than the comparison's label, for the same reason the Today
	 *  rows use it: three litres printed as three cups is a false sentence in the
	 *  product's own voice, and these are the same numbers said a longer way. */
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

	// ── Owner: rename, re-emoji, re-unit, move or REMOVE the shared goal ───────
	//
	// `EditComparisonForm` and the merge it is sent as both live in
	// `comparison-forms.ts`, beside the create form's schema — they are the same
	// fields twice, and a form that validates one way while its sibling validates
	// another is how two surfaces for one thing drift apart. What a save MEANS
	// (absent leaves, `null` clears, `0` is a goal of zero) is argued there too,
	// where it can be tested.
	let editOpen = $state(false);

	function editSeed() {
		return {
			name: comparison?.name ?? '',
			unit: comparison?.unit ?? '',
			// `undefined` is this field's one spelling of "there isn't one", both
			// for a comparison that never had a goal and for a box the steward has
			// just emptied. It used to be `null` on the way in and `undefined` on
			// the way out, which left "Clear the default" offering to clear a field
			// that was already clear.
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
		// A form that remembers an abandoned draft offers it back as if it were a
		// decision, so every opening starts from what is actually stored.
		resetEdit({ data: editSeed() });
		editOpen = true;
	}

	// ── Owner: invite more of the circle in ────────────────────────────────────
	let inviteOpen = $state(false);
	let inviting = $state(false);
	let candidates = $state<PublicUser[] | undefined>(undefined);
	let chosen = $state<string[]>([]);
	/** What the people being invited join as. One kind per invitation, because an
	 *  invitation is one act; invite twice to add some of each. */
	let inviteKind = $state('in');
	const inviteAs = $derived<ComparisonMemberKind>(
		inviteKind === 'watch' ? 'watcher' : 'participant'
	);

	/**
	 * The list stops at the ceiling one invitation may name (`INVITE_MAX`, read
	 * off the request in `comparison-forms.ts`). `userIds` is `.min(1).max(50)`:
	 * the minimum is kept by the Send button, and the maximum was kept nowhere,
	 * so in a circle with more than fifty uninvited members a steward could tick
	 * fifty-one and meet a plain refusal.
	 *
	 * It gets a bounded list rather than a form harness, and that is a judgement
	 * about where the answer belongs. Nothing in this modal is typed: the ids
	 * come from the candidate list and the kind comes from a two-item control, so
	 * the only invalid thing here is a COUNT, and a count has no input under
	 * which a field error could sit. Putting the ceiling on the checkboxes says
	 * it at the moment somebody is choosing, which is the only moment they are
	 * looking — and it is not silent repair, because nothing they picked is
	 * discarded or altered; the list simply stops, in the sentence below, and
	 * says what to do about it.
	 *
	 * `undefined` means no ceiling is known, and is read as no ceiling: a page
	 * that could not reflect the number lets the server do the refusing rather
	 * than inventing a limit of its own.
	 */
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

	// ── Answering an offer, when this page is where you met it ─────────────────
	//
	// Which form to render is decided BEFORE it renders, from the kind on the
	// viewer's own pending row: somebody invited to watch has nothing of theirs
	// to name, and a tracker picker is a question they cannot answer.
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

	// ── Everyone: change your own series, or step out ──────────────────────────
	let rebindOpen = $state(false);
	let rebinding = $state(false);
	let leaveOpen = $state(false);
	let deleteOpen = $state(false);

	/** Binding is one act with two moments: swapping the tracker you already put
	 *  in, and — for a watcher — putting one in for the first time, which makes
	 *  them a participant from that instant with no promotion step. */
	async function rebind(trackerId: string) {
		// Captured BEFORE the await: the store absorbs the answer, so by the time
		// this resolves the viewer is already a participant and the state that
		// decides which sentence to say has moved on.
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
			<!-- The SHARED metric, so the shared unit is the right label here — this
			     is the one number that belongs to the comparison rather than to a
			     person. It is a default, and the sentence says so: anybody whose own
			     tracker sets a goal is measured against theirs, in their own unit. -->
			<p class="text-sm text-muted-foreground">
				A shared goal of {withUnit(comparison.target, comparison.unit)} a day — where somebody's own tracker
				sets one, theirs counts.
			</p>
		{/if}

		{#if pending}
			<!-- You met this one before answering it. Which form appears is decided by
			     what you were invited AS, read off your own pending row — putting a
			     tracker picker in front of somebody invited to watch asks a question
			     they have no answer to, and the server would refuse it anyway. -->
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
			<!-- Today: everyone, right now. In the order the server sent them, never
			     sorted by value, and every bar against its own person's criterion —
			     their resolved goal, or an ordinary day among the people counting in
			     their unit (a goal of zero falls through to that, because every day
			     already clears it). The denominators are personal because they have
			     to be: one imposed number would print somebody's litres against the
			     group's twelve cups. What keeps this a scale and not a ranking is the
			     shared GEOMETRY — a fixed headroom puts every reference at the same
			     place on every track, so the row still means "how far through your
			     own day are you" and never "who is ahead". Scaling a row to whoever
			     logged most is the thing that would flip it. -->
			<section class="mt-4 space-y-2.5">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Today</h2>
				<ComparisonToday {comparison} {currentUserId}>
					{#snippet mineAction()}
						{#if watchingOnly}
							<!-- The one direction that moves. There is deliberately no control
							     for the reverse: everybody else agreed to an arrangement with a
							     known set of people contributing, and quietly stopping while
							     carrying on reading changes that for all of them. Leaving is
							     the honest exit, and it is right below.
							     The compact CARD carries this same offer, because that is where
							     most people meet a comparison and this should never be a tap
							     deeper than the thing it changes. Same words, same modal copy,
							     same toast — keep the two in step. -->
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

			<!-- Looking back: the chart, with room to read a trend, and the numbers
			     underneath it that a chart cannot print. -->
			<section class="mt-7 space-y-3">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Looking back
				</h2>

				<SegmentedControl
					bind:value={days}
					onValueChange={(v) => {
						// Deselecting is allowed by the control and means nothing here:
						// there is no fourth window. Without this, tapping the lit chip
						// empties the value, `windowDays` falls back to 30, and the chart
						// silently changes window with no chip lit to say which one it is.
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
					<!-- The label names who is actually PLOTTED, which is the people
					     contributing a series — a watcher has none, so "everyone watching"
					     named precisely the members absent from this chart, and a screen
					     reader got the membership exactly inverted. "Putting one in" is the
					     phrase the rest of the feature already uses for contributing. The
					     member list right below is where every member appears, watchers
					     included, and it says so in its own words. -->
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
					<!-- Ordered ahead of the skeleton on purpose: both states read
					     `undefined` off `res`, and the skeleton is only honest while
					     something is still on its way. -->
					<SeriesTrouble comparisonId={id} what={`the last ${windowDays} days`} />
				{:else if res === undefined}
					<div class="h-56 animate-pulse rounded-xl bg-muted"></div>
				{/if}

				<!-- Everyone in it, in the order the server sent them. Never sorted. -->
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

		<!-- A component renders only when it has something to do: a viewer who has
		     not answered yet manages nothing and has nothing to step out of, so this
		     is not an empty toolbar under their invitation. -->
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
				<!-- Leaving is always one tap away, and it never asks why — including for
				     an HEIR steward, who can edit this one but never asked to look after
				     it. `canStepOut` reads `owner`, which is legitimate here and nowhere
				     else on this page: the server refuses the exit to the CREATOR alone
				     (they delete instead), and that field is exactly who the creator is.
				     Management stays gated on the viewer's own role, which is stewardship
				     and a different fact. The predicate is shared with the
				     watching-together page, which had the same rule and no gate at all. -->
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
	<!-- Owner edit — an input surface, so a ResponsiveModal, never a bare Dialog.
	     The same fields as the create form in `start-comparison-modal.svelte`, in
	     the same words: they are one form met twice, and any wording that lands on
	     one belongs on the other. -->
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
							<!-- No `maxlength` on any free-text field here, for the reason
							     spelled out on the create form's name input: a hard stop is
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
							     spells "no shared default", on the way in and on the way out
							     alike. Nothing else is normalised — a typed negative reaches
							     the validator and comes back as a field error, because
							     clamping it to 0 would silently swap it for a goal OF zero,
							     which is a real and different statement. -->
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
			<!-- What clearing this actually removes is the DEFAULT, and this form must
			     not promise more. A member measured against a goal on their own
			     tracker keeps it and keeps their "8 of 12" — a goal somebody set for
			     themselves is not a thing another member gets to delete — so in a
			     group where everyone has one, clearing this changes nothing anybody
			     can see. "Removes the goal line" was the sentence to avoid. -->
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

	<!-- Invite more of the circle (owner, circle scope) -->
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
					<!-- Said where the choosing happens, and said as a next step rather
					     than a refusal: nothing already ticked is touched, and the rest
					     of the circle is one more invitation away.
					     `role="status"` because for somebody who cannot see the rows dim,
					     this sentence is the ONLY cue: the unticked checkboxes go
					     disabled at the same moment, which takes them out of the tab
					     order, so without an announcement the list simply stops answering
					     and never says why. -->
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

	<!-- One modal for both moments, because binding is one act: swapping the
	     tracker you already put in, and putting one in for the first time.
	     What binding SHARES is said by the picker, once, under the list — see
	     tracker-pick-list.svelte. These describe the moment only; the sentence
	     that used to live here ("only this tracker's daily numbers are shared")
	     stopped being true when a tracker's unit and target started travelling
	     with them. -->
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

	<!-- Answering an offer that was to take part. A watcher's answer has no
	     tracker in it and is the button on the page itself. -->
	<BindTrackerModal
		bind:open={acceptOpen}
		title={`Join “${comparison.name}”`}
		description="You can change it later, or step out any time."
		confirmLabel="I'm in"
		busy={accepting}
		onPick={(trackerId) => void acceptWith(trackerId)}
	/>

	<!-- Stepping out is always right here, and it never asks why. -->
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
