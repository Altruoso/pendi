<script lang="ts">
	// The rich account menu — ONE adaptive surface shared by every nav chrome: the
	// bottom NavPill, the native UITabBar accessory, and the desktop sidebar's
	// nav-user button, whichever is mounted, all through `bind:open`. Keeping the
	// body, the native rows and the handlers here is what holds the desktop sidebar
	// at permanent parity with mobile — there is no second copy to drift from.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import {
		Activity,
		AlarmClock,
		ChevronRight,
		HeartPulse,
		ListChecks,
		FolderKanban,
		Moon,
		Settings,
		Sparkles,
		Sunrise,
		RefreshCw,
		LogOut,
		Newspaper
	} from '@lucide/svelte';
	import type { HealthInsight, OnboardingProfile } from '@pendi/types';
	import * as Avatar from '@pendi/ui/avatar';
	import { Button } from '@pendi/ui/button';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { fetchAvatarUrl, initialsFromName } from '$lib/avatar.js';
	import { avatarSignal } from '$lib/avatar-signal.svelte.js';
	import { health } from '$lib/health.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import type { NativeSheetRow } from '$lib/native-nav.js';
	import ResponsiveModal from '@pendi/ui/responsive-modal';

	// `avatarUrl` and `reminderCount` are loaded here and surfaced BACK, so each nav's
	// trigger shows the same photo and badge without re-fetching. `avatarData` is the
	// native accessory's pre-decoded bitmap, passed in by the NavPill.
	let {
		open = $bindable(false),
		avatarUrl = $bindable<string | null>(null),
		reminderCount = $bindable(0),
		avatarData = null
	}: {
		open?: boolean;
		avatarUrl?: string | null;
		reminderCount?: number;
		avatarData?: string | null;
	} = $props();

	let confirmOpen = $state(false);
	let busy = $state(false);
	// On-device "logging out" only parks the local profile and deletes nothing, so
	// the row reads "Switch profile" there rather than a destructive "Log out".
	const onDevice = runtime.mode() === 'on-device';
	// "Recreate schedule" rebuilds the standing schedule FROM the saved profile, so
	// before onboarding writes one there is nothing to rebuild. Starts false, so a
	// destructive action is never offered before a profile is confirmed.
	let hasProfile = $state(false);

	const initials = $derived(initialsFromName(auth.user?.name));

	async function loadAvatar() {
		try {
			avatarUrl = await fetchAvatarUrl();
		} catch {
			avatarUrl = null;
		}
	}
	onMount(loadAvatar);
	$effect(() => {
		if (open) void loadAvatar();
	});
	$effect(() => {
		const v = avatarSignal.version;
		if (!v) return;
		void loadAvatar();
	});

	async function refreshProfilePresence() {
		try {
			hasProfile = !!(await loadProfile());
		} catch {
			// A blip leaves the previous answer alone rather than hiding a valid row.
		}
	}
	onMount(refreshProfilePresence);
	$effect(() => {
		if (open) void refreshProfilePresence();
	});

	async function loadReminderCount() {
		try {
			const rs = await api.getReminders();
			reminderCount = rs.filter((r) => r.status === 'sent').length;
		} catch {
			/* non-critical — logged out / standalone has no reminders */
		}
	}
	$effect(() => {
		// On-device reminders live in the embedded db and count too; only a truly
		// signed-out remote session has nothing to show.
		if (!isLoggedInOrLocal()) {
			reminderCount = 0;
			return;
		}
		void loadReminderCount();
		const id = setInterval(() => void loadReminderCount(), 90_000);
		return () => clearInterval(id);
	});

	// The same menu as native sheet rows, mapping 1:1 to the web `accountMenu` body
	// below — the two must stay in step. Reactive, so the sheet re-presents when the
	// avatar, the reminder count or the health status changes.
	const accountRows = $derived.by<NativeSheetRow[]>(() => {
		const rows: NativeSheetRow[] = [
			{
				id: 'header',
				label: auth.user?.name || 'Your account',
				detail: auth.user?.email || undefined,
				image: avatarData ?? undefined,
				sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
				header: true
			},
			{
				id: 'todos',
				label: 'To-dos',
				sfSymbol: 'checklist',
				badge: reminderCount ? String(reminderCount) : undefined
			},
			{ id: 'reader', label: 'Reader', sfSymbol: 'newspaper' },
			{ id: 'projects', label: 'Projects', sfSymbol: 'folder' }
		];
		if (health.visible) {
			if (health.status === 'available')
				rows.push({
					id: 'health-connect',
					label: 'Connect health data',
					detail: 'Shape days around your sleep',
					sfSymbol: 'heart'
				});
			else if (health.status === 'setup-required')
				rows.push({
					id: 'health-setup',
					label: 'Set up health data',
					detail: 'Health Connect needs a quick step',
					sfSymbol: 'heart'
				});
			else if (health.status === 'connected')
				rows.push({ id: 'health', label: 'Health details', sfSymbol: 'heart' });
		}
		rows.push({ id: 'settings', label: 'Settings', sfSymbol: 'gearshape' });
		if (hasProfile)
			rows.push({ id: 'recreate', label: 'Recreate schedule', sfSymbol: 'arrow.clockwise' });
		rows.push(
			onDevice
				? {
						id: 'logout',
						label: 'Switch profile',
						detail: 'Your data stays here. Come back anytime.',
						sfSymbol: 'rectangle.portrait.and.arrow.right'
					}
				: {
						id: 'logout',
						label: 'Log out',
						sfSymbol: 'rectangle.portrait.and.arrow.right',
						destructive: true
					}
		);
		return rows;
	});

	// A secondary sheet cannot present while the account sheet is still dismissing, so
	// those are deferred a beat; plain navigations are safe immediately.
	function onAccountRow(rowId: string) {
		open = false;
		const afterDismiss = (fn: () => void) => setTimeout(fn, 350);
		switch (rowId) {
			case 'todos':
				void goto(resolve('/todos'));
				break;
			case 'reader':
				void goto(resolve('/reader'));
				break;
			case 'projects':
				void goto(resolve('/projects'));
				break;
			case 'settings':
				void goto(resolve('/settings'));
				break;
			case 'recreate':
				afterDismiss(() => (confirmOpen = true));
				break;
			case 'logout':
				void logout();
				break;
			case 'health-connect':
				// HealthKit's authorization prompt is presented by the SYSTEM rather than
				// through our plugin's sheet sequencing, so it silently no-ops if it fires
				// while the account sheet is still dismissing — hence the longer beat than
				// the deferrals above.
				setTimeout(() => void connectHealth(), 650);
				break;
			case 'health-setup':
			case 'health':
				void goto(resolve('/settings/health'));
				break;
		}
	}

	let insightProfile = $state<OnboardingProfile | null>(null);
	let insights = $state<HealthInsight[]>([]);
	const insightIcons = {
		moon: Moon,
		sunrise: Sunrise,
		activity: Activity,
		heart: HeartPulse,
		sparkles: Sparkles,
		alarm: AlarmClock
	} as const;

	// Recomputed on every open: the rules are time-gated, so a list from hours ago
	// would mislead.
	$effect(() => {
		if (!open || health.status !== 'connected') return;
		void (async () => {
			void health.refresh(); // throttled inside the store
			try {
				insightProfile ??= await loadProfile();
			} catch {
				/* offline — debt line still renders from the cached snapshot */
			}
			insights = insightProfile ? health.insightsFor(insightProfile) : [];
		})();
	});

	let connectingHealth = $state(false);
	async function connectHealth() {
		connectingHealth = true;
		try {
			const ok = await health.connect();
			if (ok) toast.success('Health connected — your days will tune to your sleep.');
		} finally {
			connectingHealth = false;
		}
	}
	function openHealthSettings() {
		open = false;
		void goto(resolve('/settings/health'));
	}

	function openSettings() {
		open = false;
		void goto(resolve('/settings'));
	}
	function openTodos() {
		open = false;
		void goto(resolve('/todos'));
	}
	function openReader() {
		open = false;
		void goto(resolve('/reader'));
	}
	function openProjects() {
		open = false;
		void goto(resolve('/projects'));
	}
	function openRecreate() {
		open = false;
		confirmOpen = true;
	}
	async function logout() {
		open = false;
		// `auth.logout()` rejects in on-device mode — there is no remote session to
		// end — but its `finally` has already cleared the local token, so navigate
		// regardless rather than leaving a signed-out screen with no nav.
		try {
			await auth.logout();
		} catch {
			/* session already cleared in logout()'s finally; fall through to navigate */
		}
		// The login root, NOT '/'. Clearing the session flips `auth.isLoggedIn` and
		// Today navigates to /login on its own; a competing goto('/') lands second and
		// ABORTS that redirect, stranding logout on the today loader with no re-mount
		// to retry. Both navigations have to agree. (Native aliases /login to its
		// /welcome funnel.)
		void goto(resolve('/login'), { replaceState: true });
	}

	async function recreate() {
		busy = true;
		try {
			await api.recreateSchedule();
			confirmOpen = false;
			toast.success('Schedule recreated from your profile.');
			// A full reload, so every surface reads the new schedule.
			window.location.href = '/';
		} catch {
			toast.error("Couldn't recreate your schedule.");
		} finally {
			busy = false;
		}
	}
