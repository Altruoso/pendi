import type { RealtimeEvent } from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';

/**
 * The aggregate live-updates client. Holds one long-lived SSE connection
 * (via `api.subscribeUpdates`) and dispatches incoming events to subscribers
 * by type. Reconnects with capped exponential backoff — mirroring the sibling
 * project syren's WS client — so a dropped connection self-heals. Only the
 * server-backed modes have a stream; standalone (byok / on-device) is a no-op.
 */

type LiveType = RealtimeEvent['type'];
// Stored loosely; onLive narrows for callers via the generic below.
type AnyHandler = (ev: RealtimeEvent) => void;

const listeners = new Map<LiveType, Set<AnyHandler>>();
let abort: AbortController | null = null;
let running = false;
let attempt = 0;

// Reconnect notifications: fired when the stream comes back (the server's
// 'ready' handshake arrives) AFTER a drop — never on a session's first
// connect. Consumers refetch state whose change events may have been missed
// while the pipe was down (e.g. the entitlement view).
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
	// Isolate each listener: a throwing callback must not bubble into the
	// `for await` loop (that would tear down the SSE stream and force a
	// reconnect, dropping events for every other subscriber).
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
					// The connect handshake: the second (and every later) 'ready' of a
					// session means we RECONNECTED after a drop — events may have been
					// missed meanwhile, so let the reconnect listeners refetch.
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
		// Capped exponential backoff (1s, 2s, 4s … 30s), no jitter — like syren's.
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
