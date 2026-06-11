<script lang="ts">
	// The phone-side approver: scan the desktop's QR (or type its code),
	// confirm with biometrics where available, then claim + approve. The
	// claim (GET /device?user_code) must precede approve — the plugin
	// rejects unclaimed codes.
	import { goto } from '$app/navigation';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { ArrowLeft, ScanLine, MonitorCheck, ShieldX } from '@lucide/svelte';
	import { conn } from '$lib/conn.svelte';
	import { makeAuthClient } from '$lib/auth-client';
	import { nativeFetch } from '$lib/native-fetch';
	import { IS_MOBILE } from '$lib/platform';

	type Stage = 'scan' | 'confirm' | 'approving' | 'done' | 'denied' | 'error';
	let stage = $state<Stage>('scan');
	let payload = $state<{ code: string; api: string } | null>(null);
	let manualCode = $state('');
	let errorMsg = $state('');

	const originMismatch = $derived.by(() => {
		if (!payload) return false;
		try {
			return new URL(payload.api).origin !== new URL(conn.apiUrl).origin;
		} catch {
			return false;
		}
	});

	function parsePayload(text: string): { code: string; api: string } {
		const u = new URL(text);
		if (u.protocol !== 'pendi:' || u.host !== 'link') throw new Error('Not a Pendi link code');
		const code = u.searchParams.get('code');
		const api = u.searchParams.get('api');
		if (!code || !api) throw new Error('Malformed link code');
		return { code, api };
	}

	async function scanQr() {
		errorMsg = '';
		try {
			const { scan, Format, checkPermissions, requestPermissions } = await import(
				'@tauri-apps/plugin-barcode-scanner'
			);
			let perm = await checkPermissions();
			if (perm !== 'granted') perm = await requestPermissions();
			if (perm !== 'granted') {
				errorMsg = 'Camera permission is needed to scan the code.';
				return;
			}
			const res = await scan({ windowed: false, formats: [Format.QRCode] });
			payload = parsePayload(res.content);
			stage = 'confirm';
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : "Couldn't scan that code.";
		}
	}

	function useManualCode() {
		const code = manualCode.replace(/[\s-]/g, '').toUpperCase();
		if (code.length < 6) return;
		payload = { code, api: conn.apiUrl };
		stage = 'confirm';
	}

	/** Biometric gate before approving — skipped gracefully when unavailable. */
	async function biometricOk(): Promise<boolean> {
		if (!IS_MOBILE) return true;
		try {
			const { checkStatus, authenticate } = await import('@tauri-apps/plugin-biometric');
			const status = await checkStatus();
			if (!status.isAvailable) return true;
			await authenticate('Approve login on your other device?', {
				allowDeviceCredential: true
			});
			return true;
		} catch {
			return false; // user cancelled / failed auth
		}
	}

	async function approve() {
		if (!payload) return;
		stage = 'approving';
		errorMsg = '';
		if (!(await biometricOk())) {
			stage = 'confirm';
			return;
		}
		try {
			const auth = makeAuthClient(conn.apiUrl, await nativeFetch());
			// 1) Claim the code for this account…
			const { error: claimErr } = await auth.device({ query: { user_code: payload.code } });
			if (claimErr) throw new Error(claimErr.error_description ?? 'Code not found or expired');
			// 2) …then approve it.
			const { error: approveErr } = await auth.device.approve({ userCode: payload.code });
			if (approveErr) throw new Error(approveErr.error_description ?? "Couldn't approve the code");
			stage = 'done';
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Something went wrong.';
			stage = 'error';
		}
	}

	async function deny() {
		if (!payload) return;
		try {
			const auth = makeAuthClient(conn.apiUrl, await nativeFetch());
			await auth.device({ query: { user_code: payload.code } });
			await auth.device.deny({ userCode: payload.code });
		} catch {
			// Denial is best-effort; the code expires on its own either way.
		}
		stage = 'denied';
	}
</script>

<main class="mx-auto max-w-md px-5 py-10">
	<header class="mb-8 space-y-1">
		<h1 class="font-display text-2xl font-semibold tracking-tight">Link a device</h1>
		<p class="text-sm text-muted-foreground">
			Log in another machine by scanning the code on its screen.
		</p>
	</header>

	{#if stage === 'scan'}
		<div class="space-y-6">
			{#if IS_MOBILE}
				<Button type="button" class="w-full gap-2" onclick={scanQr}>
					<ScanLine class="size-4" /> Scan the QR code
				</Button>
			{/if}

			<div class="space-y-1.5">
				<Label for="manual-code">Or enter the code shown on the other device</Label>
				<div class="flex gap-2">
					<Input
						id="manual-code"
						bind:value={manualCode}
						placeholder="XXXX-XXXX"
						class="font-mono tracking-wider uppercase"
						onkeydown={(e) => e.key === 'Enter' && useManualCode()}
					/>
					<Button
						type="button"
						variant="outline"
						disabled={manualCode.replace(/[\s-]/g, '').length < 6}
						onclick={useManualCode}
					>
						Next
					</Button>
				</div>
			</div>

			{#if errorMsg}
				<p class="text-sm text-destructive">{errorMsg}</p>
			{/if}
		</div>
	{:else if stage === 'confirm' || stage === 'approving'}
		<div class="space-y-5">
			<div class="space-y-2 rounded-2xl border p-4">
				<p class="text-sm font-medium">Log in your other device?</p>
				<p class="text-sm text-muted-foreground">
					It gets full access to your Pendi account on
					<span class="font-medium text-foreground">{new URL(conn.apiUrl).host}</span>.
				</p>
				{#if originMismatch}
					<p class="text-sm text-destructive">
						Heads up: that device is set up for a different server ({payload
							? new URL(payload.api).host
							: ''}) than this phone. Approving signs it into <em>your</em> server.
					</p>
				{/if}
			</div>
			<div class="flex gap-2">
				<Button
					type="button"
					variant="outline"
					class="flex-1"
					disabled={stage === 'approving'}
					onclick={deny}
				>
					Deny
				</Button>
				<Button type="button" class="flex-1" disabled={stage === 'approving'} onclick={approve}>
					{stage === 'approving' ? 'Approving…' : 'Approve'}
				</Button>
			</div>
		</div>
	{:else if stage === 'done'}
		<div class="space-y-5 text-center">
			<MonitorCheck class="mx-auto size-10 text-primary" />
			<p class="text-sm">
				Done — your other device is logging in now. You can close this screen.
			</p>
			<Button type="button" variant="outline" onclick={() => goto('/')}>Back to my day</Button>
		</div>
	{:else if stage === 'denied'}
		<div class="space-y-5 text-center">
			<ShieldX class="mx-auto size-10 text-muted-foreground" />
			<p class="text-sm">Denied. That code is dead now.</p>
			<Button type="button" variant="outline" onclick={() => goto('/')}>Back to my day</Button>
		</div>
	{:else}
		<div class="space-y-5">
			<p class="text-sm text-destructive">{errorMsg}</p>
			<Button type="button" variant="outline" onclick={() => ((stage = 'scan'), (payload = null))}>
				<ArrowLeft class="mr-1 size-4" /> Try again
			</Button>
		</div>
	{/if}
</main>
