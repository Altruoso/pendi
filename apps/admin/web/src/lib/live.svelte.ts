import type { AdminEvent } from '@pendi/types';
import { subscribeAdminEvents } from './admin-client';

type Topic = 'subscribers' | 'codes' | 'users' | 'moderation' | 'alerts';

/**
 * The admin dashboard's live-updates client. Holds one long-lived SSE connection
 * (via `subscribeAdminEvents`) and turns incoming AdminEvents into per-topic
 * bump counters. Pages read a counter (in a `reloadKey` prop or an `$effect`) to
 * refetch their slice when it moves — coarse "something changed, refresh" rather
 * than row-level patching. Reconnects with capped exponential backoff + jitter,
 * so a dropped connection self-heals; a burst of cues is debounced into one bump
 * per topic (~300ms) so ten redemptions in a second cost one refetch, not ten.
 */
class AdminLive {
	// Monotonic per-topic counters; bumping one re-runs any effect reading it.
	subscribers = $state(0);
	codes = $state(0);
	users = $state(0);
	moderation = $state(0);
	alerts = $state(0);

	#running = false;
	#abort: AbortController | null = null;
	#attempt = 0;
	#reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	#reconnectResolve: (() => void) | null = null;
	#pending = new Set<Topic>();
	#flushTimer: ReturnType<typeof setTimeout> | null = null;

	/** Open the live stream (idempotent). Call once the admin is signed in. */
	start(): void {
		if (this.#running) return;
		this.#running = true;
		this.#attempt = 0;
		void this.#loop();
	}

	/** Close the stream and stop reconnecting. */
	stop(): void {
		this.#running = false;
		this.#abort?.abort();
		this.#abort = null;
		if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
		if (this.#flushTimer) clearTimeout(this.#flushTimer);
		this.#reconnectTimer = null;
		this.#flushTimer = null;
		// Wake a loop parked in the backoff sleep so it observes #running=false and
		// exits, instead of leaking a suspended frame until the timer would fire.
		this.#reconnectResolve?.();
		this.#reconnectResolve = null;
		this.#pending.clear();
	}

	async #loop(): Promise<void> {
		while (this.#running) {
			try {
				this.#abort = new AbortController();
				for await (const ev of subscribeAdminEvents(this.#abort.signal)) {
					this.#attempt = 0; // a delivered frame means the connection is healthy
					this.#dispatch(ev);
				}
			} catch {
				// Network drop / auth blip / abort — fall through to the backoff below.
			}
			if (!this.#running) break;
			// Capped exponential backoff (1s, 2s, 4s … 30s) with jitter.
			const base = Math.min(1000 * 2 ** Math.min(this.#attempt, 5), 30_000);
			const delay = base / 2 + Math.floor((base / 2) * this.#rand());
			this.#attempt += 1;
			await new Promise<void>((resolve) => {
				this.#reconnectResolve = resolve;
				this.#reconnectTimer = setTimeout(resolve, delay);
			});
			this.#reconnectResolve = null;
		}
	}

	#dispatch(ev: AdminEvent): void {
		switch (ev.type) {
			case 'billing.changed':
				this.#bump('subscribers');
				break;
			case 'code.redeemed':
				this.#bump('codes');
				break;
			case 'user.created':
				this.#bump('users');
				break;
			case 'moderation.changed':
				this.#bump('moderation');
				break;
			case 'billing.alert':
				// An operator-attention signal: refresh the alerts dashboard AND the
				// roster (duplicate/transfer cues usually moved a subscription too).
				this.#bump('alerts');
				this.#bump('subscribers');
				break;
			// 'ready' (handshake) and any unknown type: ignore.
		}
	}

	/** Coalesce a burst of cues into one increment per topic. */
	#bump(topic: Topic): void {
		this.#pending.add(topic);
		if (this.#flushTimer) return;
		this.#flushTimer = setTimeout(() => {
			for (const t of this.#pending) this[t] += 1;
			this.#pending.clear();
			this.#flushTimer = null;
		}, 300);
	}

	// Deterministic-enough jitter without Math.random ties; good enough here.
	#rand(): number {
		return (Date.now() % 1000) / 1000;
	}
}

export const live = new AdminLive();
