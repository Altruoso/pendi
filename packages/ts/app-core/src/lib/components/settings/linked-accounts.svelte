<script lang="ts">
	// Connect / disconnect social logins (Discord, Google, GitHub) on the account
	// page. Email + password always keeps working; this is purely additive. Better
	// Auth blocks unlinking the last sign-in method server-side — we mirror that
	// here by disabling a provider's button when it's the only way in, so a
	// social-only user can't lock themselves out.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import * as Avatar from '@pendi/ui/avatar';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import DiscordMark from '$lib/components/auth/discord-mark.svelte';
	import GoogleButton from '$lib/components/auth/google-button.svelte';
	import GoogleMark from '$lib/components/auth/google-mark.svelte';
	import GithubButton from '$lib/components/auth/github-button.svelte';
	import GithubMark from '$lib/components/auth/github-mark.svelte';
	import AppleButton from '$lib/components/auth/apple-button.svelte';
	import AppleMark from '$lib/components/auth/apple-mark.svelte';
	import { auth, type SocialConnection, type SocialProvider } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR, PROVIDER_ERROR } from '$lib/account-copy.js';
	import { syncProfileFromProvider } from '$lib/profile.js';

	interface ProviderMeta {
		id: SocialProvider;
		name: string;
		/** Brand colour for the avatar fallback chip. */
		brandClass: string;
	}
	const PROVIDERS: ProviderMeta[] = [
		{ id: 'apple', name: 'Apple', brandClass: 'bg-black text-white' },
		{ id: 'discord', name: 'Discord', brandClass: 'bg-[#5865F2] text-white' },
		{ id: 'google', name: 'Google', brandClass: 'bg-[#1a73e8] text-white' },
		{ id: 'github', name: 'GitHub', brandClass: 'bg-[#1f2937] text-white' }
	];

	let accounts = $state<{ providerId: string; accountId: string }[]>([]);
	let profiles = $state<Record<SocialProvider, SocialConnection | null>>({
		discord: null,
		google: null,
		github: null,
		apple: null
	});
	let loading = $state(true);
	/** Which provider, if any, has an in-flight connect/disconnect. */
	let busy = $state<SocialProvider | null>(null);

	const linkedOf = (id: SocialProvider) => accounts.find((a) => a.providerId === id);
	// Disconnecting a provider is safe as long as some OTHER login remains
	// (another social account or the email/password `credential`).
	const hasOtherLogin = (id: SocialProvider) => accounts.some((a) => a.providerId !== id);
	// Show a provider only if it's already connected, or the server has it
	// configured (so we never render a "Connect X" the backend would reject) —
	// same gating the login/signup pages apply.
	const visible = $derived(PROVIDERS.filter((p) => !!linkedOf(p.id) || auth.socialProviders[p.id]));

	// Every catch here reads the reason through `errorMessage` rather than
	// `e.message` — for a `PendiApiError` that string is the wire line, status
	// code and route included. Surfacing the reason discloses nothing on this
	// page: the caller is signed in AS the account being changed, so a refusal
	// only ever describes the person's own links back to them. It is also where
	// the one reason worth reading lives — Better Auth answers the last-remaining
	// login with "You can't unlink your last account", and a person who cannot
	// see that just presses Disconnect again.
	async function load() {
		loading = true;
		try {
			await auth.ensureSocialProviders();
			accounts = await auth.listLinkedAccounts();
			// Fetch each connected provider's profile (avatar/name/handle/email) on
			// demand; null if it can't be retrieved — the card still shows a basic
			// connected state.
			const next: Record<SocialProvider, SocialConnection | null> = {
				discord: null,
				google: null,
				github: null,
				apple: null
			};
			for (const p of PROVIDERS) {
				const a = linkedOf(p.id);
				if (a) next[p.id] = await auth.socialAccountInfo(p.id, a.accountId);
			}
			profiles = next;
		} catch (e) {
			toast.error(errorMessage(e, ACCOUNT_ERROR.loadConnections));
		} finally {
			loading = false;
		}
	}

	async function connect(p: ProviderMeta) {
		busy = p.id;
		try {
			// Web navigates the tab to the provider and back; native opens the browser.
			if (p.id === 'discord') await auth.linkDiscord();
			else if (p.id === 'google') await auth.linkGoogle();
			else if (p.id === 'apple') await auth.linkApple();
			else await auth.linkGitHub();
		} catch (e) {
			toast.error(errorMessage(e, PROVIDER_ERROR.connect(p.name)));
		} finally {
			// Native returns here without navigating away (the deep link finishes
			// linking), so always clear — else the button stays stuck.
			busy = null;
		}
	}

	async function disconnect(p: ProviderMeta) {
		const a = linkedOf(p.id);
		if (!a) return;
		busy = p.id;
		try {
			if (p.id === 'discord') await auth.unlinkDiscord(a.accountId);
			else if (p.id === 'google') await auth.unlinkGoogle(a.accountId);
			else if (p.id === 'apple') await auth.unlinkApple(a.accountId);
			else await auth.unlinkGitHub(a.accountId);
			toast.success(`${p.name} disconnected.`);
			await load();
		} catch (e) {
			toast.error(errorMessage(e, PROVIDER_ERROR.disconnect(p.name)));
		} finally {
			busy = null;
		}
	}

	// Pull the provider's name + photo into the Pendi profile (email untouched);
	// only fields the provider actually supplies are updated.
	async function syncProfile(p: ProviderMeta) {
		busy = p.id;
		try {
			const { name, avatar } = await syncProfileFromProvider(p.id);
			const updated = [name && 'name', avatar && 'photo'].filter(Boolean);
			toast.success(
				updated.length
					? `Synced your ${updated.join(' and ')} from ${p.name}.`
					: `Nothing new to sync from ${p.name}.`
			);
		} catch (e) {
			toast.error(errorMessage(e, PROVIDER_ERROR.sync(p.name)));
		} finally {
			busy = null;
		}
	}

	onMount(() => {
		// Web linking returns here with ?linked=<provider> — confirm it landed.
		const linked = page.url.searchParams.get('linked');
		const meta = PROVIDERS.find((p) => p.id === linked);
		if (meta) toast.success(`${meta.name} connected.`);
		void load();
	});
