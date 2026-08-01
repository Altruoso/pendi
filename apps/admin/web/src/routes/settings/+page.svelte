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
		type AssetCacheRow,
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
	let assets = $state<AssetCacheRow | null>(null);
	let assetBusy = $state(false);
	let bumpOpen = $state(false);
	const welcomeKitLabel = $derived(
		WELCOME_KITS.find((k) => k.value === welcomeKit)?.label ?? 'Pick a kit'
	);

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	async function load() {
		loading = true;
		try {
			const [discord, brandRow, assetRow] = await Promise.all([
				adminApi.getDiscord(),
				adminApi.getBrand(),
				adminApi.getAssets()
			]);
			current = discord;
			url = current?.discordUrl ?? '';
			enabled = current?.enabled ?? true;
			brand = brandRow;
			assets = assetRow;
			welcomeKit = brandRow?.welcomeKit ?? DEFAULT_WELCOME_KIT;
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	/**
	 * Bump the asset cache epoch.
	 *
	 * Confirmed first because it is invisible and global: nothing on any page
	 * changes, but every client re-downloads the stamped assets on their next
	 * load. Cheap and safe — the worst case is some extra bandwidth — but not the
	 * sort of thing to fire from a stray click.
	 *
	 * The dialog closes on success only, so a failure leaves the admin looking at
	 * the confirm they can retry rather than back on a page that says nothing
	 * happened. Same shape as the Discord delete below.
	 */
	async function bustAssets() {
		assetBusy = true;
		try {
			const bumped = await adminApi.bustAssets();
			assets = bumped;
			bumpOpen = false;
			toast.success(`Asset cache epoch is now v${bumped.version}`);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			assetBusy = false;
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

		<div class="max-w-xl space-y-4 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Static asset cache</h2>
				<p class="text-sm text-muted-foreground">
					Images and textures copied out of an app's static folder are served with a seven-day cache
					and no revalidation. Their names are not content-hashed, so replacing one in place leaves
					every browser that already holds it showing the old bytes until the week is up — a
					redeploy and a CDN purge both miss them, because no request is made. Bumping the epoch
					changes the address the app asks for, so the first load after the new epoch reaches a
					client is a real fetch.
				</p>
			</div>

			<div class="flex items-baseline gap-2">
				<span class="text-sm text-muted-foreground">Current epoch</span>
				<span class="font-mono text-lg font-semibold tabular-nums">
					{assets?.version === undefined ? 'never bumped' : `v${assets.version}`}
				</span>
			</div>

			{#if assets?.updatedAt}
				<p class="text-xs text-muted-foreground">
					Last bumped {new Date(assets.updatedAt).toLocaleString()}{assets.updatedBy
						? ` by ${assets.updatedBy}`
						: ''}.
				</p>
			{:else}
				<p class="text-xs text-muted-foreground">
					Never bumped — asset addresses are currently unstamped.
				</p>
			{/if}

			<p class="text-xs text-muted-foreground">
				Reaches only the addresses the app builds at runtime. The landing site is prerendered and
				never asks the API, so the images its markup names outright — the social preview, the video
				thumbnail — keep those addresses whatever the epoch is, and need a new filename instead. The
				Tree Studio builds its own texture addresses and never reads the epoch either, but it is the
				one path served on a four-hour cache rather than the seven-day one, so a swap there clears
				itself within about four hours; renaming the file is the only way to make it immediate.
			</p>

			<div class="flex gap-2 pt-1">
				<Button variant="outline" onclick={() => (bumpOpen = true)} disabled={assetBusy}>
					{assetBusy ? 'Bumping…' : 'Bump the epoch'}
				</Button>
			</div>
		</div>
	{/if}
</div>

<ConfirmDialog
	bind:open={bumpOpen}
	title="Bump the asset cache epoch?"
	description="Every browser re-downloads the stamped assets on the first load after the new epoch reaches it. Do this after replacing a file that kept its name. It cannot be undone by going back — a wrong epoch is fixed by bumping again."
	confirmLabel="Bump the epoch"
	loading={assetBusy}
	onConfirm={bustAssets}
/>

<ConfirmDialog
	bind:open={deleteOpen}
	title="Delete the Discord invite URL?"
	description="The app will stop showing it on the About / support page."
	confirmLabel="Delete"
	destructive
	loading={busy}
	onConfirm={remove}
/>
