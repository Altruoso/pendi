<script lang="ts">
	import { onMount } from 'svelte';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { toast } from 'svelte-sonner';
	import type { NotificationPrefs } from '@pendi/types';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { notifications } from '$lib/notifications.svelte.js';
	import { prefs as appPrefs } from '$lib/prefs.svelte.js';

	const CATEGORIES: { key: keyof NotificationPrefs; title: string; desc: string }[] = [
		{ key: 'messages', title: 'Messages', desc: 'New DMs and circle messages.' },
		{
			key: 'friendRequests',
			title: 'Friend requests',
			desc: 'When someone wants to connect, or accepts you.'
		},
		{ key: 'circleInvites', title: 'Circle invites', desc: "When you're invited to a circle." },
		{ key: 'stories', title: 'New stories', desc: 'When a connection shares a story.' },
		{
			key: 'mediaReleases',
			title: 'New releases',
			desc: 'A daily heads-up when titles you track have something new.'
		}
	];

	let prefs = $state<NotificationPrefs>({
		messages: true,
		friendRequests: true,
		circleInvites: true,
		stories: true,
		mediaReleases: false
	});
	let loaded = $state(false);
	let vapidAvailable = $state(false);
	let webBusy = $state(false);
	let nativeBusy = $state(false);

	const serverBacked = () => {
		const m = runtime.mode();
		return m === 'hosted' || m === 'self-hosted';
	};
	const onDevice = runtime.mode() === 'on-device';
	const isNative = !!runtime.notifications();
	const canWebPush = $derived(!isNative && notifications.webPushSupported() && vapidAvailable);

	onMount(async () => {
		if (!serverBacked()) {
			loaded = true;
			return;
		}
		try {
			prefs = await api.getNotificationPrefs();
		} catch {
			/* keep defaults */
		}
		try {
			vapidAvailable = !!(await api.getVapidKey());
		} catch {
			/* web push stays hidden */
		}
		await notifications.refreshWebState().catch(() => {});
		loaded = true;
	});

	async function toggle(key: keyof NotificationPrefs, value: boolean) {
		const prev = prefs[key];
		const next = { ...prefs, [key]: value };
		prefs = next;
		try {
			await api.setNotificationPrefs(next);
		} catch {
			// Put the switch back where it really is — a failed save must not
			// leave the flipped state on screen.
			prefs = { ...prefs, [key]: prev };
			toast.error("Couldn't save that. Try again.");
		}
	}

	async function toggleWeb(value: boolean) {
		webBusy = true;
		try {
			if (value) {
				const ok = await notifications.enableWebPush();
				if (!ok) toast.error('Could not enable notifications in this browser.');
			} else {
				await notifications.disableWebPush();
			}
		} catch {
			toast.error('Could not update notifications.');
		} finally {
			webBusy = false;
		}
	}

	// The OS declined the last attempt (denied prompt, or turned off in system
	// settings) — drives the quiet guidance line under the switch.
	let nativeDenied = $state(false);

	async function toggleNative(value: boolean) {
		nativeBusy = true;
		try {
			if (value) {
				const outcome = await notifications.enableNativePush();
				if (outcome === 'registered') {
					nativeDenied = false;
					toast.success('Notifications are on for this device.');
				} else if (outcome === 'denied') {
					nativeDenied = true;
				} else {
					toast.error("Couldn't turn on notifications right now. Try again.");
				}
			} else {
				await notifications.disableNativePush();
				nativeDenied = false;
			}
		} finally {
			nativeBusy = false;
		}
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Notifications</h1>
	<p class="text-sm text-muted-foreground">
		{onDevice
			? 'The gentle reminders and nudges Pendi keeps for you, right on this device.'
			: 'What Pendi tells you about, and where.'}
	</p>
</header>

<!-- Local suggestion preferences — work in every mode (a client-side pref). -->
<section class="mb-8 space-y-3">
	<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Suggestions</h2>
	<label
		class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
	>
		<div class="min-w-0">
			<Label class="font-medium">Pick-it-back-up nudges</Label>
			<p class="text-sm text-muted-foreground">
				A quiet line on Today when something you like coming back to (a hobby, a chore, a console)
				has gone quiet. Snoozable any day; track these under Goals → Rhythms.
			</p>
		</div>
		<Switch
			checked={appPrefs.current.rhythmNudge}
			onCheckedChange={(v) => appPrefs.set('rhythmNudge', v === true)}
		/>
	</label>
</section>

{#if !serverBacked()}
	<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
		Push notifications need a Pendi server. In on-device mode, Pendi stays quietly with you and your
		nudges live right here.
	</p>
{:else}
	<!-- This device -->
	<section class="mb-8 space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">This device</h2>
		{#if isNative}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<p class="font-medium">Push notifications</p>
					<p class="text-sm text-muted-foreground">
						Get notified on this device even when Pendi is closed.
					</p>
					{#if nativeDenied}
						<p class="mt-1 text-sm text-muted-foreground">
							Notifications are turned off in your device's system settings. Turn them on there,
							then try again here.
						</p>
					{/if}
				</div>
				<Switch
					checked={notifications.nativeEnabled}
					disabled={nativeBusy}
					onCheckedChange={(v) => toggleNative(v === true)}
				/>
			</label>
		{:else if canWebPush}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<p class="font-medium">Notifications in this browser</p>
					<p class="text-sm text-muted-foreground">
						Show notifications even when this tab isn't focused.
					</p>
				</div>
				<Switch
					checked={notifications.webEnabled}
					disabled={webBusy}
					onCheckedChange={(v) => toggleWeb(v === true)}
				/>
			</label>
		{:else}
			<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
				This device can't show Pendi notifications. On iPhone, add Pendi to your Home Screen first.
			</p>
		{/if}
	</section>

	<!-- Per-category -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Notify me about
		</h2>
		{#each CATEGORIES as c (c.key)}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<Label class="font-medium">{c.title}</Label>
					<p class="text-sm text-muted-foreground">{c.desc}</p>
				</div>
				<Switch
					checked={prefs[c.key]}
					disabled={!loaded}
					onCheckedChange={(v) => toggle(c.key, v === true)}
				/>
			</label>
		{/each}
	</section>
{/if}
