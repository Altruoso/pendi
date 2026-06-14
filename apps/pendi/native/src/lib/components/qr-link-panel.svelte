<script lang="ts">
	// WhatsApp-style device link: this (logged-out) desktop shows a code; the
	// logged-in phone scans + approves; polling /device/token then hands us a
	// real session. The QR carries the USER code only — the device code stays
	// here, since whoever holds it can collect the session once approved.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { renderSVG } from 'uqr';
	import { RefreshCw } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { conn } from '$lib/conn.svelte';
	import { makeAuthClient } from '$lib/auth-client';
	import { nativeFetch } from '$lib/native-fetch';
	import { reconfigureApi } from '$lib/runtime';

	let { apiUrl, mode }: { apiUrl: string; mode: 'hosted' | 'custom' } = $props();

	type Status = 'loading' | 'waiting' | 'expired' | 'denied' | 'unsupported' | 'error';
	let status = $state<Status>('loading');
	let svg = $state('');
	let userCode = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let session = 0; // invalidates an in-flight poll loop on restart/unmount
	const CLIENT_ID = 'pendi-desktop';

	const prettyCode = $derived(
		userCode.length === 8 ? `${userCode.slice(0, 4)}-${userCode.slice(4)}` : userCode
	);

	async function start() {
		const mine = ++session;
		clearTimeout(timer);
		status = 'loading';
		try {
			const auth = makeAuthClient(apiUrl, await nativeFetch());
			const { data, error } = await auth.device.code({ client_id: CLIENT_ID });
			if (mine !== session) return;
			if (error || !data) {
				// Older self-hosted server without the plugin — hide gracefully.
				status = 'unsupported';
				return;
			}
			userCode = data.user_code;
			svg = renderSVG(`pendi://link?v=1&code=${data.user_code}&api=${encodeURIComponent(apiUrl)}`, {
				ecc: 'M'
			});
			status = 'waiting';

			let intervalMs = (data.interval ?? 5) * 1000;
			const expiresAt = Date.now() + (data.expires_in ?? 600) * 1000;

			const poll = async () => {
				if (mine !== session) return;
				if (Date.now() > expiresAt) {
					status = 'expired';
					return;
				}
				try {
					const { data: tok, error: err } = await auth.device.token({
						grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
						device_code: data.device_code,
						client_id: CLIENT_ID
					});
					if (mine !== session) return;
					if (tok?.access_token) {
						await conn.connectRemote(mode, apiUrl, tok.access_token);
						await reconfigureApi();
						await goto('/');
						return;
					}
					const code = (err as { error?: string } | null)?.error;
					if (code === 'slow_down')
						intervalMs += 5000; // RFC 8628 backoff
					else if (code === 'expired_token') {
						status = 'expired';
						return;
					} else if (code === 'access_denied') {
						status = 'denied';
						return;
					}
					// authorization_pending → keep going
				} catch {
					// transient network error → keep polling
				}
				timer = setTimeout(poll, intervalMs);
			};
			timer = setTimeout(poll, intervalMs);
		} catch {
			if (mine === session) status = 'error';
		}
	}

	onMount(() => {
		void start();
		return () => {
			session++;
			clearTimeout(timer);
		};
	});

	// New server URL → new code.
	$effect(() => {
		void apiUrl;
		void start();
	});
</script>

{#if status !== 'unsupported'}
	<div class="flex flex-col items-center gap-3 text-center">
		<p class="text-sm font-medium">Or link with your phone</p>

		<div class="relative size-44 rounded-xl border bg-white p-2">
			{#if svg}
				<div class="size-full [&>svg]:size-full" class:opacity-20={status !== 'waiting'}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags — trusted, locally generated SVG -->
					{@html svg}
				</div>
			{/if}
			{#if status === 'loading'}
				<p class="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
					Getting a code…
				</p>
			{:else if status === 'expired' || status === 'denied' || status === 'error'}
				<div class="absolute inset-0 grid place-items-center">
					<Button type="button" variant="secondary" size="sm" class="gap-1.5" onclick={start}>
						<RefreshCw class="size-3.5" />
						{status === 'denied' ? 'Denied — new code' : 'New code'}
					</Button>
				</div>
			{/if}
		</div>

		{#if status === 'waiting'}
			<p class="text-xs text-muted-foreground">
				Open Pendi on your phone → <span class="font-medium">Link a device</span>, or enter
				<span class="font-mono font-semibold tracking-wider text-foreground">{prettyCode}</span>
			</p>
		{:else if status === 'expired'}
			<p class="text-xs text-muted-foreground">That code expired.</p>
		{:else if status === 'error'}
			<p class="text-xs text-muted-foreground">Couldn't reach the server for a code.</p>
		{/if}
	</div>
{/if}