</script>

<!-- Render only once we know both the linked accounts and which providers the
     server offers, and only when there's at least one to show (connected or
     connectable) — otherwise the whole section stays hidden. -->
{#if !loading && visible.length}
	<section class="mt-10 space-y-3">
		<div class="space-y-1">
			<h2 class="font-medium">Connected accounts</h2>
			<p class="text-sm text-muted-foreground">
				Link a social account to sign in with one tap. Your email and password keep working either
				way.
			</p>
		</div>

		<div class="space-y-3">
			{#each visible as p (p.id)}
				{@const account = linkedOf(p.id)}
				{@const profile = profiles[p.id]}
				{@const initial = (profile?.name ?? p.name).trim().slice(0, 1).toUpperCase() || p.name[0]}
				<div class="rounded-xl border p-4">
					{#if account}
						<div class="flex items-center justify-between gap-3">
							<div class="flex min-w-0 items-center gap-3">
								<Avatar.Root class="size-11 shrink-0">
									{#if profile?.avatar}
										<Avatar.Image
											src={profile.avatar}
											alt={profile.name}
											referrerpolicy="no-referrer"
										/>
									{/if}
									<Avatar.Fallback class={p.brandClass}>{initial}</Avatar.Fallback>
								</Avatar.Root>
								<div class="min-w-0">
									<div class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
										{#if p.id === 'discord'}
											<DiscordMark class="size-3.5 text-[#5865F2]" />
										{:else if p.id === 'google'}
											<GoogleMark class="size-3.5" />
										{:else if p.id === 'apple'}
											<AppleMark class="size-3.5" />
										{:else}
											<GithubMark class="size-3.5" />
										{/if}
										{p.name}
									</div>
									<p class="truncate font-medium leading-tight">{profile?.name ?? 'Connected'}</p>
									<p class="truncate text-sm text-muted-foreground">
										{#if profile?.username}@{profile.username}{/if}{#if profile?.username && profile?.email}
											·
										{/if}{profile?.email ?? ''}
									</p>
								</div>
							</div>
							<div class="flex shrink-0 flex-col gap-2">
								<Button
									variant="outline"
									size="sm"
									onclick={() => syncProfile(p)}
									disabled={busy !== null}
								>
									Sync profile
								</Button>
								<Button
									variant="ghost"
									size="sm"
									onclick={() => disconnect(p)}
									disabled={busy !== null || !hasOtherLogin(p.id)}
								>
									Disconnect
								</Button>
							</div>
						</div>
						{#if !hasOtherLogin(p.id)}
							<p class="mt-2 text-xs text-muted-foreground">
								This is your only way to sign in, so it can't be disconnected.
							</p>
						{/if}
					{:else if p.id === 'discord'}
						<DiscordButton
							label="Connect Discord"
							loading={busy === 'discord'}
							onclick={() => connect(p)}
						/>
					{:else if p.id === 'google'}
						<GoogleButton
							label="Connect Google"
							loading={busy === 'google'}
							onclick={() => connect(p)}
						/>
					{:else if p.id === 'apple'}
						<AppleButton
							label="Connect Apple"
							loading={busy === 'apple'}
							onclick={() => connect(p)}
						/>
					{:else}
						<GithubButton
							label="Connect GitHub"
							loading={busy === 'github'}
							onclick={() => connect(p)}
						/>
					{/if}
				</div>
			{/each}
		</div>
	</section>
{/if}
