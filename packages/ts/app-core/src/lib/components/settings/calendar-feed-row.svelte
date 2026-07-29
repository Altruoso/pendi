<script lang="ts">
	import type { CalendarFeedResponse } from '@pendi/types';
	import { CalendarDays, ChevronRight, ChevronDown, Check, Copy, RefreshCw } from '@lucide/svelte';
	import { toast } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import Notice from '@pendi/ui/notice';
	import { Skeleton } from '@pendi/ui/skeleton';
	import { Switch } from '@pendi/ui/switch';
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
	//
	// There are TWO of those links, and they live in ONE row on purpose. The
	// private one carries the whole plan; the busy-only one carries nothing but
	// the shape of the day. Two settings rows with near-identical names is a
	// coin flip every time someone goes looking; sitting the two sections one
	// above the other is what makes the difference legible. Collapsed sections
	// keep the modal short (CLAUDE.md: group a tall modal, don't let it scroll
	// into a wall).

	type CopyTarget = 'webcal' | 'https' | 'busyWebcal' | 'busyHttps';

	let open = $state(false);
	let feed = $state<CalendarFeedResponse | undefined>(undefined);
	let loadError = $state(false);
	let loading = $state(false);
	let confirming = $state(false);
	let rotating = $state(false);
	let copied = $state<CopyTarget | undefined>(undefined);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	// The private link is what almost everyone opened this for, so it starts
	// open. The busy link is a deliberate second choice and stays folded — until
	// it is already switched on, in which case the reason someone is here is
	// usually to copy or retire it (see `load`).
	let privateOpen = $state(true);
	let busyOpen = $state(false);

	// The busy link's own state. `busyOn` mirrors "the server sent a publicToken"
	// and is re-synced from every response through `applyFeed`. Owning it locally
	// rather than reading `feed` straight into the Switch is what lets the OFF
	// path put the toggle back while the user answers the confirm, and what lets
	// a failed call revert it.
	let busyOn = $state(false);
	let busyPending = $state(false);
	let busyConfirmingOff = $state(false);
	let busyConfirmingRotate = $state(false);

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

	// Same two rules for the busy link. A token is only present while the link is
	// switched on, so an empty string here means "there is nothing to show yet".
	const busyHttpsUrl = $derived(
		feed?.publicToken
			? /^https?:\/\//.test(feed.publicUrl ?? '')
				? (feed.publicUrl ?? '')
				: api.calendarPublicFeedUrl(feed.publicToken)
			: ''
	);
	const busyWebcalUrl = $derived(busyHttpsUrl.replace(/^https?:\/\//, 'webcal://'));

	/** Every response lands here, so the toggle can never drift from the server. */
	function applyFeed(next: CalendarFeedResponse) {
		feed = next;
		busyOn = !!next.publicToken;
	}

	async function load() {
		if (feed || loading) return;
		loading = true;
		loadError = false;
		try {
			applyFeed(await api.getCalendarFeed());
			// Only on the first read: if the busy link is already live, show it
			// rather than making someone hunt for the thing they turned on.
			busyOpen = busyOn;
		} catch {
			loadError = true;
		} finally {
			loading = false;
		}
	}

	function onOpenChange(v: boolean) {
		open = v;
		if (v) void load();
		else {
			confirming = false;
			busyConfirmingOff = false;
			busyConfirmingRotate = false;
		}
	}

	function urlFor(which: CopyTarget): string {
		if (which === 'webcal') return webcalUrl;
		if (which === 'https') return httpsUrl;
		if (which === 'busyWebcal') return busyWebcalUrl;
		return busyHttpsUrl;
	}

	async function copy(which: CopyTarget) {
		const value = urlFor(which);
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
			applyFeed(await api.rotateCalendarFeed());
			confirming = false;
			toast.success('Fresh link ready. Add it wherever you subscribe.');
		} catch {
			toast.error('That did not go through. Give it another go in a moment.');
		} finally {
			rotating = false;
		}
	}

	function onBusyToggle(next: boolean) {
		if (next) {
			void setBusy(true);
			return;
		}
		// Off is a revocation: whoever subscribed stops getting updates. Put the
		// toggle back where it was and ask first.
		busyOn = true;
		busyConfirmingRotate = false;
		busyConfirmingOff = true;
	}

	async function setBusy(on: boolean) {
		busyPending = true;
		try {
			applyFeed(on ? await api.enableCalendarPublicFeed() : await api.disableCalendarPublicFeed());
			busyConfirmingOff = false;
			busyConfirmingRotate = false;
			toast.success(
				on ? 'Busy-only link ready. Share it wherever you like.' : 'Busy-only link retired.'
			);
		} catch {
			busyOn = !on;
			toast.error('That did not go through. Give it another go in a moment.');
		} finally {
			busyPending = false;
		}
	}

	async function rotateBusy() {
		busyPending = true;
		try {
			applyFeed(await api.rotateCalendarPublicFeed());
			busyConfirmingRotate = false;
			toast.success('Busy-only link ready. Share it wherever you like.');
		} catch {
			toast.error('That did not go through. Give it another go in a moment.');
		} finally {
			busyPending = false;
		}
	}
</script>

{#snippet linkField(f: {
	id: string;
	label: string;
	value: string;
	which: CopyTarget;
	copyLabel: string;
	hint: string;
})}
	<div class="space-y-2">
		<Label for={f.id}>{f.label}</Label>
		<div class="flex items-center gap-2">
			<Input
				id={f.id}
				readonly
				value={f.value}
				onfocus={(e) => e.currentTarget.select()}
				class="font-mono text-xs"
			/>
			<Button
				variant="outline"
				size="icon"
				aria-label={f.copyLabel}
				onclick={() => void copy(f.which)}
			>
				{#if copied === f.which}<Check class="size-4" />{:else}<Copy class="size-4" />{/if}
			</Button>
		</div>
		<p class="text-sm text-muted-foreground">{f.hint}</p>
	</div>
{/snippet}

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
	description="Your plan, kept up to date in whichever calendar you already live in — plus a busy-only link you can share."
>
	<div class="space-y-3">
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
			<Collapsible.Root bind:open={privateOpen} class="rounded-lg border">
				<Collapsible.Trigger class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
					<ChevronDown
						class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {privateOpen
							? ''
							: '-rotate-90'}"
					/>
					<span class="shrink-0 text-sm font-medium">Your private link</span>
					<span class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
						Everything on your plan
					</span>
				</Collapsible.Trigger>
				<Collapsible.Content class="space-y-5 px-3 pt-1 pb-3">
					{@render linkField({
						id: 'calendar-feed-webcal',
						label: 'One-tap subscribe',
						value: webcalUrl,
						which: 'webcal',
						copyLabel: 'Copy the webcal link',
						hint: 'Apple Calendar and Outlook recognise this one and offer to subscribe straight away.'
					})}
					{@render linkField({
						id: 'calendar-feed-https',
						label: 'Or paste this link',
						value: httpsUrl,
						which: 'https',
						copyLabel: 'Copy the https link',
						hint: 'Google Calendar asks for this one, under “Other calendars → From URL”.'
					})}

					<div class="space-y-2 border-t pt-4">
						<p class="text-sm text-muted-foreground">
							Treat the link like a key — anyone who has it can read your plan. If it has been
							somewhere you would rather it hadn't, swap it for a new one.
						</p>
						{#if confirming}
							<Notice title="This replaces the link you have now">
								<p>
									Anywhere you already subscribed will quietly stop updating until you add the new
									link there. Nothing else about your plan changes.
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
				</Collapsible.Content>
			</Collapsible.Root>

			<Collapsible.Root bind:open={busyOpen} class="rounded-lg border">
				<Collapsible.Trigger class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
					<ChevronDown
						class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {busyOpen
							? ''
							: '-rotate-90'}"
					/>
					<span class="shrink-0 text-sm font-medium">A busy-only link</span>
					<span class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
						Just the shape of your day
					</span>
				</Collapsible.Trigger>
				<Collapsible.Content class="space-y-4 px-3 pt-1 pb-3">
					<!-- The Switch sits in the body, never in the trigger: a control inside
					     a collapsible header is two click targets fighting over one tap. -->
					<div class="flex items-start justify-between gap-4">
						<Label for="calendar-busy-toggle" class="pt-0.5 font-medium">
							Share a busy-only link
						</Label>
						<Switch
							id="calendar-busy-toggle"
							bind:checked={busyOn}
							disabled={busyPending}
							onCheckedChange={onBusyToggle}
						/>
					</div>
					<!-- Always on screen, on or off. Someone deciding whether to send this
					     to a colleague needs to know what it leaves out BEFORE they send
					     it: a busy feed missing imported meetings reads as "free" at a
					     time they are not. -->
					<p class="text-sm text-muted-foreground">
						For anyone who just needs to know when you're free. Every block reads simply Busy — no
						titles, no notes, nothing about what you're doing.
					</p>
					<p class="text-sm text-muted-foreground">
						It shows your Pendi plan only — meetings you've brought in from another calendar aren't
						in it. So this link can say you're free at a time one of those has you booked. Worth
						knowing before you send it to someone who'll plan around it.
					</p>

					{#if busyConfirmingOff}
						<Notice>
							<p>
								Turning this off retires the link right away. Anywhere it's subscribed will quietly
								stop updating. Turning it back on later gives you a brand-new link.
							</p>
						</Notice>
						<div class="flex flex-wrap gap-2">
							<Button onclick={() => void setBusy(false)} disabled={busyPending}>
								{busyPending ? 'Turning it off…' : 'Yes, turn it off'}
							</Button>
							<Button
								variant="ghost"
								onclick={() => (busyConfirmingOff = false)}
								disabled={busyPending}
							>
								Keep sharing it
							</Button>
						</div>
					{/if}

					{#if busyOn && busyHttpsUrl}
						{@render linkField({
							id: 'calendar-busy-webcal',
							label: 'One-tap subscribe',
							value: busyWebcalUrl,
							which: 'busyWebcal',
							copyLabel: 'Copy the busy-only webcal link',
							hint: 'The one Apple Calendar and Outlook offer to subscribe to.'
						})}
						{@render linkField({
							id: 'calendar-busy-https',
							label: 'Or paste this link',
							value: busyHttpsUrl,
							which: 'busyHttps',
							copyLabel: 'Copy the busy-only https link',
							hint: 'The one Google Calendar asks for.'
						})}

						<Notice>
							<p>
								Anyone with this link can see it. Share it as widely, or as narrowly, as you like.
							</p>
						</Notice>

						<div class="space-y-2">
							{#if busyConfirmingRotate}
								<Notice title="This replaces the busy link you have now">
									<p>
										Anyone you have already sent it to will quietly stop seeing updates until you
										send them the new one. Your private link is untouched.
									</p>
								</Notice>
								<div class="flex flex-wrap gap-2">
									<Button onclick={() => void rotateBusy()} disabled={busyPending}>
										{busyPending ? 'Making one…' : 'Yes, get a fresh busy link'}
									</Button>
									<Button
										variant="ghost"
										onclick={() => (busyConfirmingRotate = false)}
										disabled={busyPending}
									>
										Keep the current one
									</Button>
								</div>
							{:else}
								<Button
									variant="outline"
									onclick={() => {
										busyConfirmingOff = false;
										busyConfirmingRotate = true;
									}}
									disabled={busyPending}
								>
									<RefreshCw class="size-4" />
									Get a fresh busy link
								</Button>
							{/if}
						</div>
					{/if}
				</Collapsible.Content>
			</Collapsible.Root>
		{/if}
	</div>
</ResponsiveModal>
