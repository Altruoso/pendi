<script lang="ts">
	// Native Advanced: the shared page (App lock, cross-platform) plus the native
	// on-device extra — Bring Your Own Keys. BYOK only makes sense in on-device
	// mode (the user runs AI client-side with their own provider key), so it's
	// gated to that mode; the hosted/self-hosted paths keep keys on the server.
	import SettingsAdvanced from '@pendi/app-core/pages/settings/advanced';
	import { runtime } from '@pendi/app-core';
	import { KeyRound, ShieldCheck, Loader2, Clapperboard } from '@lucide/svelte';
	import { toast } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { byok } from '$lib/byok.svelte';
	import { createBrowserAnthropic } from '@pendi/agent';
	import { nativeFetch } from '$lib/native-fetch';

	let key = $state('');
	let model = $state(byok.chatModel ?? '');
	let testing = $state(false);
	let saving = $state(false);

	// Media data keys (film/TV via TMDB, games via IGDB's Twitch app). Empty
	// fields leave any saved value untouched, mirroring the Anthropic key.
	let tmdbKey = $state('');
	let igdbId = $state('');
	let igdbSecret = $state('');
	let savingMedia = $state(false);

	async function test() {
		const apiKey = key.trim() || byok.anthropic;
		if (!apiKey) {
			toast('Enter a key to test.');
			return;
		}
		testing = true;
		try {
			const client = createBrowserAnthropic({ apiKey, fetch: await nativeFetch() });
			await client.messages.create({
				model: model.trim() || byok.model,
				max_tokens: 1,
				messages: [{ role: 'user', content: 'Hi' }]
			});
			toast.success('Key works — on-device chat is good to go.');
		} catch (e) {
			toast.error("That key didn't work.", {
				description: (e as Error).message.slice(0, 160)
			});
		} finally {
			testing = false;
		}
	}

	async function save() {
		saving = true;
		try {
			// An empty key field leaves any saved key untouched (use Remove to
			// clear); the model override always saves.
			await byok.set({ chatModel: model, ...(key.trim() ? { anthropic: key } : {}) });
			key = '';
			toast.success('Saved.');
		} finally {
			saving = false;
		}
	}

	async function remove() {
		// Just the chat key — media keys are removed from their own section.
		await byok.set({ anthropic: '', chatModel: '' });
		key = '';
		model = '';
		toast('Key removed.', { description: 'On-device chat is off until you add one again.' });
	}

	async function saveMedia() {
		savingMedia = true;
		try {
			await byok.set({
				...(tmdbKey.trim() ? { tmdb: tmdbKey } : {}),
				...(igdbId.trim() ? { igdbClientId: igdbId } : {}),
				...(igdbSecret.trim() ? { igdbClientSecret: igdbSecret } : {})
			});
			tmdbKey = '';
			igdbId = '';
			igdbSecret = '';
			// IGDB needs both halves; nudge if only one ended up set.
			if (!byok.hasIgdb && (byok.igdbClientId || byok.igdbClientSecret)) {
				toast('Saved.', {
					description: 'IGDB needs both the Client ID and Secret before games light up.'
				});
			} else {
				toast.success('Saved.');
			}
		} finally {
			savingMedia = false;
		}
	}

	async function removeMedia() {
		await byok.set({ tmdb: '', igdbClientId: '', igdbClientSecret: '' });
		tmdbKey = '';
		igdbId = '';
		igdbSecret = '';
		toast('Media keys removed.', { description: 'AniList, Open Library and HLTB still work.' });
	}
</script>

