<script lang="ts">
	// Native Advanced: the shared page (App lock, cross-platform) plus the native
	// on-device extra — Bring Your Own Keys. BYOK only makes sense in on-device
	// mode (the user runs AI client-side with their own provider key), so it's
	// gated to that mode; the hosted/self-hosted paths keep keys on the server.
	import SettingsAdvanced from '@pendi/app-core/pages/settings/advanced';
	import { runtime } from '@pendi/app-core';
	import { KeyRound, ShieldCheck, Loader2 } from '@lucide/svelte';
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
		await byok.clear();
		key = '';
		model = '';
		toast('Key removed.', { description: 'On-device chat is off until you add one again.' });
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

		<section class="mt-4 space-y-2 rounded-xl border border-dashed p-4">
			<p class="text-sm font-medium">More provider keys are coming</p>
			<p class="text-sm text-muted-foreground">
				Soon you'll be able to add low-stakes data keys (TMDB, IGDB) here too. Those are free,
				rate-limited keys — little harm if exposed, and easy to rotate — so you can just enter them
				directly. They'll light up media tracking and release dates on-device.
			</p>
		</section>
	{/if}
</SettingsAdvanced>
