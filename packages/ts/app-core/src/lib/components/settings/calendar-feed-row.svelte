<script lang="ts">
	import type { CalendarFeedResponse } from '@pendi/types';
	import { CalendarDays, ChevronRight, Check, Copy, RefreshCw } from '@lucide/svelte';
	import { toast } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import Notice from '@pendi/ui/notice';
	import { Skeleton } from '@pendi/ui/skeleton';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { api } from '$lib/api.js';

	// Subscribing to your Pendi plan from another calendar app.
	//
	// This used to be a bare `<a href>` to the bearer-authenticated
	// /plans/calendar.ics. That only ever worked in a browser tab that happened
	// to be carrying the session cookie: in the native app the link opens an
	// external browser with no credentials at all (401), and no calendar app on
	// earth can send a bearer token, so pasting it anywhere useful also 401'd.
	//
	// The subscription URL is now a token-authenticated feed the user COPIES.
	// The token is the credential, so the only way to revoke it is to mint a new
	// one — which is what "Get a fresh link" does, and why it confirms first.

	let open = $state(false);
	let feed = $state<CalendarFeedResponse | undefined>(undefined);
	let loadError = $state(false);
	let loading = $state(false);
	let confirming = $state(false);
	let rotating = $state(false);
	let copied = $state<'webcal' | 'https' | undefined>(undefined);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	// The server derives the URL from the request that asked for it (correct
	// host + prefix behind any proxy). The client-side builder is the fallback
	// for anything that answers without one.
	const httpsUrl = $derived(
		feed ? (/^https?:\/\//.test(feed.url) ? feed.url : api.calendarFeedUrl(feed.token)) : ''
	);
	// `webcal:` is plain https with the scheme swapped — it's what makes Apple
	// Calendar / Outlook offer "subscribe" instead of a one-off download. Derive
	// it, never hardcode a host.
	const webcalUrl = $derived(httpsUrl.replace(/^https?:\/\//, 'webcal://'));

	async function load() {
		if (feed || loading) return;
		loading = true;
		loadError = false;
		try {
			feed = await api.getCalendarFeed();
		} catch {
			loadError = true;
		} finally {
			loading = false;
		}
	}

	function onOpenChange(v: boolean) {
		open = v;
		if (v) void load();
		else confirming = false;
	}

	async function copy(which: 'webcal' | 'https') {
		const value = which === 'webcal' ? webcalUrl : httpsUrl;
		if (!value) return;
		try {
			await navigator.clipboard.writeText(value);
			copied = which;
			clearTimeout(copyTimer);
			copyTimer = setTimeout(() => (copied = undefined), 1500);
		} catch {
			// Clipboard blocked (insecure context, or the user said no). The URL is
			// on screen in a selectable field, so this is a nudge, not a failure.
			toast.info('Copying is blocked here — select the link and copy it by hand.');
		}
	}

	async function rotate() {
		rotating = true;
		try {
			feed = await api.rotateCalendarFeed();
			confirming = false;
			toast.success('Fresh link ready. Add it wherever you subscribe.');
		} catch {
			toast.error('That did not go through. Give it another go in a moment.');
		} finally {
			rotating = false;
		}
	}
</script>

<button
	type="button"
	onclick={() => onOpenChange(true)}
	class="flex w-full items-center gap-3.5 p-3.5 text-left transition-colors hover:bg-muted/50"
>
	<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
		<CalendarDays class="size-[18px]" />
	</span>
	<p class="min-w-0 flex-1 truncate font-medium">Subscribe to your calendar</p>
	<ChevronRight class="size-5 shrink-0 text-muted-foreground" />
</button>

<ResponsiveModal
	{open}
	{onOpenChange}
	title="Subscribe to your calendar"
	description="Your plan, kept up to date in whichever calendar you already live in."
>
	<div class="space-y-5">
		{#if loading}
			<div class="space-y-3">
				<Skeleton class="h-4 w-40" />
				<Skeleton class="h-10 w-full" />
				<Skeleton class="h-4 w-40" />
				<Skeleton class="h-10 w-full" />
			</div>
		{:else if loadError}
			<Notice variant="warning" title="Could not load your link">
				<p>Nothing is broken on your end — try again in a moment.</p>
			</Notice>
			<Button variant="outline" onclick={() => void load()}>Try again</Button>
		{:else if feed}
			<div class="space-y-2">
				<Label for="calendar-feed-webcal">One-tap subscribe</Label>
				<div class="flex items-center gap-2">
					<Input
						id="calendar-feed-webcal"
						readonly
						value={webcalUrl}
						onfocus={(e) => e.currentTarget.select()}
						class="font-mono text-xs"
					/>
					<Button
						variant="outline"
						size="icon"
						aria-label="Copy the webcal link"
						onclick={() => void copy('webcal')}
					>
						{#if copied === 'webcal'}<Check class="size-4" />{:else}<Copy class="size-4" />{/if}
					</Button>
				</div>
				<p class="text-sm text-muted-foreground">
					Apple Calendar and Outlook recognise this one and offer to subscribe straight away.
				</p>
			</div>

			<div class="space-y-2">
				<Label for="calendar-feed-https">Or paste this link</Label>
				<div class="flex items-center gap-2">
					<Input
						id="calendar-feed-https"
						readonly
						value={httpsUrl}
						onfocus={(e) => e.currentTarget.select()}
						class="font-mono text-xs"
					/>
					<Button
						variant="outline"
						size="icon"
						aria-label="Copy the https link"
						onclick={() => void copy('https')}
					>
						{#if copied === 'https'}<Check class="size-4" />{:else}<Copy class="size-4" />{/if}
					</Button>
				</div>
				<p class="text-sm text-muted-foreground">
					Google Calendar asks for this one, under “Other calendars → From URL”.
				</p>
			</div>

			<div class="space-y-2 border-t pt-4">
				<p class="text-sm text-muted-foreground">
					Treat the link like a key — anyone who has it can read your plan. If it has been somewhere
					you would rather it hadn't, swap it for a new one.
				</p>
				{#if confirming}
					<Notice title="This replaces the link you have now">
						<p>
							Anywhere you already subscribed will quietly stop updating until you add the new link
							there. Nothing else about your plan changes.
						</p>
					</Notice>
					<div class="flex flex-wrap gap-2">
						<Button onclick={() => void rotate()} disabled={rotating}>
							{rotating ? 'Making one…' : 'Yes, get a fresh link'}
						</Button>
						<Button variant="ghost" onclick={() => (confirming = false)} disabled={rotating}>
							Keep the current one
						</Button>
					</div>
				{:else}
					<Button variant="outline" onclick={() => (confirming = true)}>
						<RefreshCw class="size-4" />
						Get a fresh link
					</Button>
				{/if}
			</div>
		{/if}
	</div>
</ResponsiveModal>
