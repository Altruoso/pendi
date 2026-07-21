<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Select from '@pendi/ui/select';
	import {
		adminApi,
		AdminApiError,
		type BrandConfig,
		type DiscordConfig,
		type WelcomeKit
	} from '$lib/admin-client';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';

	let current = $state<DiscordConfig | null>(null);
	let url = $state('');
	let enabled = $state(true);
	let loading = $state(true);
	let busy = $state(false);
	let deleteOpen = $state(false);

	const WELCOME_KITS: { value: WelcomeKit; label: string }[] = [
		{ value: 'retro-warm', label: 'Retro-warm' },
		{ value: 'pendulum', label: 'Pendulum' }
	];
	const DEFAULT_WELCOME_KIT: WelcomeKit = 'retro-warm';

	let brand = $state<BrandConfig | null>(null);
	let welcomeKit = $state<WelcomeKit>(DEFAULT_WELCOME_KIT);
	let brandBusy = $state(false);
	const welcomeKitLabel = $derived(
		WELCOME_KITS.find((k) => k.value === welcomeKit)?.label ?? 'Pick a kit'
	);

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	async function load() {
		loading = true;
		try {
			const [discord, brandRow] = await Promise.all([adminApi.getDiscord(), adminApi.getBrand()]);
			current = discord;
			url = current?.discordUrl ?? '';
			enabled = current?.enabled ?? true;
			brand = brandRow;
			welcomeKit = brandRow?.welcomeKit ?? DEFAULT_WELCOME_KIT;
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	async function saveBrand() {
		brandBusy = true;
		try {
			brand = await adminApi.setBrand(welcomeKit);
			welcomeKit = brand?.welcomeKit ?? DEFAULT_WELCOME_KIT;
			toast.success('Saved');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			brandBusy = false;
		}
	}

	async function save() {
		if (!url.trim()) {
			toast.error('Enter a Discord invite URL first.');
			return;
		}
		busy = true;
		try {
			await adminApi.setDiscord(url.trim(), enabled);
			await load();
			toast.success('Saved');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = false;
		}
	}

	async function remove() {
		busy = true;
		try {
			await adminApi.deleteDiscord();
			deleteOpen = false;
			await load();
			toast.success('Deleted');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = false;
		}
	}

	onMount(load);
</script>

<div class="space-y-6">
	<div>
		<h1 class="text-xl font-semibold">App settings</h1>
		<p class="text-sm text-muted-foreground">Global configuration the app reads.</p>
	</div>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else}
		<div class="max-w-xl space-y-4 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Community Discord</h2>
				<p class="text-sm text-muted-foreground">
					Shown on the in-app About / support page. Turn off "Show it in the app" to keep the URL
					but hide it; Delete removes it entirely.
				</p>
			</div>

			<div class="space-y-1.5">
				<Label for="discord-url">Invite URL</Label>
				<Input
					id="discord-url"
					type="url"
					placeholder="https://discord.gg/…"
					bind:value={url}
					disabled={busy}
				/>
			</div>

			<div class="flex items-center gap-2">
				<Switch id="discord-enabled" bind:checked={enabled} disabled={busy} />
				<Label for="discord-enabled" class="text-sm">Show it in the app</Label>
			</div>

			{#if current?.updatedAt}
				<p class="text-xs text-muted-foreground">
					Last updated {new Date(current.updatedAt).toLocaleString()}{current.updatedBy
						? ` by ${current.updatedBy}`
						: ''}.
				</p>
			{/if}

			<div class="flex gap-2 pt-1">
				<Button onclick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
				{#if current}
					<Button variant="outline" onclick={() => (deleteOpen = true)} disabled={busy}>
						Delete
					</Button>
				{/if}
			</div>
		</div>

		<div class="max-w-xl space-y-4 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Welcome illustrations</h2>
				<p class="text-sm text-muted-foreground">
					Chooses which illustration kit the artwork on the signed-out welcome screen is drawn from.
					Everyone who isn't signed in sees this.
				</p>
			</div>

			<div class="space-y-1.5">
				<Label for="welcome-kit">Illustration kit</Label>
				<Select.Root
					type="single"
					value={welcomeKit}
					onValueChange={(v) => {
						const picked = WELCOME_KITS.find((k) => k.value === v);
						if (picked) welcomeKit = picked.value;
					}}
					disabled={brandBusy}
				>
					<Select.Trigger id="welcome-kit" class="h-9 w-64" aria-label="Illustration kit">
						{welcomeKitLabel}
					</Select.Trigger>
					<Select.Content>
						{#each WELCOME_KITS as kit (kit.value)}
							<Select.Item value={kit.value} label={kit.label} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>

			{#if brand?.updatedAt}
				<p class="text-xs text-muted-foreground">
					Last updated {new Date(brand.updatedAt).toLocaleString()}{brand.updatedBy
						? ` by ${brand.updatedBy}`
						: ''}.
				</p>
			{/if}

			<div class="flex gap-2 pt-1">
				<Button onclick={saveBrand} disabled={brandBusy}>
					{brandBusy ? 'Saving…' : 'Save'}
				</Button>
			</div>
		</div>
	{/if}
</div>

<ConfirmDialog
	bind:open={deleteOpen}
	title="Delete the Discord invite URL?"
	description="The app will stop showing it on the About / support page."
	confirmLabel="Delete"
	destructive
	loading={busy}
	onConfirm={remove}
/>
