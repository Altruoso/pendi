<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { ChevronLeft, Send, Users, UserRound, Image, FileText } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Skeleton, SkeletonBlock, SkeletonRow } from '@pendi/ui/skeleton';
	import * as Tabs from '@pendi/ui/tabs';
	import type { Circle, FriendEdge, SendAttachment } from '@pendi/types';
	import type { SharedItem } from '$lib/share-bridge.js';
	import { runtime } from '$lib/runtime.js';
	import { api } from '$lib/api.js';
	import {
		uploadAttachment,
		isAttachmentAccepted,
		getMaxUploadBytes,
		loadUploadLimit
	} from '$lib/message-attachments.js';

	const MAX_RECIPIENTS = 5;

	// The native share bridge; undefined on web/desktop -> unsupported state.
	const bridge = runtime.share();
	const supported = !!bridge?.getPendingShares;

	let loading = $state(true);
	let items = $state<SharedItem[]>([]);
	let sending = $state(false);
	let unsub: (() => void) | undefined;

	type Target = { kind: 'dm' | 'circle'; id: string; label: string };
	let selected = $state<Target[]>([]);
	const atCap = $derived(selected.length >= MAX_RECIPIENTS);

	function isSel(kind: 'dm' | 'circle', id: string): boolean {
		return selected.some((s) => s.kind === kind && s.id === id);
	}
	function toggle(kind: 'dm' | 'circle', id: string, label: string, on: boolean) {
		if (on) {
			if (isSel(kind, id)) return;
			if (selected.length >= MAX_RECIPIENTS) {
				toast.error(`You can share with up to ${MAX_RECIPIENTS} at once.`);
				return;
			}
			selected = [...selected, { kind, id, label }];
		} else {
			selected = selected.filter((s) => !(s.kind === kind && s.id === id));
		}
	}

	// Circles + accepted friends, fetched together (errors fold to empty lists).
	async function loadAudience(): Promise<{ circles: Circle[]; friends: FriendEdge[] }> {
		try {
			const [c, f] = await Promise.all([api.getCircles(), api.getFriends()]);
			return { circles: c, friends: f.filter((e) => e.status === 'accepted') };
		} catch {
			return { circles: [], friends: [] };
		}
	}
	const audience = loadAudience();

	async function loadPending() {
		if (!bridge?.getPendingShares) return;
		try {
			const payload = await bridge.getPendingShares();
			// Dedup by id, preserving order (keep first) — the queue is the source of
			// truth and the onShare nudge may overlap with the launch read. The list is
			// capped tiny, so a plain findIndex pass beats pulling in a reactive Set.
			items = payload.items.filter((i, idx, arr) => arr.findIndex((o) => o.id === i.id) === idx);
		} catch {
			toast.error('Could not read the shared content.');
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		if (!supported) {
			loading = false;
			return;
		}
		// Refresh the live upload cap so oversize items are gated against the same
		// limit the server enforces (cached/idempotent).
		void loadUploadLimit();
		void (async () => {
			await loadPending();
			if (bridge?.onShare) {
				try {
					unsub = await bridge.onShare(() => void loadPending());
				} catch {
					/* best-effort nudge */
				}
			}
		})();
		return () => unsub?.();
	});

	const textItems = $derived(items.filter((i) => i.kind === 'text' || i.kind === 'url'));
	const fileItems = $derived(items.filter((i) => i.kind === 'image' || i.kind === 'file'));
	const composedText = $derived(
		textItems
			.map((i) => i.text ?? i.url ?? '')
			.filter(Boolean)
			.join('\n')
			.trim()
	);
	const canSend = $derived(supported && !sending && selected.length > 0 && items.length > 0);

	function prettySize(n?: number | null): string {
		if (!n) return '';
		if (n < 1024) return `${n} B`;
		if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
		return `${(n / (1024 * 1024)).toFixed(1)} MB`;
	}

	async function send() {
		if (!bridge || !canSend) return;
		sending = true;
		try {
			// Read each shared file's bytes ONCE (reused across recipients). Skip clearly
			// oversize items before pulling a big blob into memory; isAttachmentAccepted
			// (live cap + accepted MIME) is the final gate.
			const cap = getMaxUploadBytes();
			const files: File[] = [];
			let skipped = 0;
			for (const it of fileItems) {
				if (it.size && it.size > cap) {
					skipped++;
					continue;
				}
				try {
					const buf = await bridge.readSharedItem!(it.id);
					const file = new File([buf], it.name ?? 'shared', {
						type: it.mimeType ?? 'application/octet-stream'
					});
					if (isAttachmentAccepted(file)) {
						skipped++;
						continue;
					}
					files.push(file);
				} catch {
					skipped++;
				}
			}

			const text = composedText;
			if (!text && files.length === 0) {
				toast.error('Nothing to send.');
				return;
			}

			// Fan out with a fresh clientMsgId per target; tolerate per-target failure.
			// Upload a SEPARATE copy of each file per recipient so every message owns its
			// own attachment key: the server hard-deletes an upload when its message is
			// deleted, so a key shared across messages would 404 the other recipients.
			let ok = 0;
			let failed = 0;
			await Promise.all(
				selected.map(async (t) => {
					try {
						const attachments: SendAttachment[] = await Promise.all(
							files.map((f) => uploadAttachment(f))
						);
						const body = {
							...(text ? { text } : {}),
							...(attachments.length ? { attachments } : {}),
							clientMsgId: crypto.randomUUID()
						};
						if (t.kind === 'dm') await api.sendDirectMessage(t.id, body);
						else await api.sendCircleMessage(t.id, body);
						ok++;
					} catch {
						failed++;
					}
				})
			);

			if (skipped > 0) {
				toast.message(
					`${skipped} item${skipped === 1 ? '' : 's'} skipped (too large or unsupported).`
				);
			}

			if (ok > 0) {
				// Only drain the queue once at least one send landed; keep it on total
				// failure so the user can retry next launch.
				try {
					await bridge.clearPendingShares?.();
				} catch {
					/* leave the queue; not fatal */
				}
				toast.success(
					failed > 0
						? `Shared to ${ok}, ${failed} couldn't be reached.`
						: `Shared to ${ok} ${ok === 1 ? 'chat' : 'chats'}.`
				);
				await goto(resolve('/'), { replaceState: true });
			} else {
				toast.error('Could not send. Please try again.');
			}
		} finally {
			sending = false;
		}
	}

	async function cancel() {
		// Explicit dismissal: drain the queue so the share doesn't re-surface on the
		// next launch. A failed send keeps the queue and stays on this page for retry.
		try {
			await bridge?.clearPendingShares?.();
		} catch {
			/* not fatal */
		}
		void goto(resolve('/'), { replaceState: true });
	}
