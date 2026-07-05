<script lang="ts">
	import type { Message, MessageMedia, ReactionKind } from '@pendi/types';
	import {
		Flag,
		Reply,
		Pencil,
		Trash2,
		Copy,
		X,
		MoreVertical,
		File as FileIcon,
		CornerUpRight
	} from '@lucide/svelte';
	import ReactionPicker from './reaction-picker.svelte';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { Textarea } from '@pendi/ui/textarea';
	import { cn } from '@pendi/ui/utils';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import { formatClock } from '$lib/time-format.js';
	import { isTouch } from './active-message-row.svelte.js';
	import ImageLightbox from './image-lightbox.svelte';
	import VoiceNotePlayer from '$lib/voice/voice-note-player.svelte';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';
	import { renderMessageTokens, isEmojiOnly } from '$lib/message-emoji-render.js';
	import EmojiChip from './emoji-chip.svelte';
	import { KLIPY_WATERMARK } from '$lib/klipy-brand.js';

	let {
		message,
		grouped = false,
		lastInGroup = true,
		isOwn = false,
		showSender = false,
		onreply,
		onedit,
		ondelete,
		onclearembeds,
		onjump,
		onreport,
		onreact
	}: {
		message: Message;
		grouped?: boolean;
		/** Last message of its 5-minute group — anchors the timestamp here. */
		lastInGroup?: boolean;
		isOwn?: boolean;
		showSender?: boolean;
		onreply?: () => void;
		/** Save an edit (author only). */
		onedit?: (text: string) => void;
		ondelete?: () => void;
		onclearembeds?: () => void;
		onjump?: (id: string) => void;
		onreport?: () => void;
		/** Add/remove a reaction (`remove` toggles the viewer's own off). */
		onreact?: (p: {
			value: string;
			kind: ReactionKind;
			imageUrl?: string;
			remove?: boolean;
		}) => void;
	} = $props();

	const time = $derived(formatClock(new Date(message.createdAt)));
	const pending = $derived(message.id.startsWith('tmp-'));
	const hasActions = $derived(
		!pending && !message.deleted && (!!onreply || !!onedit || !!ondelete || !!onreport)
	);
	const canReact = $derived(!pending && !message.deleted && !!onreact);
	// Touch has no hover, so always show the actions trigger there.
	const touch = $derived(isTouch());

	// Link previews and uploaded photos/videos/clips want a tidy fixed-ish card
	// width; otherwise long URL text (or a large image) stretches the bubble and
	// leaves a big empty gap beside the media. Stickers/gifs stay compact tiles.
	const hasWideMedia = $derived(
		(message.attachments ?? []).some(
			(a) => a.kind === 'image' || a.kind === 'video' || a.kind === 'clip' || a.kind === 'meme'
		)
	);
	const constrained = $derived(!!message.embeds?.length || hasWideMedia);

	// Inline edit.
	let editing = $state(false);
	let editText = $state('');
	let editEl = $state<HTMLTextAreaElement | null>(null);
	function startEdit() {
		editText = message.text;
		editing = true;
		queueMicrotask(() => editEl?.focus());
	}
	function cancelEdit() {
		editing = false;
	}
	function saveEdit() {
		const t = editText.trim();
		editing = false;
		if (!t && !(message.attachments?.length ?? 0)) return; // would be empty
		onedit?.(t);
	}

	function copyText() {
		if (message.text) navigator.clipboard?.writeText(message.text).catch(() => {});
	}

	// Lightbox over the visual attachments (images/videos/gifs/stickers/clips).
	const lightboxItems = $derived(
		(message.attachments ?? []).filter((a) => a.kind !== 'file' && a.kind !== 'audio')
	);
	let lightboxOpen = $state(false);
	let lightboxIndex = $state(0);
	function openLightbox(a: MessageMedia) {
		const idx = lightboxItems.indexOf(a);
		lightboxIndex = idx < 0 ? 0 : idx;
		lightboxOpen = true;
	}

	// Render the body: Markdown (bold/italic/code/links) for prose runs +
	// inline custom emoji / block stickers from `:code:` / `::code::`, resolved
	// against the SENDER's emoji catalog (so recipients see the sender's custom
	// emoji, like syren). Re-renders once that catalog finishes loading.
	const senderEmoji = $derived(emojiCatalog.resolve(message.sender.id));
	const tokens = $derived(renderMessageTokens(message.text, senderEmoji.map));
	const emojiOnly = $derived(isEmojiOnly(tokens));

	function fmtSize(bytes?: number): string {
		if (!bytes) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
</script>

<!-- Attachment / link-embed hrefs are absolute external URLs (target=_blank), not
     app routes, so resolve() doesn't apply; the message body renders sanitized
     (DOMPurify) markdown HTML. Both rules are false positives for this file. -->
<!-- eslint-disable svelte/no-navigation-without-resolve, svelte/no-at-html-tags -->

{#snippet quotes()}
	{#if message.replyTos?.length}
		<div class="mb-1 flex flex-col gap-0.5">
			{#each message.replyTos as rep (rep.id)}
				<button
					type="button"
					onclick={() => onjump?.(rep.id)}
					class="flex w-full items-center gap-1 rounded-md border-l-2 border-primary/60 bg-foreground/5 px-2 py-1 text-left transition-colors hover:bg-foreground/10"
				>
					<CornerUpRight class="size-3 shrink-0 text-primary/70" />
					<span class="shrink-0 text-[11px] font-medium text-primary/90">{rep.senderName}</span>
					<span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{rep.text}</span>
				</button>
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet attachmentsView()}
	{#if message.attachments?.length}
		<div class={['flex flex-wrap gap-1.5', message.text && 'mb-1.5']}>
			{#each message.attachments as a, i (i)}
				{#if a.kind === 'audio'}
					<VoiceNotePlayer media={a} />
				{:else if a.kind === 'file'}
					<a
						href={a.url}
						target="_blank"
						rel="noopener"
						class="flex items-center gap-2 rounded-lg border bg-background/60 px-3 py-2 text-xs transition-colors hover:bg-muted"
					>
						<FileIcon class="size-4 shrink-0 text-muted-foreground" />
						<span class="max-w-[12rem] truncate">{a.filename ?? 'file'}</span>
						{#if a.size}<span class="shrink-0 text-muted-foreground">{fmtSize(a.size)}</span>{/if}
					</a>
				{:else if a.kind === 'video' || a.kind === 'clip'}
					<button
						type="button"
						onclick={() => openLightbox(a)}
						class="relative overflow-hidden rounded-lg bg-muted"
						aria-label="Open video"
					>
						<video
							src={a.mp4Url ?? a.url}
							muted
							loop
							autoplay
							playsinline
							class="max-h-80 max-w-full object-contain"
						></video>
						{#if a.source === 'klipy'}{@render klipyMark()}{/if}
					</button>
				{:else}
					{@const imgClass =
						a.kind === 'sticker'
							? 'max-h-32 max-w-[8rem] object-contain'
							: a.kind === 'gif'
								? 'max-h-56 max-w-[14rem] object-contain'
								: 'max-h-80 max-w-full object-contain'}
					<button
						type="button"
						onclick={() => openLightbox(a)}
						class="relative overflow-hidden rounded-lg bg-muted"
						aria-label={a.title ?? 'Open image'}
					>
						<img src={a.previewUrl ?? a.url} alt={a.title ?? ''} loading="lazy" class={imgClass} />
						{#if a.source === 'klipy'}{@render klipyMark()}{/if}
					</button>
				{/if}
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet klipyMark()}
	<!-- KLIPY brand guideline: semi-transparent white watermark, bottom-left, on
	     sent KLIPY media only (source 'klipy'); user uploads are never marked. -->
	<span class="pointer-events-none absolute bottom-1 left-1 [&_svg]:h-3.5 [&_svg]:w-auto">
		{@html KLIPY_WATERMARK}
	</span>
{/snippet}

{#snippet embedsView()}
	{#if message.embeds?.length}
		<div class="mt-1.5 flex flex-col gap-1.5">
			{#each message.embeds as e (e.url)}
				<div
					class="relative w-full overflow-hidden rounded-lg border border-l-2 border-l-primary bg-background/50"
				>
					{#if isOwn && onclearembeds}
						<button
							type="button"
							onclick={onclearembeds}
							aria-label="Remove link preview"
							class="absolute top-1.5 right-1.5 z-10 rounded-full bg-background/80 p-1 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-muted hover:text-destructive"
						>
							<X class="size-3.5" />
						</button>
					{/if}
					<!-- Media on top (card convention): no awkward empty band between
					     the header text and the thumbnail. -->
					{#if e.embedUrl}
						<div class="aspect-video w-full bg-muted">
							<iframe
								src={e.embedUrl}
								title={e.title ?? 'Embedded media'}
								loading="lazy"
								class="size-full"
								frameborder="0"
								allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
								allowfullscreen
							></iframe>
						</div>
					{:else if e.thumbnailUrl}
						<img
							src={e.thumbnailUrl}
							alt=""
							loading="lazy"
							referrerpolicy="no-referrer"
							class="aspect-video w-full object-cover"
						/>
					{/if}
					<!-- Only render the text block when there's actual OG/oEmbed data,
					     so a metadata-less embed doesn't leave an empty band. -->
					{#if e.siteName || e.title || e.description}
						<div class="px-2.5 py-2">
							{#if e.title}
								<a
									href={e.url}
									target="_blank"
									rel="noopener"
									class="line-clamp-2 text-sm font-semibold leading-snug text-foreground hover:text-primary hover:underline"
								>
									{e.title}
								</a>
							{/if}
							{#if e.description && !e.embedUrl}
								<p class="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">
									{e.description}
								</p>
							{/if}
							{#if e.siteName}<p class="mt-1 text-[11px] text-muted-foreground">
									{e.siteName}
								</p>{/if}
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet body()}
	{@render quotes()}
	{@render attachmentsView()}
	{#if editing}
		<Textarea
			bind:ref={editEl}
			bind:value={editText}
			rows={2}
			class="my-1 min-h-0 w-full resize-none text-sm"
			onkeydown={(e) => {
				if (e.key === 'Enter' && !e.shiftKey) {
					e.preventDefault();
					saveEdit();
				} else if (e.key === 'Escape') {
					cancelEdit();
				}
			}}
		/>
		<p class="text-[10px] text-muted-foreground">
			Enter to <button type="button" class="text-primary hover:underline" onclick={saveEdit}
				>save</button
			>
			· Esc to
			<button type="button" class="text-primary hover:underline" onclick={cancelEdit}>cancel</button
			>
		</p>
	{:else if message.text}
		<span class={cn('message-prose', emojiOnly && 'flex flex-wrap items-end gap-0.5')}
			>{#each tokens as tok, i (i)}{#if tok.kind === 'html'}{@html tok.html}{:else if tok.kind === 'emoji'}<EmojiChip
						url={tok.entry.url}
						shortcode={tok.shortcode}
						sticker={tok.sticker}
						big={emojiOnly}
						fromUserId={message.sender.id}
						addable={!isOwn}
					/>{:else}<span class="text-muted-foreground"
						>{(tok.sticker ? '::' : ':') + tok.shortcode + (tok.sticker ? '::' : ':')}</span
					>{/if}{/each}</span
		>
	{/if}
	{@render embedsView()}
	{#if !message.text && !message.attachments?.length && !message.embeds?.length}
		<span class="text-xs text-muted-foreground italic">Attachment unavailable</span>
	{/if}
{/snippet}

{#snippet actions()}
	{#if canReact || hasActions}
		<div
			class={cn(
				'flex shrink-0 items-center gap-0.5 self-center transition-opacity focus-within:opacity-100',
				touch ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
			)}
		>
			{#if canReact}
				<ReactionPicker onreact={(p) => onreact?.(p)} align={isOwn ? 'end' : 'start'} />
			{/if}
			{#if hasActions}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger
						class="shrink-0 self-center rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
						aria-label="Message actions"
					>
						<MoreVertical class="size-3.5" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-44">
						{#if onreply}
							<DropdownMenu.Item onclick={onreply}>
								<Reply class="size-4" /> Reply
							</DropdownMenu.Item>
						{/if}
						{#if message.text}
							<DropdownMenu.Item onclick={copyText}>
								<Copy class="size-4" /> Copy text
							</DropdownMenu.Item>
						{/if}
						{#if onedit}
							<DropdownMenu.Item onclick={startEdit}>
								<Pencil class="size-4" /> Edit
							</DropdownMenu.Item>
						{/if}
						{#if onclearembeds && message.embeds?.length}
							<DropdownMenu.Item onclick={onclearembeds}>
								<X class="size-4" /> Remove preview
							</DropdownMenu.Item>
						{/if}
						{#if onreport}
							<DropdownMenu.Item onclick={onreport}>
								<Flag class="size-4" /> Report
							</DropdownMenu.Item>
						{/if}
						{#if ondelete}
							<DropdownMenu.Separator />
							<DropdownMenu.Item variant="destructive" onclick={ondelete}>
								<Trash2 class="size-4" /> Delete
							</DropdownMenu.Item>
						{/if}
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet reactionsRow()}
	{#if message.reactions?.length}
		<div class={cn('mt-1 flex flex-wrap gap-1', isOwn && 'justify-end')}>
			{#each message.reactions as r (r.kind + ':' + r.value)}
				<button
					type="button"
					onclick={() =>
						onreact?.({ value: r.value, kind: r.kind, imageUrl: r.imageUrl, remove: r.me })}
					class={cn(
						'flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors',
						r.me
							? 'border-primary/50 bg-primary/10 text-primary'
							: 'border-border bg-muted/60 text-muted-foreground hover:bg-muted'
					)}
				>
					{#if r.kind === 'custom' && r.imageUrl}
						<img src={r.imageUrl} alt={r.value} class="h-4 w-4 object-contain" />
					{:else}
						<span>{r.value}</span>
					{/if}
					<span class="tabular-nums">{r.count}</span>
				</button>
			{/each}
		</div>
	{/if}
{/snippet}

{#if message.deleted}
	<div class={['mt-1.5 flex', isOwn ? 'justify-end' : 'justify-start pl-10']}>
		<div
			class="rounded-2xl border border-dashed bg-muted/30 px-3 py-1.5 text-xs italic text-muted-foreground"
		>
			Message removed
		</div>
	</div>
{:else if isOwn}
	<div class={['group flex items-end justify-end gap-1', grouped ? 'mt-0.5' : 'mt-1.5']}>
		{@render actions()}
		<div class={constrained ? 'max-w-[min(85%,20rem)]' : 'max-w-[85%]'}>
			<div
				data-mid={message.id}
				class={[
					'rounded-2xl rounded-br-md bg-primary/10 px-3 py-2 text-sm break-words whitespace-pre-wrap transition-shadow',
					pending && 'opacity-60'
				]}
			>
				{@render body()}
			</div>
			{@render reactionsRow()}
			{#if lastInGroup || message.editedAt}
				<p class="mt-0.5 pr-1 text-right text-[10px] tabular-nums text-muted-foreground">
					{#if message.editedAt}edited ·
					{/if}{time}
				</p>
			{/if}
		</div>
	</div>
{:else}
	<div class={['group flex justify-start gap-2', grouped ? 'mt-0.5' : 'mt-1.5']}>
		<div class="w-8 shrink-0">
			{#if !grouped}<AvatarChip user={message.sender} class="size-8" />{/if}
		</div>
		<div class={constrained ? 'max-w-[min(85%,20rem)]' : 'max-w-[85%]'}>
			{#if !grouped && showSender}
				<p class="mb-0.5 pl-1 text-xs font-medium text-muted-foreground">{message.sender.name}</p>
			{/if}
			<div class="flex items-center gap-1">
				<div
					data-mid={message.id}
					class="rounded-2xl rounded-bl-md border bg-card px-3 py-2 text-sm break-words whitespace-pre-wrap transition-shadow"
				>
					{@render body()}
				</div>
				{@render actions()}
			</div>
			{@render reactionsRow()}
			{#if lastInGroup || message.editedAt}
				<p class="mt-0.5 pl-1 text-[10px] tabular-nums text-muted-foreground">
					{#if message.editedAt}edited ·
					{/if}{time}
				</p>
			{/if}
		</div>
	</div>
{/if}

{#if lightboxOpen && lightboxItems.length}
	<ImageLightbox
		items={lightboxItems}
		startIndex={lightboxIndex}
		onclose={() => (lightboxOpen = false)}
	/>
{/if}
