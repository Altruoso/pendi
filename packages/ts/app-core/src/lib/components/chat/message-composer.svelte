<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import { Send, X, Paperclip, Reply, File as FileIcon, Mic, AudioLines } from '@lucide/svelte';
	import type { ClipItem, LibraryItem, MessageMedia, SendAttachment } from '@pendi/types';
	import MediaPicker from './media-picker.svelte';
	import MessageEditor from './editor/message-editor.svelte';
	import {
		uploadAttachment,
		attachmentKind,
		loadUploadLimit,
		getMaxUploadBytes,
		MESSAGE_ATTACH_MIME
	} from '$lib/message-attachments.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import { canRecordAudio } from '$lib/voice/audio-mime.js';
	import { VoiceRecorder, type Recording } from '$lib/voice/voice-recorder.svelte.js';
	import VoiceNoteRecorder from '$lib/voice/voice-note-recorder.svelte';

	let {
		onSend,
		placeholder = 'Message…',
		disabled = false,
		replyingTo = [],
		onCancelReply
	}: {
		onSend: (payload: {
			text: string;
			attachments: SendAttachment[];
			previews: MessageMedia[];
		}) => void;
		placeholder?: string;
		disabled?: boolean;
		/** The message(s) being replied to (empty = composing normally). */
		replyingTo?: { id: string; senderName: string; text: string }[];
		onCancelReply?: (id: string) => void;
	} = $props();

	/** A staged attachment: its local preview + (once uploaded) its server input. */
	interface Staged {
		id: string;
		preview: MessageMedia;
		input: SendAttachment | null;
		status: 'uploading' | 'ready' | 'error';
		progress: number;
		error?: string;
	}

	let editor = $state<MessageEditor | null>(null);
	let editorEmpty = $state(true);
	let staged = $state<Staged[]>([]);
	let fileInput = $state<HTMLInputElement | null>(null);

	// Voice notes: one recorder for the composer's lifetime. The mic replaces the
	// Send button when the field is empty (WhatsApp-style), and recording mode
	// takes over the whole input row until the user sends or discards.
	const recorder = new VoiceRecorder();
	let recording = $state(false);
	let recordSupported = $state(false);

	const ACCEPT = MESSAGE_ATTACH_MIME.join(',');
	const uploading = $derived(staged.some((s) => s.status === 'uploading'));
	const readyCount = $derived(staged.filter((s) => s.status === 'ready' && s.input).length);
	const canSend = $derived((!editorEmpty || readyCount > 0) && !uploading && !disabled);
	const showMic = $derived(recordSupported && editorEmpty && staged.length === 0 && !disabled);

	function rid(): string {
		try {
			return crypto.randomUUID();
		} catch {
			return `${Date.now()}-${Math.random()}`;
		}
	}
	function patch(id: string, fn: (s: Staged) => Staged) {
		staged = staged.map((s) => (s.id === id ? fn(s) : s));
	}
	function removeStaged(id: string) {
		const s = staged.find((x) => x.id === id);
		if (s && s.preview.url.startsWith('blob:')) URL.revokeObjectURL(s.preview.url);
		staged = staged.filter((x) => x.id !== id);
	}

	/** Map a picked Klipy item to a ready staged attachment (CDN urls — no upload). */
	function stageClip(item: ClipItem) {
		const common = {
			kind: item.kind,
			url: item.url,
			...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
			...(item.mp4Url ? { mp4Url: item.mp4Url } : {}),
			...(item.width ? { width: item.width } : {}),
			...(item.height ? { height: item.height } : {}),
			...(item.blurPreview ? { blurPreview: item.blurPreview } : {}),
			...(item.title ? { title: item.title } : {})
		};
		staged = [
			...staged,
			{
				id: rid(),
				preview: { source: 'klipy', ...common },
				input: { source: 'klipy', ...common, ...(item.slug ? { sourceId: item.slug } : {}) },
				status: 'ready',
				progress: 1
			}
		];
		editor?.focus();
	}

	/** Stage a saved library gif: a klipy-saved gif keeps its CDN url; a self-
	 *  uploaded one references its library S3 key (server re-validates + HEADs). */
	function stageLibraryGif(item: LibraryItem) {
		let preview: MessageMedia;
		let input: SendAttachment;
		if (item.source === 'klipy') {
			const common = {
				kind: 'gif' as const,
				url: item.url,
				...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
				...(item.mp4Url ? { mp4Url: item.mp4Url } : {}),
				...(item.width ? { width: item.width } : {}),
				...(item.height ? { height: item.height } : {}),
				...(item.blurPreview ? { blurPreview: item.blurPreview } : {})
			};
			preview = { source: 'klipy', ...common };
			input = { source: 'klipy', ...common, ...(item.sourceId ? { sourceId: item.sourceId } : {}) };
		} else {
			if (!item.key) return; // can't send an upload without its key
			preview = {
				source: 'upload',
				kind: 'gif',
				url: item.url,
				...(item.width ? { width: item.width } : {}),
				...(item.height ? { height: item.height } : {})
			};
			input = {
				source: 'upload',
				kind: 'gif',
				key: item.key,
				mimeType: item.mimeType,
				...(item.width ? { width: item.width } : {}),
				...(item.height ? { height: item.height } : {})
			};
		}
		staged = [...staged, { id: rid(), preview, input, status: 'ready', progress: 1 }];
		editor?.focus();
	}

	function onFilePick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		if (input.files) addFiles(input.files);
		input.value = ''; // allow re-picking the same file
	}

	function addFiles(files: FileList | File[]) {
		for (const file of Array.from(files)) {
			const id = rid();
			const kind = attachmentKind(file.type);
			// image/video/audio get a local object URL for an instant optimistic
			// preview; a generic file shows an icon, so it needs none.
			const local = kind === 'file' ? '' : URL.createObjectURL(file);
			const preview: MessageMedia = {
				source: 'upload',
				kind,
				url: local,
				mimeType: file.type,
				filename: file.name,
				size: file.size
			};
			staged = [...staged, { id, preview, input: null, status: 'uploading', progress: 0 }];
			void uploadAttachment(file, (p) => patch(id, (s) => ({ ...s, progress: p })))
				.then((input) => patch(id, (s) => ({ ...s, input, status: 'ready', progress: 1 })))
				// `uploadAttachment` writes its own refusals ("That file is too large
				// (max 25 MB)."), and those still reach the tile — `errorMessage` keeps
				// a sentence somebody wrote. What it stops is the presign call's
				// `PendiApiError`, whose `.message` is a status line and a route.
				.catch((err: unknown) =>
					patch(id, (s) => ({
						...s,
						status: 'error',
						error: errorMessage(err, SOCIAL_FALLBACK.attachmentUpload)
					}))
				);
		}
	}

	// On touch devices Enter inserts a newline (send with the button); with a
	// physical keyboard Enter sends and Shift+Enter adds a newline.
	let enterSends = $state(true);
	onMount(() => {
		enterSends = typeof matchMedia === 'undefined' || !matchMedia('(pointer: coarse)').matches;
		recordSupported = canRecordAudio();
		void loadUploadLimit(); // fetch the server's upload cap (cached)
	});

	/** Begin a voice note. Called straight from the tap so iOS keeps the gesture. */
	function startRecording() {
		void recorder.start({
			bitrateKbps: prefs.current.voiceBitrate,
			maxBytes: getMaxUploadBytes(),
			echoCancellation: prefs.current.voiceEchoCancellation,
			noiseSuppression: prefs.current.voiceNoiseSuppression
		});
		recording = true;
	}

	/** Preview "Send": upload the recording, then post it as a standalone note. */
	function stageRecording(rec: Recording) {
		recording = false;
		const ext = rec.mimeType.includes('mp4')
			? 'm4a'
			: rec.mimeType.includes('ogg')
				? 'ogg'
				: rec.mimeType.includes('mpeg')
					? 'mp3'
					: rec.mimeType.includes('wav')
						? 'wav'
						: 'webm';
		const file = new File([rec.blob], `voice-message.${ext}`, { type: rec.mimeType });
		const url = URL.createObjectURL(rec.blob); // owned by the staged preview
		recorder.cancel(); // free the recorder's own capture + its object URL
		const id = rid();
		const preview: MessageMedia = {
			source: 'upload',
			kind: 'audio',
			url,
			mimeType: rec.mimeType,
			filename: file.name,
			size: file.size,
			durationMs: rec.durationMs,
			waveform: rec.waveform
		};
		staged = [...staged, { id, preview, input: null, status: 'uploading', progress: 0 }];
		void uploadAttachment(file, (p) => patch(id, (s) => ({ ...s, progress: p })), {
			durationMs: rec.durationMs,
			waveform: rec.waveform
		})
			.then((input) => {
				// Send the note on its own (the user pressed Send in the preview).
				// Don't route through submit(): the editor may now hold a follow-up
				// the user started typing during the upload — that's a separate send.
				staged = staged.filter((s) => s.id !== id);
				onSend({ text: '', attachments: [input], previews: [preview] });
			})
			.catch((err: unknown) =>
				patch(id, (s) => ({
					...s,
					status: 'error',
					error: errorMessage(err, SOCIAL_FALLBACK.voiceNoteUpload)
				}))
			);
	}

	$effect(() => {
		if (replyingTo.length) editor?.focus();
	});

	// Revoke any object URLs for attachments still staged when the composer unmounts.
	onDestroy(() => {
		for (const s of staged) {
			if (s.preview.url.startsWith('blob:')) URL.revokeObjectURL(s.preview.url);
		}
		recorder.dispose();
	});

	function submit() {
		const text = (editor?.getMarkdown() ?? '').trim();
		const ready = staged.filter((s) => s.status === 'ready' && s.input);
		if ((!text && ready.length === 0) || disabled || uploading) return;
		const attachments = ready.map((s) => s.input!) as SendAttachment[];
		const previews = ready.map((s) => s.preview);
		editor?.clear();
		staged = [];
		onSend({ text, attachments, previews });
	}
