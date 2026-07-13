<script lang="ts">
	import {
		Sparkles,
		RefreshCw,
		CircleSlash,
		RotateCcw,
		Undo2,
		ShieldAlert,
		Clock,
		Ban,
		ArrowLeftRight,
		Replace,
		Gift,
		WandSparkles,
		UserCog,
		FlaskConical,
		StickyNote,
		CircleX,
		LoaderCircle
	} from '@lucide/svelte';
	import type { LucideIcon } from '@lucide/svelte';
	import { tick } from 'svelte';
	import { Badge } from '@pendi/ui/badge';
	import { adminApi, AdminApiError, type UserTimelineEntry } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import { fmtDate, relTime } from '$lib/format';

	let {
		userId,
		reloadKey = 0
	}: {
		/** User id (or email — the timeline endpoint resolves both). */
		userId: string;
		/** Bump to force a first-page refetch after a host mutation. */
		reloadKey?: number;
	} = $props();

	let entries = $state<UserTimelineEntry[]>([]);
	let nextBefore = $state<string | undefined>(undefined);
	let loading = $state(false);
	let loadingMore = $state(false);
	let error = $state<string | null>(null);
	// The height-capped scroll box + the bottom sentinel the observer watches.
	let scroller = $state<HTMLElement>();
	let sentinel = $state<HTMLElement>();
	// One in-flight guard shared by the observer and the prefill loop, so a burst
	// of intersection callbacks can never fire overlapping page fetches.
	let busy = false;

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	// First page refetch on: user switch, host mutation (reloadKey), or any live
	// billing bump — so the feed live-appends a fresh webhook/admin action.
	$effect(() => {
		void userId;
		void reloadKey;
		void live.subscribers;
		void loadFirst();
	});

	async function loadFirst() {
		if (!userId) return;
		loading = true;
		error = null;
		try {
			const res = await adminApi.userTimeline(userId, { limit: 30 });
			entries = res.entries;
			nextBefore = res.nextBefore;
			await tick();
			scroller?.scrollTo({ top: 0 });
			void topUp();
		} catch (e) {
			error = errMsg(e);
			entries = [];
			nextBefore = undefined;
		} finally {
			loading = false;
		}
	}

	/** Fetch one older page. Returns false when there was nothing to fetch or the
	 *  fetch failed (paging stops on a hard error so the loop can't spin). */
	async function loadMoreOnce(): Promise<boolean> {
		if (busy || !userId || !nextBefore) return false;
		busy = true;
		loadingMore = true;
		try {
			const res = await adminApi.userTimeline(userId, { limit: 30, before: nextBefore });
			entries = [...entries, ...res.entries];
			nextBefore = res.nextBefore;
			return true;
		} catch (e) {
			error = errMsg(e);
			nextBefore = undefined;
			return false;
		} finally {
			loadingMore = false;
			busy = false;
		}
	}

	// Keep pulling pages until the list overflows its box, so a short first page
	// still fills the scroller and the sentinel gets room to work (the
	// "prefill-until-scrollable" fix). Bounded so a thin box or error can't spin.
	async function topUp(): Promise<void> {
		let guard = 0;
		while (
			nextBefore &&
			scroller &&
			scroller.scrollHeight <= scroller.clientHeight + 4 &&
			guard < 20
		) {
			if (!(await loadMoreOnce())) break;
			await tick();
			guard++;
		}
	}

	// Infinite scroll: the sentinel near the list bottom pulls the next page as it
	// approaches view (rootMargin prefetches ~200px early), then tops up until the
	// box overflows again. Re-attaches whenever the scroller/sentinel (re)mount.
	$effect(() => {
		const root = scroller;
		const target = sentinel;
		if (!root || !target) return;
		const obs = new IntersectionObserver(
			async (obsEntries) => {
				if (!obsEntries.some((x) => x.isIntersecting)) return;
				if (await loadMoreOnce()) {
					await tick();
					await topUp();
				}
			},
			{ root, rootMargin: '0px 0px 200px 0px' }
		);
		obs.observe(target);
		void tick().then(() => topUp());
		return () => obs.disconnect();
	});

	type Tone = 'good' | 'bad' | 'warn' | 'info' | 'muted';
	type Look = { icon: LucideIcon; label: string; tone: Tone };

	// Concept → presentation. Provider-agnostic: the row carries `provider`; this
	// only maps the normalized event/admin TYPE to an icon + tone.
	const LOOKS: Record<string, Look> = {
		// billing_timeline event types
		purchase: { icon: Sparkles, label: 'Purchase', tone: 'good' },
		renewal: { icon: RefreshCw, label: 'Renewal', tone: 'info' },
		cancel: { icon: CircleSlash, label: 'Cancellation scheduled', tone: 'warn' },
		uncancel: { icon: RotateCcw, label: 'Cancellation reversed', tone: 'good' },
		refund: { icon: Undo2, label: 'Refund', tone: 'bad' },
		dispute: { icon: ShieldAlert, label: 'Dispute / chargeback', tone: 'bad' },
		grace: { icon: Clock, label: 'Grace / billing retry', tone: 'warn' },
		expire: { icon: CircleX, label: 'Expired', tone: 'muted' },
		transfer: { icon: ArrowLeftRight, label: 'Transferred', tone: 'info' },
		product_change: { icon: Replace, label: 'Plan change', tone: 'info' },
		comp_grant: { icon: Gift, label: 'Comp granted', tone: 'good' },
		comp_revoke: { icon: Gift, label: 'Comp revoked', tone: 'bad' },
		reconciled: { icon: WandSparkles, label: 'Reconciled', tone: 'muted' },
		// admin action labels (audit log)
		disable_ai: { icon: Ban, label: 'AI disabled', tone: 'bad' },
		cancel_immediate: { icon: CircleSlash, label: 'Canceled (immediate)', tone: 'warn' },
		cancel_period_end: { icon: CircleSlash, label: 'Canceled (period end)', tone: 'warn' },
		reset_trial: { icon: RotateCcw, label: 'Trial reset', tone: 'info' },
		sandbox_allow: { icon: FlaskConical, label: 'Sandbox allowed', tone: 'info' },
		sandbox_revoke: { icon: FlaskConical, label: 'Sandbox revoked', tone: 'muted' },
		note: { icon: StickyNote, label: 'Support note', tone: 'muted' },
		create: { icon: UserCog, label: 'Record created', tone: 'muted' },
		update: { icon: UserCog, label: 'Record updated', tone: 'muted' }
	};

	function titleCase(s: string): string {
		return s
			.replace(/[_-]+/g, ' ')
			.replace(/\b\w/g, (c) => c.toUpperCase())
			.trim();
	}

	function lookFor(e: UserTimelineEntry): Look {
		if (LOOKS[e.type]) return LOOKS[e.type];
		// resync_dodo / resync_rc and any future admin label → humanize.
		if (e.type.startsWith('resync'))
			return { icon: RefreshCw, label: titleCase(e.type), tone: 'info' };
		if (e.type === 'block' || e.type.startsWith('block'))
			return { icon: ShieldAlert, label: 'Blocked for abuse', tone: 'bad' };
		if (e.type === 'unblock') return { icon: RotateCcw, label: 'Unblocked', tone: 'good' };
		return {
			icon: e.source === 'admin' ? UserCog : Sparkles,
			label: titleCase(e.type),
			tone: 'muted'
		};
	}

	const TONE_RING: Record<Tone, string> = {
		good: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
		bad: 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
		warn: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
		info: 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400',
		muted: 'border-border bg-muted/50 text-muted-foreground'
	};

	const PROVIDER_LABEL: Record<string, string> = {
		dodo: 'Dodo',
		rc: 'RevenueCat',
		comp: 'Comp'
	};
	const STORE_LABEL: Record<string, string> = {
		app_store: 'App Store',
		play_store: 'Play Store',
		web: 'Web'
	};

	function fmtAmount(amount?: number, currency?: string): string | null {
		if (amount == null) return null;
		const value = amount / 100;
		const cur = (currency || 'USD').toUpperCase();
		try {
			return value.toLocaleString(undefined, { style: 'currency', currency: cur });
		} catch {
			return `${value.toFixed(2)} ${cur}`;
		}
	}
