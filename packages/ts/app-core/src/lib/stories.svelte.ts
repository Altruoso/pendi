import type { MyStorySlide, StoryAudience, StoryGroup, StoryMime } from '@pendi/types';
import { api } from './api.js';
import { connectLive, onLive } from './live.js';
import { runtime } from './runtime.js';

const serverBacked = () => {
	const mode = runtime.mode();
	return mode === 'hosted' || mode === 'self-hosted';
};

export interface StoryUploadMeta {
	width?: number;
	height?: number;
	durationSeconds?: number;
}

/**
 * Story rings + my-story state. Server-backed only: on standalone the feed/mine
 * calls return empty and `connectLive()` is a no-op, so the rings never render.
 * A long-lived singleton (like `conversations`) — `start()` is idempotent and
 * keeps its live subscriptions for the app's lifetime.
 */
class Stories {
	/** Connections' active stories the viewer can see, grouped by author. */
	feed = $state<StoryGroup[]>([]);
	/** The signed-in user's own active slides (with viewer counts). */
	myStory = $state<MyStorySlide[]>([]);
	loaded = $state(false);

	#started = false;
	#unsubs: (() => void)[] = [];
	#timer: ReturnType<typeof setTimeout> | null = null;

	get hasMine(): boolean {
		return this.myStory.length > 0;
	}

	start(): void {
		if (this.#started || !serverBacked()) return;
		this.#started = true;
		connectLive();
		this.#unsubs.push(
			onLive('story.created', () => this.scheduleRefresh()),
			onLive('ready', () => this.scheduleRefresh()),
			onLive('friends.changed', () => this.scheduleRefresh()),
			onLive('circle.changed', () => this.scheduleRefresh()),
			onLive('circle.removed', () => this.scheduleRefresh())
		);
		void this.refresh();
	}

	stop(): void {
		for (const u of this.#unsubs) u();
		this.#unsubs = [];
		this.#started = false;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
	}

	scheduleRefresh(): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = null;
			void this.refresh();
		}, 150);
	}

	async refresh(): Promise<void> {
		if (!serverBacked()) return;
		try {
			const [feed, mine] = await Promise.all([api.getStoryFeed(), api.getMyStory()]);
			this.feed = feed;
			this.myStory = mine.slides;
			this.loaded = true;
		} catch {
			// Transient — the next live event or action retries.
		}
	}

	/** Optimistically mark a slide seen in the local feed, then tell the server. */
	markSeen(authorId: string, storyId: string): void {
		const group = this.feed.find((g) => g.author.id === authorId);
		const slide = group?.slides.find((s) => s.id === storyId);
		if (group && slide && !slide.seen) {
			slide.seen = true;
			group.hasUnseen = group.slides.some((s) => !s.seen);
		}
		void api.markStorySeen(storyId).catch(() => {});
	}

	/** Delete one of my own stories, then refresh. */
	async deleteMine(storyId: string): Promise<void> {
		await api.deleteStory(storyId);
		await this.refresh();
	}
}

export const stories = new Stories();

/**
 * Post a story: presign → direct PUT to S3 (with upload progress) → publish.
 * The PUT is a raw XHR (not the API client) so we can drive a progress bar —
 * `fetch` exposes no upload-progress events. Resolves once the story is live.
 */
export async function postStory(
	file: File,
	meta: StoryUploadMeta,
	audience: StoryAudience,
	caption: string | undefined,
	onProgress?: (fraction: number) => void
): Promise<void> {
	// media-input has already validated file.type ∈ STORY_MIME.
	const presign = await api.presignStory({
		contentType: file.type as StoryMime,
		size: file.size
	});
	await putWithProgress(presign.uploadUrl, presign.requiredHeaders, file, onProgress);
	await api.finalizeStory({
		storyId: presign.storyId,
		audience,
		...(meta.width !== undefined ? { width: meta.width } : {}),
		...(meta.height !== undefined ? { height: meta.height } : {}),
		...(meta.durationSeconds !== undefined ? { durationSeconds: meta.durationSeconds } : {}),
		...(caption ? { caption } : {})
	});
	await stories.refresh();
}

function putWithProgress(
	url: string,
	headers: Record<string, string>,
	body: Blob,
	onProgress?: (fraction: number) => void
): Promise<void> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open('PUT', url, true);
		for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
		xhr.upload.onprogress = (e) => {
			if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
		};
		xhr.onload = () =>
			xhr.status >= 200 && xhr.status < 300
				? resolve()
				: reject(new Error(`Upload failed (${xhr.status})`));
		xhr.onerror = () => reject(new Error('Upload failed'));
		xhr.send(body);
	});
}
