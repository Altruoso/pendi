import type { RealtimeEvent } from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';

/**
 * The aggregate live-updates client: one long-lived SSE connection
 * (`api.subscribeUpdates`), dispatching events to subscribers by type and
 * reconnecting with capped exponential backoff so a dropped connection
 * self-heals. Only the server-backed modes have a stream; standalone is a no-op.
 */

type LiveType = RealtimeEvent['type'];
// Stored loosely; onLive narrows for callers via the generic below.
type AnyHandler = (ev: RealtimeEvent) => void;

const listeners = new Map<LiveType, Set<AnyHandler>>();
let abort: AbortController | null = null;
let running = false;
let attempt = 0;

// Fired when the stream comes back after a DROP — never on a session's first
// connect — so consumers can refetch state whose change events were missed while
// the pipe was down.
const reconnectListeners = new Set<() => void>();
let sawReady = false;

function fireReconnect(): void {
	for (const handler of reconnectListeners) {
		try {
			handler();
		} catch (err) {
			console.error('[live] reconnect listener threw:', err);
		}
	}
}

/** Subscribe to stream RECONNECTS (a 'ready' after a drop) — the moment to
 *  refetch anything that changes via live events. Returns an unsubscribe fn. */
export function onLiveReconnect(handler: () => void): () => void {
	reconnectListeners.add(handler);
	return () => void reconnectListeners.delete(handler);
}

function serverBacked(): boolean {
	const mode = runtime.mode();
	return mode === 'hosted' || mode === 'self-hosted';
}

function dispatch(ev: RealtimeEvent): void {
	const set = listeners.get(ev.type);
	if (!set) return;
	// Isolate each listener: a throwing callback bubbling into the `for await`
	// loop would tear down the stream and drop events for every other subscriber.
	for (const handler of set) {
		try {
			handler(ev);
		} catch (err) {
			console.error('[live] listener for', ev.type, 'threw:', err);
		}
	}
}

async function loop(): Promise<void> {
	while (running) {
		try {
			abort = new AbortController();
			for await (const ev of api.subscribeUpdates(abort.signal)) {
				if (ev.type === 'ready') {
					// The second and every later 'ready' of a session is a RECONNECT.
					if (sawReady) fireReconnect();
					sawReady = true;
				}
				attempt = 0; // a delivered event means the connection is healthy
				dispatch(ev);
			}
		} catch {
			// Network drop / auth blip / abort — fall through to the backoff below.
		}
		if (!running) break;
		// Capped exponential backoff (1s, 2s, 4s … 30s), no jitter.
		const delay = Math.min(1000 * 2 ** Math.min(attempt, 5), 30_000);
		attempt += 1;
		await new Promise((resolve) => setTimeout(resolve, delay));
	}
}

/** Open the live stream (idempotent). No-op on standalone modes. */
export function connectLive(): void {
	if (running || !serverBacked()) return;
	running = true;
	attempt = 0;
	sawReady = false; // a fresh session's first 'ready' is a connect, not a reconnect
	void loop();
}

/** Close the stream and stop reconnecting. */
export function disconnectLive(): void {
	running = false;
	abort?.abort();
	abort = null;
}

/** Subscribe to a live event type. Returns an unsubscribe fn. */
export function onLive<T extends LiveType>(
	type: T,
	handler: (ev: Extract<RealtimeEvent, { type: T }>) => void
): () => void {
	let set = listeners.get(type);
	if (!set) {
		set = new Set();
		listeners.set(type, set);
	}
	set.add(handler as AnyHandler);
	return () => {
		const s = listeners.get(type);
		if (!s) return;
		s.delete(handler as AnyHandler);
		if (s.size === 0) listeners.delete(type);
	};
}
