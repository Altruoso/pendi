import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	NativeForegroundNotification,
	NativeNotificationTap,
	NotificationsBridge
} from './notifications-bridge.js';

/**
 * How many in-app notices ONE incoming push turns into. Login and a page's
 * `auth.restore()` both re-register, so the entry points here run concurrently
 * by design; the fake bridge below mirrors the native side that makes that
 * expensive — Tauri's `Plugin.trigger` sends an event to EVERY registered
 * channel, so a second subscription is a second toast for the same message.
 *
 * The `$state` stub and the mocked singletons are the `focus-state.test.ts`
 * accommodation: `vitest.config.ts` is plugin-free, so the store under test is
 * left as a plain class with plain fields.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		toastCustom: vi.fn(),
		goto: vi.fn(),
		registerDevice: vi.fn(async () => {}),
		unregisterDevice: vi.fn(async () => {})
	};
});

vi.mock('svelte-sonner', () => ({ toast: { custom: h.toastCustom } }));
vi.mock('./components/push-toast.svelte', () => ({ default: {} }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('./api.js', () => ({
	api: { registerDevice: h.registerDevice, unregisterDevice: h.unregisterDevice }
}));

/** Every method resolves on a later tick, which is what lets two callers
 *  interleave the way login and `restore()` do on a cold native launch. */
function fakeBridge() {
	const foreground: Array<(n: NativeForegroundNotification) => void> = [];
	const taps: Array<(n: NativeNotificationTap) => void> = [];
	const bridge = {
		requestPermission: vi.fn(async () => true),
		registerForPush: vi.fn(async () => ({ token: 'tok-1', platform: 'ios' as const })),
		onForeground: vi.fn(async (handler: (n: NativeForegroundNotification) => void) => {
			await Promise.resolve();
			foreground.push(handler);
			return () => {
				foreground.splice(foreground.indexOf(handler), 1);
			};
		}),
		onNotificationTapped: vi.fn(async (handler: (n: NativeNotificationTap) => void) => {
			await Promise.resolve();
			taps.push(handler);
			return () => {
				taps.splice(taps.indexOf(handler), 1);
			};
		})
	} satisfies NotificationsBridge;
	return {
		bridge,
		deliver: (n: NativeForegroundNotification) => foreground.forEach((f) => f(n)),
		tap: (n: NativeNotificationTap) => taps.forEach((f) => f(n))
	};
}

let plugin = fakeBridge();

vi.mock('./runtime.js', () => ({
	runtime: {
		mode: () => 'hosted',
		notifications: () => plugin.bridge
	}
}));

async function loadNotifications() {
	vi.resetModules();
	const { notifications } = await import('./notifications.svelte.js');
	notifications.nativeEnabled = true;
	return notifications;
}

const message: NativeForegroundNotification = {
	title: 'Ada',
	body: 'see you at six',
	data: { kind: 'message', conversationId: 'dm:a:b', actorId: 'a' }
};

describe('native push listeners', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		plugin = fakeBridge();
	});

	it('subscribes once when two callers register at the same time', async () => {
		const notifications = await loadNotifications();

		await Promise.all([notifications.registerIfEnabled(), notifications.registerIfEnabled()]);

		expect(plugin.bridge.onForeground).toHaveBeenCalledTimes(1);
		expect(plugin.bridge.onNotificationTapped).toHaveBeenCalledTimes(1);
	});

	it('raises one notice per message received while the app is open', async () => {
		const notifications = await loadNotifications();

		await Promise.all([notifications.registerIfEnabled(), notifications.registerIfEnabled()]);
		plugin.deliver(message);

		expect(h.toastCustom).toHaveBeenCalledTimes(1);
	});

	it('opens the tapped conversation once', async () => {
		const notifications = await loadNotifications();

		await Promise.all([notifications.registerIfEnabled(), notifications.registerIfEnabled()]);
		plugin.tap({ data: message.data });

		expect(h.goto).toHaveBeenCalledTimes(1);
		expect(h.goto).toHaveBeenCalledWith('/social/f/a');
	});

	it('re-registers after the user turns notifications off and on', async () => {
		const notifications = await loadNotifications();

		await notifications.registerIfEnabled();
		await notifications.disableNativePush();
		notifications.nativeEnabled = true;
		await notifications.registerIfEnabled();
		plugin.deliver(message);

		expect(plugin.bridge.onForeground).toHaveBeenCalledTimes(2);
		expect(h.toastCustom).toHaveBeenCalledTimes(1);
	});

	it('registers the device once per launch however many callers ask', async () => {
		const notifications = await loadNotifications();

		await Promise.all([
			notifications.registerIfEnabled(),
			notifications.registerIfEnabled(),
			notifications.registerIfEnabled()
		]);

		expect(h.registerDevice).toHaveBeenCalledTimes(1);
	});
});