</script>

<!-- Viewport-fit column: a scrolling middle between a fixed header and the send
     bar, so it subtracts --app-chrome-top like every other one. The native shell
     hides its chrome here (the share target is its route), but the web shell's
     authRoutes list does NOT cover /share, so the verify banner can ride above
     this and push the column into a spurious page scroll. The var is 0 or unset
     everywhere else, which is the old min-h-dvh to the pixel. -->
<div class="mx-auto flex min-h-[calc(100dvh-var(--app-chrome-top,0px))] w-full max-w-xl flex-col">
	<header
		class="flex items-center gap-2 border-b px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
	>
		<Button variant="ghost" size="icon" onclick={cancel} aria-label="Back">
			<ChevronLeft class="size-5" />
		</Button>
		<h1 class="font-serif text-lg">Share on Pendi</h1>
	</header>

	{#if !supported}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
			<p class="text-sm text-muted-foreground">
				Sharing into Pendi is only available in the Pendi app on your phone.
			</p>
			<Button variant="outline" onclick={cancel}>Back to Pendi</Button>
		</div>
	{:else if loading}
		<!-- Skeletons shaped like the settled page (preview block + recipient rows). -->
		<div class="flex-1 space-y-5 p-4" aria-busy="true">
			<div class="space-y-2">
				<Skeleton class="h-4 w-20" />
				<SkeletonBlock class="h-20" />
			</div>
			<div class="space-y-2">
				<Skeleton class="h-4 w-16" />
				<SkeletonRow />
				<SkeletonRow />
				<SkeletonRow />
			</div>
		</div>
	{:else if items.length === 0}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
			<p class="text-sm text-muted-foreground">There's nothing waiting to be shared.</p>
			<Button variant="outline" onclick={cancel}>Back to Pendi</Button>
		</div>
	{:else}
		<div class="flex-1 space-y-5 overflow-y-auto p-4">
			<!-- Preview of what's being shared -->
			<section class="space-y-2">
				<p class="text-sm font-medium">Sharing</p>
				{#if composedText}
					<div class="rounded-xl border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap">
						{composedText}
					</div>
				{/if}
				{#if fileItems.length}
					<div class="space-y-1.5">
						{#each fileItems as it (it.id)}
							<div class="flex items-center gap-2.5 rounded-lg border p-2.5">
								{#if it.kind === 'image'}
									<Image class="size-4 shrink-0 text-muted-foreground" />
								{:else}
									<FileText class="size-4 shrink-0 text-muted-foreground" />
								{/if}
								<span class="min-w-0 flex-1 truncate text-sm">{it.name ?? 'Shared file'}</span>
								{#if it.size}
									<span class="shrink-0 text-xs text-muted-foreground">{prettySize(it.size)}</span>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</section>

			<!-- Recipient picker (<= 5 friends/circles) -->
			<section class="space-y-2">
				<div class="flex items-center justify-between">
					<p class="text-sm font-medium">Send to</p>
					<span class="text-xs text-muted-foreground">{selected.length}/{MAX_RECIPIENTS}</span>
				</div>

				<Tabs.Root value="friends" class="w-full">
					<Tabs.List class="w-full">
						<Tabs.Trigger value="friends" class="flex-1 gap-1.5">
							<UserRound class="size-4" /> Friends
						</Tabs.Trigger>
						<Tabs.Trigger value="circles" class="flex-1 gap-1.5">
							<Users class="size-4" /> Circles
						</Tabs.Trigger>
					</Tabs.List>

					<Tabs.Content value="friends" class="mt-2">
						{#await audience}
							<p class="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
						{:then { friends }}
							{#if friends.length}
								<div class="max-h-60 space-y-1 overflow-y-auto">
									{#each friends as f (f.user.id)}
										{@const sel = isSel('dm', f.user.id)}
										<label
											class="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
											class:cursor-pointer={sel || !atCap}
											class:opacity-50={!sel && atCap}
										>
											<Checkbox
												checked={sel}
												disabled={!sel && atCap}
												onCheckedChange={(v) => toggle('dm', f.user.id, f.user.name, v === true)}
											/>
											<span class="truncate text-sm">{f.user.name}</span>
										</label>
									{/each}
								</div>
							{:else}
								<p class="px-2 py-3 text-xs text-muted-foreground">No friends yet.</p>
							{/if}
						{/await}
					</Tabs.Content>

					<Tabs.Content value="circles" class="mt-2">
						{#await audience}
							<p class="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
						{:then { circles }}
							{#if circles.length}
								<div class="max-h-60 space-y-1 overflow-y-auto">
									{#each circles as c (c.id)}
										{@const sel = isSel('circle', c.id)}
										<label
											class="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
											class:cursor-pointer={sel || !atCap}
											class:opacity-50={!sel && atCap}
										>
											<Checkbox
												checked={sel}
												disabled={!sel && atCap}
												onCheckedChange={(v) => toggle('circle', c.id, c.name, v === true)}
											/>
											<span class="truncate text-sm">{c.emoji ?? '👥'} {c.name}</span>
										</label>
									{/each}
								</div>
							{:else}
								<p class="px-2 py-3 text-xs text-muted-foreground">No circles yet.</p>
							{/if}
						{/await}
					</Tabs.Content>
				</Tabs.Root>
			</section>
		</div>

		<!-- Send bar. It only exists where the share bridge does (the native shell),
		     and that shell hides the nav pill on this route, so clearing the home
		     indicator is enough. The web shell DOES show the pill on /share, but it
		     never reaches this branch: without a bridge the page stops at the
		     "only in the app" fallback above. -->
		<footer
			class="border-t px-3 pt-3 pb-[max(0.75rem,var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))]"
		>
			<Button class="w-full gap-2" disabled={!canSend} onclick={send}>
				{#if sending}
					<Loader size="sm" />
					Sending…
				{:else}
					<Send class="size-4" />
					Send{selected.length ? ` to ${selected.length}` : ''}
				{/if}
			</Button>
		</footer>
	{/if}
</div>
