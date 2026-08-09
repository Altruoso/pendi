<script lang="ts">
	// One comparison, with room: the chart at a size you can actually read, a
	// window control, and everyone in it with their real numbers.
	//
	// The one rule this page exists to keep: nobody is ranked. Members render in
	// the order the server sent them — never sorted by total — and a person who
	// logs more than the others is described exactly that way, once, with their
	// number, and never with a badge. The wire carries `aboveAxis` and carries no
	// low-side flag on purpose; nothing here invents one.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import type {
		Circle,
		ComparisonMemberSeries,
		PublicUser,
		UpdateComparisonRequest
	} from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Checkbox } from '@pendi/ui/checkbox';
	import Loader from '@pendi/ui/loader';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import ComparisonChart from '@pendi/ui/comparison-chart';
	import { LogOut, Pencil, Trash2, UserPlus, Repeat } from '@lucide/svelte';
	import { parseDate } from '@internationalized/date';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { isOwnedBy, seriesColors, viewerRow } from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BackButton from '$lib/components/back-button.svelte';
	import BindTrackerModal from '$lib/components/comparisons/bind-tracker-modal.svelte';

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
	const res = $derived(
		view === 'ready' && comparison ? comparisons.series(id, from, to) : undefined
	);

	// Stewardship, not authorship: `isOwnedBy` reads the viewer's own member row,
	// because `comparison.owner` is the historical creator and may name somebody who
	// has since left. Named for what it gates so it cannot drift back.
	const canManage = $derived(!!comparison && isOwnedBy(comparison, currentUserId));
	const mine = $derived(comparison ? viewerRow(comparison, currentUserId) : undefined);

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

	const chartSeries = $derived(
		(res?.series ?? []).map((s) => ({
			userId: s.userId,
			label: labelFor(s.userId),
			color: colors[s.userId],
			counts: s.counts,
			typical: s.typical,
			total: s.total,
			aboveAxis: s.aboveAxis
		}))
	);

	const seriesFor = (userId: string): ComparisonMemberSeries | undefined =>
		res?.series.find((s) => s.userId === userId);

	const withUnit = (n: number) => `${n}${comparison?.unit ? ` ${comparison.unit}` : ''}`;

	/** One member's numbers, said plainly. `typical` is the median of their
	 *  POSITIVE days, so a 0 there means "nothing to say" and must never be
	 *  printed as "0 on an ordinary day". */
	function memberLine(userId: string): string {
		const s = seriesFor(userId);
		if (!s) return '';
		if (s.total === 0) return `Nothing logged these ${windowDays} days.`;
		return `${withUnit(s.typical)} on an ordinary day · ${withUnit(s.total)} in ${windowDays} days`;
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
	let editOpen = $state(false);
	let editName = $state('');
	let editUnit = $state('');
	let editEmoji = $state<string | undefined>(undefined);
	let editGoal = $state<number | null>(null);
	let savingEdit = $state(false);

	function openEdit() {
		if (!comparison) return;
		editName = comparison.name;
		editUnit = comparison.unit ?? '';
		editEmoji = comparison.emoji;
		editGoal = comparison.target ?? null;
		editOpen = true;
	}

	async function saveEdit() {
		if (!comparison || !editName.trim()) return;
		savingEdit = true;
		try {
			// Absent leaves the stored value alone and `null` CLEARS it, so an
			// emptied field has to send null explicitly — otherwise a group that
			// decides to stop measuring itself against a number is stuck with it.
			// `0` is never the eraser: it is a goal of zero, and it is kept as one.
			const patch: UpdateComparisonRequest = {
				name: editName.trim(),
				unit: editUnit.trim() || null,
				emoji: editEmoji || null,
				target: editGoal === null || !Number.isFinite(editGoal) ? null : Math.max(0, editGoal)
			};
			await comparisons.update(id, patch);
			editOpen = false;
		} catch {
			toast.error("Couldn't save that just now.");
		} finally {
			savingEdit = false;
		}
	}

	// ── Owner: invite more of the circle in ────────────────────────────────────
	let inviteOpen = $state(false);
	let inviting = $state(false);
	let candidates = $state<PublicUser[] | undefined>(undefined);
	let chosen = $state<string[]>([]);

	async function openInvite() {
		if (!comparison?.audienceId) return;
		inviteOpen = true;
		chosen = [];
		candidates = undefined;
		const circle = await api.getCircle(comparison.audienceId).catch((): Circle | null => null);
		const already = new Set(comparison.members.map((m) => m.user.id));
		candidates = (circle?.members ?? []).map((m) => m.user).filter((u) => !already.has(u.id));
	}

	async function sendInvites() {
		if (!chosen.length) return;
		inviting = true;
		try {
			await comparisons.invite(id, { userIds: chosen });
			toast.success(chosen.length === 1 ? 'Offer sent.' : `${chosen.length} offers sent.`);
			inviteOpen = false;
		} catch {
			toast.error("Couldn't send those just now.");
		} finally {
			inviting = false;
		}
	}

	// ── Everyone: change your own series, or step out ──────────────────────────
	let rebindOpen = $state(false);
	let rebinding = $state(false);
	let leaveOpen = $state(false);
	let deleteOpen = $state(false);

	async function rebind(trackerId: string) {
		rebinding = true;
		try {
			await comparisons.bind(id, { trackerId });
			rebindOpen = false;
			toast.success('Tracker set.');
		} catch {
			toast.error("Couldn't change that just now.");
		} finally {
			rebinding = false;
		}
	}

	async function leave() {
		try {
			await comparisons.leave(id);
			void goto(resolve('/social'), { replaceState: true });
		} catch {
			toast.error("Couldn't step out just now.");
		}
	}

	async function removeIt() {
		try {
			await comparisons.remove(id);
			void goto(resolve('/social'), { replaceState: true });
		} catch {
			toast.error("Couldn't delete that just now.");
		}
	}
</script>

<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<BackButton fallback="/social" label="Back" hierarchical class="size-9 min-h-9 min-w-9" />
		<h1 class="flex min-w-0 items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<span class="shrink-0">{comparison?.emoji ?? '📊'}</span>
			<span class="truncate">{comparison?.name ?? 'Watching together'}</span>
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
		<section class="space-y-3">
			{#if comparison.target !== undefined}
				<p class="text-sm text-muted-foreground">
					A shared goal of {withUnit(comparison.target)} a day.
				</p>
			{/if}

			<SegmentedControl
				bind:value={days}
				items={[
					{ value: '7', label: '7 days' },
					{ value: '30', label: '30 days' },
					{ value: '90', label: '90 days' }
				]}
				size="sm"
				aria-label="How far back to look"
			/>

			{#if res === undefined}
				<div class="h-56 animate-pulse rounded-xl bg-muted"></div>
			{:else if res}
				<ComparisonChart
					series={chartSeries}
					band={res.band}
					outlierPoints={res.outlierPoints}
					from={res.from}
					to={res.to}
					unit={comparison.unit}
					target={comparison.target}
					ariaLabel={`${comparison.name} per day for everyone watching, last ${windowDays} days`}
					class="h-56"
				/>
			{/if}
		</section>

		<!-- Everyone in it, in the order the server sent them. Never sorted. -->
		<section class="mt-6 space-y-2">
			<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Watching</h2>
			<div class="space-y-1.5">
				{#each comparison.members as m (m.user.id)}
					<div class="flex items-center gap-3 rounded-lg border p-2.5">
						<AvatarChip user={m.user} class="size-8" />
						<div class="min-w-0 flex-1">
							<p class="flex items-center gap-1.5 truncate text-sm font-medium">
								<span
									class="size-2 shrink-0 rounded-full"
									style="background: {colors[m.user.id]}"
									aria-hidden="true"
								></span>
								<span class="truncate">{nameOf(m.user)}</span>
							</p>
							<p class="truncate text-xs text-muted-foreground">
								{#if m.status === 'pending'}
									Not in yet
								{:else if !m.hasBound}
									Hasn't picked a tracker yet
								{:else if res === undefined}
									&nbsp;
								{:else}
									{memberLine(m.user.id)}
								{/if}
							</p>
						</div>
						{#if m.user.id === currentUserId && m.status === 'accepted'}
							<Button
								size="sm"
								variant="ghost"
								class="shrink-0 gap-1.5 text-muted-foreground"
								onclick={() => (rebindOpen = true)}
							>
								<Repeat class="size-3.5" /> Change
							</Button>
						{/if}
					</div>
				{/each}
			</div>
		</section>

		<section class="mt-6 flex flex-col items-start gap-1">
			{#if canManage}
				<Button variant="ghost" class="gap-1.5" onclick={openEdit}>
					<Pencil class="size-4" /> Edit what you're watching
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
			{:else if mine}
				<Button
					variant="ghost"
					class="gap-1.5 text-muted-foreground"
					onclick={() => (leaveOpen = true)}
				>
					<LogOut class="size-4" /> Stop watching this
				</Button>
			{/if}
		</section>
	{/if}
</main>

{#if comparison}
	<!-- Owner edit — an input surface, so a ResponsiveModal, never a bare Dialog. -->
	<ResponsiveModal
		bind:open={editOpen}
		title="Edit what you're watching"
		description="Everyone sees this name, unit and goal — your own tracker keeps its own."
		class="sm:max-w-md"
	>
		<div class="space-y-4">
			<div class="space-y-1.5">
				<Label for="cmp-edit-name" class="text-xs">What you're watching</Label>
				<div class="flex gap-2">
					<EmojiPicker
						value={editEmoji}
						onSelect={(e) => (editEmoji = e)}
						title="Pick an emoji for this"
					/>
					<Input id="cmp-edit-name" bind:value={editName} maxlength={80} />
				</div>
			</div>
			<div class="grid grid-cols-2 gap-2">
				<div class="space-y-1.5">
					<Label for="cmp-edit-unit" class="text-xs">Unit</Label>
					<Input id="cmp-edit-unit" bind:value={editUnit} maxlength={24} placeholder="glasses" />
				</div>
				<div class="space-y-1.5">
					<Label for="cmp-edit-goal" class="text-xs">Shared daily goal</Label>
					<Input
						id="cmp-edit-goal"
						type="number"
						min="0"
						step="any"
						bind:value={editGoal}
						placeholder="—"
					/>
				</div>
			</div>
			<div class="flex items-center justify-between gap-2">
				<p class="text-xs text-muted-foreground">
					Empty means the group is simply watching, with nothing to fall short of.
				</p>
				{#if editGoal !== null}
					<Button
						size="sm"
						variant="ghost"
						class="shrink-0 text-muted-foreground"
						onclick={() => (editGoal = null)}
					>
						Remove goal
					</Button>
				{/if}
			</div>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (editOpen = false)} disabled={savingEdit}>
					Cancel
				</Button>
				<Button disabled={savingEdit || !editName.trim()} onclick={saveEdit}>
					{savingEdit ? 'Saving…' : 'Save'}
				</Button>
			</div>
		</div>
	</ResponsiveModal>

	<!-- Invite more of the circle (owner, circle scope) -->
	<ResponsiveModal
		bind:open={inviteOpen}
		title="Invite more of the circle"
		description="They each pick one of their own trackers to put in."
		class="sm:max-w-md"
	>
		<div class="space-y-3">
			{#if candidates === undefined}
				<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
			{:else if candidates.length}
				<div class="max-h-56 space-y-1.5 overflow-y-auto scroll-fade-y [--scroll-fade:8px]">
					{#each candidates as u (u.id)}
						<label
							class="flex cursor-pointer items-center gap-2.5 rounded-lg border p-2.5 hover:bg-muted/60"
						>
							<Checkbox
								checked={chosen.includes(u.id)}
								onCheckedChange={(v) =>
									(chosen = v ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))}
							/>
							<AvatarChip user={u} class="size-7" />
							<span class="min-w-0 flex-1 truncate text-sm">{u.name}</span>
						</label>
					{/each}
				</div>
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

	<BindTrackerModal
		bind:open={rebindOpen}
		title={`Your tracker for “${comparison.name}”`}
		description="Only this tracker's daily numbers are shared. Change it whenever you like."
		initialTrackerId={mine?.trackerId}
		busy={rebinding}
		onPick={rebind}
	/>

	<!-- Stepping out is always right here, and it never asks why. -->
	<ConfirmDialog
		bind:open={leaveOpen}
		title={`Stop watching ${comparison.name}?`}
		description="Your days stop being shared here. Someone can offer it again any time."
		confirmLabel="Stop watching"
		cancelLabel="Keep watching"
		onConfirm={() => void leave()}
	/>

	<ConfirmDialog
		bind:open={deleteOpen}
		destructive
		title={`End ${comparison.name} for everyone?`}
		description="It disappears for everyone watching. Nobody's own tracker is touched."
		confirmLabel="End it"
		cancelLabel="Keep it"
		onConfirm={() => void removeIt()}
	/>
{/if}
