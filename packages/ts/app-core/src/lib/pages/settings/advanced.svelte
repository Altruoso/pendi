<script lang="ts">
	// Advanced settings — shared across web and native. The cross-platform piece
	// is the device App lock (biometric gate), driven by the runtime `lock`
	// bridge (native-only; web/desktop show it as unavailable). Shells inject
	// platform-specific extras (e.g. native on-device BYOK keys) as children.
	// Session & device management will live here too.
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { ShieldCheck, Fingerprint, Mic, Sparkles } from '@lucide/svelte';
	import { toast } from '@pendi/ui/sonner';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Select from '@pendi/ui/select';
	import { appLock } from '$lib/lock.svelte.js';
	import { prefs, VOICE_BITRATE_OPTIONS } from '$lib/prefs.svelte.js';
	import { loadUploadLimit, getMaxUploadBytes, formatBytes } from '$lib/message-attachments.js';
	import { runtime } from '$lib/runtime.js';
	import { getSettingsCtx } from '$lib/components/settings/context.js';

	let { children }: { children?: Snippet } = $props();
	let lockBusy = $state(false);
	let uploadCap = $state(getMaxUploadBytes());

	const onDevice = runtime.mode() === 'on-device';

	// Pendi chat behavior: by default the chat previews every change and waits
	// for the user's yes; this flips the standing default to "act without
	// asking". Persisted on the profile (assist.autoConfirm), read by the chat
	// context block. Removals still confirm regardless.
	const settings = getSettingsCtx();
	let autoConfirm = $state(settings.profile.assist?.autoConfirm ?? false);
	let autoConfirmBusy = $state(false);
	async function toggleAutoConfirm(on: boolean) {
		autoConfirmBusy = true;
		try {
			await settings.save({
				...settings.profile,
				assist: { ...settings.profile.assist, autoConfirm: on }
			});
			autoConfirm = on;
			toast.success(
				on
					? 'Pendi will act without asking first.'
					: 'Pendi will check with you before each change.'
			);
		} catch {
			toast.error("Couldn't save just now.");
		} finally {
			autoConfirmBusy = false;
		}
	}

	const bitrateLabel = $derived(
		VOICE_BITRATE_OPTIONS.find((o) => o.value === prefs.current.voiceBitrate)?.label ?? 'Standard'
	);

	onMount(() => {
		void appLock.init();
		// Voice notes are a chat feature that only exists with a server, so the
		// upload cap is meaningless on-device and the media config call is skipped.
		if (!onDevice) {
			void loadUploadLimit().then((n) => (uploadCap = n));
		}
	});

	async function toggleLock(on: boolean) {
		lockBusy = true;
		try {
			const saved = await appLock.setEnabled(on);
			if (on && !saved) {
				toast('App lock not turned on.', {
					description: 'The unlock check was cancelled or unavailable.'
				});
			} else {
				toast.success(saved ? 'App lock on.' : 'App lock off.');
			}
		} finally {
			lockBusy = false;
		}
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Advanced</h1>
	<p class="text-sm text-muted-foreground">
		{#if onDevice}
			Lock Pendi to this device and fine-tune the extras.
		{:else}
			Lock Pendi, tune voice notes, and fine-tune the extras.
		{/if}
	</p>
</header>

<div class="space-y-6">
	<!-- Pendi chat — how much the assistant confirms before changing things. -->
	<section class="space-y-4 rounded-xl border p-4">
		<div class="flex items-center gap-3">
			<Sparkles class="size-5 shrink-0 text-muted-foreground" />
			<div class="min-w-0">
				<p class="font-medium">Pendi chat</p>
				<p class="text-sm text-muted-foreground">
					By default Pendi shows you a preview and waits for your yes before making any change.
				</p>
			</div>
		</div>

		<div
			class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
		>
			<div class="space-y-0.5">
				<Label for="auto-confirm" class="text-sm font-medium"
					>Act without asking me to confirm</Label
				>
				<p class="text-xs text-muted-foreground">
					Pendi makes the change straight away instead of previewing it first. You can still say
					"ask me first" any time, and removals always ask.
				</p>
			</div>
			<Switch
				id="auto-confirm"
				checked={autoConfirm}
				disabled={autoConfirmBusy}
				onCheckedChange={toggleAutoConfirm}
			/>
		</div>
	</section>

	<!-- App lock — opt-in biometric gate, off by default. -->
	<section class="space-y-4 rounded-xl border p-4">
		<div class="flex items-center gap-3">
			<Fingerprint class="size-5 shrink-0 text-muted-foreground" />
			<div class="min-w-0">
				<p class="font-medium">App lock</p>
				<p class="text-sm text-muted-foreground">
					Require Face ID, Touch ID, or your device passcode to open Pendi. Off by default.
				</p>
			</div>
			{#if appLock.enabled}
				<span class="ml-auto flex shrink-0 items-center gap-1 text-sm text-primary">
					<ShieldCheck class="size-4" /> On
				</span>
			{/if}
		</div>

		<div
			class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
		>
			<div class="space-y-0.5">
				<Label for="app-lock" class="text-sm font-medium">Lock on launch</Label>
				<p class="text-xs text-muted-foreground">
					{#if !appLock.available}
						Biometric unlock isn't available on this device.
					{:else if appLock.enabled}
						Pendi asks to unlock each time it opens.
					{:else}
						Pendi opens straight to your day.
					{/if}
				</p>
			</div>
			<Switch
				id="app-lock"
				checked={appLock.enabled}
				disabled={!appLock.available || lockBusy}
				onCheckedChange={toggleLock}
			/>
		</div>
	</section>

	{#if !onDevice}
		<!-- Voice messages — recording quality (bitrate), capped to the server limit. -->
		<section class="space-y-4 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<Mic class="size-5 shrink-0 text-muted-foreground" />
				<div class="min-w-0">
					<p class="font-medium">Voice messages</p>
					<p class="text-sm text-muted-foreground">
						Recording quality for the voice notes you send. Lower quality means smaller files.
					</p>
				</div>
			</div>

			<div
				class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="space-y-0.5">
					<Label class="text-sm font-medium">Quality</Label>
					<p class="text-xs text-muted-foreground">
						Notes are capped at {formatBytes(uploadCap)}. At lower quality you can record for longer
						before reaching it.
					</p>
				</div>
				<Select.Root
					type="single"
					value={String(prefs.current.voiceBitrate)}
					onValueChange={(v) => v && prefs.set('voiceBitrate', Number(v))}
				>
					<Select.Trigger class="w-full shrink-0 sm:w-44">{bitrateLabel}</Select.Trigger>
					<Select.Content>
						{#each VOICE_BITRATE_OPTIONS as o (o.value)}
							<Select.Item value={String(o.value)} label={o.label} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>

			<div
				class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="space-y-0.5">
					<Label for="voice-echo" class="text-sm font-medium">Echo cancellation</Label>
					<p class="text-xs text-muted-foreground">
						Reduces echo from speakers. Off by default. On some phones it makes recordings very
						quiet.
					</p>
				</div>
				<Switch
					id="voice-echo"
					checked={prefs.current.voiceEchoCancellation}
					onCheckedChange={(v) => prefs.set('voiceEchoCancellation', v)}
				/>
			</div>

			<div
				class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="space-y-0.5">
					<Label for="voice-noise" class="text-sm font-medium">Noise suppression</Label>
					<p class="text-xs text-muted-foreground">
						Filters background noise. Off by default. It can also lower the recording volume on some
						phones.
					</p>
				</div>
				<Switch
					id="voice-noise"
					checked={prefs.current.voiceNoiseSuppression}
					onCheckedChange={(v) => prefs.set('voiceNoiseSuppression', v)}
				/>
			</div>
		</section>
	{/if}

	{@render children?.()}
</div>