</script>

<!-- Ignored on iOS/Android in favour of the native `accountRows` above. -->
{#snippet accountMenu()}
	<div class="flex items-center gap-3 px-2 py-1.5">
		<Avatar.Root class="size-9">
			{#if avatarUrl}
				<Avatar.Image src={avatarUrl} alt="Your profile photo" />
			{/if}
			<Avatar.Fallback class="text-xs font-medium">{initials}</Avatar.Fallback>
		</Avatar.Root>
		<div class="min-w-0">
			<p class="truncate text-sm font-medium">{auth.user?.name || 'Your account'}</p>
			<p class="truncate text-xs text-muted-foreground">{auth.user?.email}</p>
		</div>
	</div>

	<div class="my-1 border-t"></div>

	<button
		type="button"
		onclick={openTodos}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<ListChecks class="size-4 shrink-0 text-muted-foreground" />
		<span class="flex-1">To-dos</span>
		{#if reminderCount}
			<span
				class="flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
			>
				{reminderCount > 9 ? '9+' : reminderCount}
			</span>
		{/if}
	</button>
	<button
		type="button"
		onclick={openReader}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<Newspaper class="size-4 shrink-0 text-muted-foreground" />
		<span class="flex-1">Reader</span>
	</button>
	<button
		type="button"
		onclick={openProjects}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<FolderKanban class="size-4 shrink-0 text-muted-foreground" />
		<span class="flex-1">Projects</span>
	</button>

	<div class="my-1 border-t"></div>

	{#if health.visible}
		{#if health.status === 'available'}
			<button
				type="button"
				onclick={connectHealth}
				disabled={connectingHealth}
				class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
			>
				<HeartPulse class="size-4 shrink-0 text-muted-foreground" />
				<span class="min-w-0">
					{connectingHealth ? 'Connecting…' : 'Connect health data'}
					<span class="block text-xs text-muted-foreground"> Shape days around your sleep </span>
				</span>
			</button>
			<div class="my-1 border-t"></div>
		{:else if health.status === 'setup-required'}
			<button
				type="button"
				onclick={openHealthSettings}
				class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
			>
				<HeartPulse class="size-4 shrink-0 text-muted-foreground" />
				<span class="min-w-0">
					Set up health data
					<span class="block text-xs text-muted-foreground">
						Health Connect needs a quick step
					</span>
				</span>
			</button>
			<div class="my-1 border-t"></div>
		{:else if health.status === 'connected' && insights.length}
			<div class="space-y-1.5 px-2 py-1.5">
				{#each insights as insight, i (insight.id)}
					{@const Icon = insightIcons[insight.icon]}
					{#if i === 0}
						<div class="flex items-start gap-2.5 text-sm">
							<Icon class="mt-0.5 size-4 shrink-0" style="color: var(--kind-rest-mark)" />
							<div class="min-w-0">
								<p class="font-medium">{insight.title}</p>
								<p class="text-xs leading-snug text-muted-foreground">{insight.body}</p>
							</div>
						</div>
					{:else}
						<div class="flex items-start gap-2.5 text-xs text-muted-foreground">
							<Icon class="mt-0.5 size-3.5 shrink-0" />
							<p class="min-w-0 leading-snug">{insight.body}</p>
						</div>
					{/if}
				{/each}
			</div>
			<button
				type="button"
				onclick={openHealthSettings}
				class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted"
			>
				Health details <ChevronRight class="size-3.5" />
			</button>
			<div class="my-1 border-t"></div>
		{/if}
	{/if}

	<button
		type="button"
		onclick={openSettings}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<Settings class="size-4 text-muted-foreground" /> Settings
	</button>
	{#if hasProfile}
		<button
			type="button"
			onclick={openRecreate}
			class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
		>
			<RefreshCw class="size-4 text-muted-foreground" /> Recreate schedule
		</button>
	{/if}

	<div class="my-1 border-t"></div>

	{#if onDevice}
		<button
			type="button"
			onclick={logout}
			class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
		>
			<LogOut class="size-4 shrink-0 text-muted-foreground" />
			<span class="min-w-0">
				Switch profile
				<span class="block text-xs text-muted-foreground">
					Your data stays here. Come back anytime.
				</span>
			</span>
		</button>
	{:else}
		<button
			type="button"
			onclick={logout}
			class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm text-destructive transition-colors hover:bg-muted"
		>
			<LogOut class="size-4" /> Log out
		</button>
	{/if}
{/snippet}

<ResponsiveModal
	bind:open
	id="account"
	rows={accountRows}
	onRow={onAccountRow}
	title="Account"
	headed={false}
	class="gap-0 sm:max-w-sm"
>
	{@render accountMenu()}
</ResponsiveModal>

<ResponsiveModal
	bind:open={confirmOpen}
	headed
	title="Recreate schedule?"
	description="This rebuilds your standing schedule from your current commitments, goals and amenities. It clears upcoming day-by-day changes and any custom edits — past days are untouched. There's no undo."
	class="sm:max-w-md"
>
	<div class="flex justify-end gap-2 px-2 pt-3">
		<Button type="button" variant="outline" disabled={busy} onclick={() => (confirmOpen = false)}>
			Cancel
		</Button>
		<Button type="button" variant="destructive" disabled={busy} onclick={recreate}>
			{#if busy}
				<RefreshCw class="size-4 animate-spin" />
			{:else}
				<RefreshCw class="size-4" />
			{/if}
			{busy ? 'Recreating…' : 'Recreate'}
		</Button>
	</div>
</ResponsiveModal>