</script>

<!-- Pads by the larger of the OS bar and the keyboard inset, so the input clears
     the home indicator and lifts above the on-screen keyboard. The 0.5rem breath
     is inside the bar term (not a fourth max) because the bar term goes to 0 while
     the keyboard is up — the keys cover the home indicator — and without it the
     input would sit flush on the keyboard whenever WebKit pans the page instead of
     shrinking the viewport, which zeroes --kb-inset-bottom. -->
<div
	class="border-t pt-3"
	style="padding-bottom: max(var(--kb-inset-bottom, 0px), calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 0.5rem))"
>
	{#if replyingTo.length}
		<div class="mb-2 flex flex-col gap-1">
			<p class="px-1 text-[11px] font-medium text-muted-foreground">
				Replying to {replyingTo.length} message{replyingTo.length === 1 ? '' : 's'}
				<span class="opacity-70"> · {replyingTo.length}/5 — reply on another to add</span>
			</p>
			{#each replyingTo as r (r.id)}
				<div
					class="flex items-center gap-2 rounded-md border-l-2 border-primary bg-muted/60 py-1.5 pr-1.5 pl-2 text-xs"
				>
					<Reply class="size-3 shrink-0 text-primary" />
					<span class="shrink-0 font-medium text-primary">{r.senderName}</span>
					<span class="min-w-0 flex-1 truncate text-muted-foreground">{r.text}</span>
					<button
						type="button"
						onclick={() => onCancelReply?.(r.id)}
						aria-label="Remove from reply"
						class="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
					>
						<X class="size-3.5" />
					</button>
				</div>
			{/each}
		</div>
	{/if}

	{#if staged.length}
		<div class="mb-2 flex flex-wrap gap-2">
			{#each staged as s (s.id)}
				<div class="relative size-20 overflow-hidden rounded-lg border bg-muted">
					{#if s.preview.kind === 'video' || s.preview.kind === 'clip'}
						<video
							src={s.preview.mp4Url ?? s.preview.url}
							muted
							loop
							autoplay
							playsinline
							class="size-full object-cover"
						></video>
					{:else if s.preview.kind === 'file'}
						<div class="flex size-full flex-col items-center justify-center p-1 text-center">
							<FileIcon class="size-6 text-muted-foreground" />
							<span class="mt-1 line-clamp-2 text-[9px] break-all text-muted-foreground">
								{s.preview.filename}
							</span>
						</div>
					{:else if s.preview.kind === 'audio'}
						<div class="flex size-full flex-col items-center justify-center p-1 text-center">
							<AudioLines class="size-6 text-primary" />
							<span class="mt-1 text-[9px] text-muted-foreground">Voice note</span>
						</div>
					{:else}
						<img
							src={s.preview.previewUrl ?? s.preview.url}
							alt={s.preview.title ?? ''}
							class="size-full object-cover"
						/>
					{/if}
					{#if s.status === 'uploading'}
						<div class="absolute inset-0 flex items-center justify-center bg-black/40">
							<span class="text-[10px] font-medium text-white">
								{Math.round(s.progress * 100)}%
							</span>
						</div>
					{:else if s.status === 'error'}
						<!-- The tile is 80px square, so a long reason is clipped by the
						     tile's own `overflow-hidden`. `title` recovers the tail for a
						     pointer, and only for a pointer — a tooltip is unreachable by
						     touch, which is where a chat composer mostly lives.
						     The two sentences that land here are NOT written short for the
						     box: at 56 and 63 characters they are the longest in
						     `SOCIAL_FALLBACK`, in its smallest container. That is the trade
						     social-copy.ts argues for — the tile's only control is the ✕, so
						     the sentence names THAT instead of offering a "try again" the
						     surface cannot do, and naming it costs more words than it saves.
						     So the clip is real on touch, and the reason to accept it is the
						     sentence being right rather than the sentence being short. -->
						<div
							class="absolute inset-0 flex items-center justify-center bg-destructive/70 p-1 text-center"
							title={s.error}
						>
							<span class="text-[9px] text-white">{s.error ?? 'Failed'}</span>
						</div>
					{/if}
					<button
						type="button"
						onclick={() => removeStaged(s.id)}
						aria-label="Remove attachment"
						class="absolute top-1 right-1 rounded-full bg-foreground/60 p-0.5 text-background transition-colors hover:bg-foreground/80"
					>
						<X class="size-3.5" />
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<input
		bind:this={fileInput}
		type="file"
		multiple
		accept={ACCEPT}
		onchange={onFilePick}
		class="hidden"
	/>

	<form
		class="flex items-end gap-1.5"
		onsubmit={(e) => {
			e.preventDefault();
			submit();
		}}
	>
		{#if recording}
			<VoiceNoteRecorder
				{recorder}
				oncancel={() => (recording = false)}
				onconfirm={stageRecording}
			/>
		{:else}
			<Button
				type="button"
				variant="ghost"
				size="icon"
				class="shrink-0 text-muted-foreground"
				onclick={() => fileInput?.click()}
				{disabled}
				aria-label="Attach a photo, video, or file"
			>
				<Paperclip class="size-5" />
			</Button>
			<MediaPicker
				onpick={stageClip}
				oninsertemoji={(e) => editor?.insertEmoji(e)}
				onpicklibrary={stageLibraryGif}
				{disabled}
			/>
			<div
				data-slot="message-composer"
				class="flex max-h-32 min-h-11 flex-1 flex-col justify-center rounded-md border bg-background px-3 py-2.5 focus-within:ring-1 focus-within:ring-ring"
			>
				<MessageEditor
					bind:this={editor}
					placeholder={staged.length ? 'Add a caption…' : placeholder}
					enterToSend={enterSends}
					{disabled}
					onEnter={submit}
					onUpdate={(s) => (editorEmpty = s.empty)}
				/>
			</div>
			{#if showMic}
				<Button
					type="button"
					size="icon"
					class="shrink-0"
					onclick={startRecording}
					aria-label="Record a voice message"
				>
					<Mic class="size-4" />
				</Button>
			{:else}
				<Button type="submit" size="icon" class="shrink-0" disabled={!canSend} aria-label="Send">
					<Send class="size-4" />
				</Button>
			{/if}
		{/if}
	</form>
</div>
