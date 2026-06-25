<script lang="ts">
	// Explains why speak-to-dictate couldn't run, with a fix tailored to the cause
	// (blocked permission, a browser with no speech service, no network, no mic).
	// Typing is always available, so this never blocks the user — it just guides.
	import { MicOff } from '@lucide/svelte';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';

	let {
		open = $bindable(false),
		code = '',
		native = false,
		onretry
	}: {
		open?: boolean;
		/** The SpeechRecognition error code that triggered this. */
		code?: string;
		/** Native (Tauri) backend — use OS-settings guidance, not browser/Chrome tips. */
		native?: boolean;
		/** Re-attempt dictation (shown only for recoverable causes). */
		onretry?: () => void;
	} = $props();

	interface Content {
		title: string;
		body: string;
		steps?: string[];
		recommendBrowser: boolean;
		canRetry: boolean;
	}

	const CONTENT: Record<string, Content> = {
		'not-allowed': {
			title: 'Microphone access is off',
			body: 'Pendi needs permission to use your microphone to dictate. Allow it for this site, then try again.',
			steps: [
				'Click the microphone (or lock/tune) icon in your browser’s address bar and set Microphone to Allow.',
				'On a Mac, also check System Settings → Privacy & Security → Microphone and enable your browser.',
				'Reload the page if the prompt doesn’t reappear.'
			],
			recommendBrowser: false,
			canRetry: true
		},
		'service-not-allowed': {
			title: 'Dictation isn’t available in this browser',
			body: 'This browser doesn’t offer a speech‑to‑text service, so dictation can’t run here. It works in Google Chrome and Safari — or you can just type your message.',
			recommendBrowser: true,
			canRetry: false
		},
		network: {
			title: 'Couldn’t reach the speech service',
			body: 'Dictation needs to reach your browser’s speech service and it didn’t respond. Check your connection and try again. If it keeps failing, Google Chrome or Safari are the most reliable.',
			recommendBrowser: true,
			canRetry: true
		},
		'audio-capture': {
			title: 'No microphone found',
			body: 'We couldn’t find a microphone to dictate with. Connect or enable one, then try again.',
			recommendBrowser: false,
			canRetry: true
		}
	};

	const FALLBACK: Content = {
		title: 'Dictation stopped',
		body: 'Dictation stopped unexpectedly. You can keep typing, or try Google Chrome or Safari for the most reliable experience.',
		recommendBrowser: true,
		canRetry: true
	};

	/** OS-settings guidance for native (no address bar / browser to point at). */
	const NATIVE_PERMISSION_STEPS = [
		'Open your device’s Settings and find Pendi.',
		'Turn on Microphone — and Speech Recognition on iOS.',
		'Come back to Pendi and tap Try again.'
	];

	const c = $derived.by<Content>(() => {
		const base = CONTENT[code] ?? FALLBACK;
		if (!native) return base;
		// Native: point at the OS Settings app and drop the browser framing/tip.
		if (code === 'not-allowed') {
			return { ...base, steps: NATIVE_PERMISSION_STEPS, recommendBrowser: false };
		}
		if (code === 'service-not-allowed') {
			return {
				title: 'Dictation isn’t available on this device',
				body: 'Speech recognition isn’t available here. You can type your message instead.',
				recommendBrowser: false,
				canRetry: false
			};
		}
		return { ...base, recommendBrowser: false };
	});

	function retry() {
		open = false;
		onretry?.();
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<div
				class="mb-1 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
			>
				<MicOff class="size-5" />
			</div>
			<Dialog.Title>{c.title}</Dialog.Title>
			<Dialog.Description>{c.body}</Dialog.Description>
		</Dialog.Header>

		{#if c.steps?.length}
			<ol class="space-y-2 text-sm text-muted-foreground">
				{#each c.steps as step, i (i)}
					<li class="flex gap-2.5">
						<span
							class="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary"
						>
							{i + 1}
						</span>
						<span>{step}</span>
					</li>
				{/each}
			</ol>
		{/if}

		{#if c.recommendBrowser}
			<p class="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
				Tip: open Pendi in <span class="font-medium text-foreground">Chrome</span> or
				<span class="font-medium text-foreground">Safari</span> for reliable dictation. Everywhere else
				you can still type your message.
			</p>
		{/if}

		<Dialog.Footer class="gap-2 sm:gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Got it</Button>
			{#if c.canRetry && onretry}
				<Button type="button" onclick={retry}>Try again</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