</script>

<div class="space-y-3">
	{#if loading && entries.length === 0}
		<div class="flex items-center gap-2 text-xs text-muted-foreground">
			<LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
			<span>Loading history…</span>
		</div>
	{:else if error && entries.length === 0}
		<div
			class="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs"
		>
			<ShieldAlert class="mt-0.5 size-3.5 shrink-0 text-red-600" />
			<span>{error}</span>
		</div>
	{:else if entries.length === 0}
		<p
			class="rounded-lg border border-dashed bg-muted/30 px-3 py-6 text-center text-xs text-muted-foreground"
		>
			No billing history recorded yet. New purchases, renewals, refunds, and admin actions will
			appear here as they happen.
		</p>
	{:else}
		<div bind:this={scroller} class="max-h-[26rem] overflow-y-auto overscroll-contain pr-1">
			<ol class="relative">
				{#each entries as e, i (e.id)}
					{@const look = lookFor(e)}
					{@const amount = fmtAmount(e.amount, e.currency)}
					<li class="relative flex gap-3 pb-4">
						<!-- rail: connector line + icon chip -->
						{#if i < entries.length - 1}
							<span class="absolute top-8 -bottom-0 left-[15px] w-px bg-border" aria-hidden="true"
							></span>
						{/if}
						<div
							class="relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border {TONE_RING[
								look.tone
							]}"
						>
							<look.icon class="size-4" />
						</div>
						<!-- content -->
						<div class="min-w-0 flex-1 space-y-1">
							<div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
								<p class="text-sm font-medium">{look.label}</p>
								<time
									class="shrink-0 text-xs text-muted-foreground"
									title={fmtDate(e.at)}
									datetime={e.at}>{relTime(e.at)}</time
								>
							</div>
							<div class="flex flex-wrap items-center gap-1.5">
								{#if e.provider}
									<Badge variant="outline" class="font-normal">
										{PROVIDER_LABEL[e.provider] ?? e.provider}
									</Badge>
								{/if}
								{#if e.store}
									<Badge variant="outline" class="font-normal">
										{STORE_LABEL[e.store] ?? titleCase(e.store)}
									</Badge>
								{/if}
								{#if e.environment === 'sandbox'}
									<Badge
										class="border-amber-500/40 bg-amber-500/15 font-normal text-amber-700 dark:text-amber-400"
									>
										Sandbox
									</Badge>
								{/if}
								{#if amount}
									<Badge variant="secondary" class="font-medium tabular-nums">{amount}</Badge>
								{/if}
								{#if e.status}
									<span class="text-xs text-muted-foreground">{e.status}</span>
								{/if}
							</div>
							{#if e.note}
								<p class="text-xs text-muted-foreground">{e.note}</p>
							{/if}
							<div
								class="flex flex-wrap items-center gap-x-2 text-[0.7rem] text-muted-foreground/80"
							>
								<span class="tracking-wide uppercase">{e.origin}</span>
								{#if e.adminEmail}
									<span>· {e.adminEmail}</span>
								{/if}
								{#if e.fromStatus && e.status && e.fromStatus !== e.status}
									<span>· {e.fromStatus} → {e.status}</span>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ol>
			<!-- sentinel: pulls the next page as it approaches view -->
			<div bind:this={sentinel} class="h-px" aria-hidden="true"></div>
			{#if loadingMore}
				<div
					class="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground"
				>
					<LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
					<span>Loading more…</span>
				</div>
			{/if}
		</div>
	{/if}
</div>