<SettingsAdvanced>
	{#if runtime.mode() === 'on-device'}
		<!-- Bring Your Own Keys — on-device mode only. -->
		<section class="mt-4 space-y-4 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<KeyRound class="size-5 text-muted-foreground" />
				<div>
					<p class="font-medium">Anthropic API key</p>
					<p class="text-sm text-muted-foreground">
						Powers on-device chat and AI. {byok.hasChat
							? 'A key is saved — enter a new one to replace it.'
							: 'Without it, the deterministic planner still works everywhere.'}
					</p>
				</div>
				{#if byok.hasChat}
					<span class="ml-auto flex items-center gap-1 text-sm text-primary">
						<ShieldCheck class="size-4" /> Saved
					</span>
				{/if}
			</div>

			<div class="space-y-2">
				<Label for="anthropic-key">{byok.hasChat ? 'Replace key' : 'Key'}</Label>
				<Input
					id="anthropic-key"
					type="password"
					autocomplete="off"
					placeholder="sk-ant-…"
					bind:value={key}
				/>
				<!-- Honest, accurate security note (no false network scare). -->
				<p class="text-sm text-muted-foreground">
					Sent only to Anthropic, encrypted in transit (HTTPS) — your network can't read it. The
					real consideration is that this is a billing-capable key stored on this device. If you'd
					rather not keep a billing key on your devices, run your own Pendi API and keep the key on
					the server instead.
				</p>
			</div>

			<div class="space-y-2">
				<Label for="chat-model">
					Chat model <span class="text-muted-foreground">(optional)</span>
				</Label>
				<Input
					id="chat-model"
					autocomplete="off"
					placeholder="claude-opus-4-8"
					bind:value={model}
				/>
				<p class="text-sm text-muted-foreground">Leave blank for the default ({byok.model}).</p>
			</div>

			<div class="flex flex-wrap gap-2">
				<Button onclick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
				<Button variant="outline" onclick={test} disabled={testing}>
					{#if testing}<Loader2 class="size-4 animate-spin" />{/if}
					Test key
				</Button>
				{#if byok.hasChat}
					<Button variant="ghost" class="text-destructive" onclick={remove}>Remove</Button>
				{/if}
			</div>
		</section>

		<!-- Media data keys — low-stakes, free, rate-limited providers. -->
		<section class="mt-4 space-y-4 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<Clapperboard class="size-5 text-muted-foreground" />
				<div>
					<p class="font-medium">Media data keys</p>
					<p class="text-sm text-muted-foreground">
						Optional keys that fill in your watchlist. TMDB covers film and TV, IGDB (a free Twitch
						app) covers games. AniList, Open Library and How Long to Beat already work without any
						key. These are free, rate-limited keys with little at stake, so you can enter them
						directly.
					</p>
				</div>
			</div>

			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<Label for="tmdb-key">TMDB API key</Label>
					{#if byok.hasTmdb}
						<span class="flex items-center gap-1 text-sm text-primary">
							<ShieldCheck class="size-4" /> Saved
						</span>
					{/if}
				</div>
				<Input
					id="tmdb-key"
					type="password"
					autocomplete="off"
					placeholder={byok.hasTmdb ? 'Enter a new key to replace it' : 'TMDB API key'}
					bind:value={tmdbKey}
				/>
				<p class="text-sm text-muted-foreground">
					From themoviedb.org, under Settings then API. Adds movies, TV, and release dates.
				</p>
			</div>

			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<Label for="igdb-id">IGDB (Twitch) Client ID</Label>
					{#if byok.hasIgdb}
						<span class="flex items-center gap-1 text-sm text-primary">
							<ShieldCheck class="size-4" /> Saved
						</span>
					{/if}
				</div>
				<Input
					id="igdb-id"
					autocomplete="off"
					placeholder={byok.hasIgdb ? 'Enter a new ID to replace it' : 'Client ID'}
					bind:value={igdbId}
				/>
			</div>

			<div class="space-y-2">
				<Label for="igdb-secret">IGDB (Twitch) Client Secret</Label>
				<Input
					id="igdb-secret"
					type="password"
					autocomplete="off"
					placeholder={byok.hasIgdb ? 'Enter a new secret to replace it' : 'Client Secret'}
					bind:value={igdbSecret}
				/>
				<p class="text-sm text-muted-foreground">
					IGDB uses Twitch's login. Create a free app at dev.twitch.tv, under Applications, to get a
					Client ID and Secret (you need both). Adds game metadata and box art.
				</p>
			</div>

			<div class="flex flex-wrap gap-2">
				<Button onclick={saveMedia} disabled={savingMedia}>
					{savingMedia ? 'Saving…' : 'Save'}
				</Button>
				{#if byok.hasTmdb || byok.igdbClientId || byok.igdbClientSecret}
					<Button variant="ghost" class="text-destructive" onclick={removeMedia}>Remove</Button>
				{/if}
			</div>
		</section>
	{/if}
</SettingsAdvanced>
