import { isTauri } from '@tauri-apps/api/core';
import type { NativeNavBridge } from '@pendi/app-core';
import type { CreateComponentOptions } from '@sosweetham/tauri-plugin-system-components-api';
import { IS_APPLE, TAURI_PLATFORM } from './platform';

/**
 * The Apple implementation of app-core's NativeNavBridge. The plugin only
 * provides generic native components (a tab bar, buttons, a layout container,
 * sheets); the Pendi nav is *composed from those pieces here, in the app* — the
 * plugin imposes no nav layout of its own.
 *
 * iOS composes a bottom `container` holding the `tabBar` + the account button.
 * macOS still uses the dedicated tab-bar path until its container/tabBar
 * components land, at which point it switches to the same composition.
 */
export async function nativeNavBridge(): Promise<NativeNavBridge | undefined> {
	if (!isTauri()) return undefined;
	const lg = await import('@sosweetham/tauri-plugin-system-components-api');

	// Android: no native tab bar, but the plugin DOES provide a native Material
	// bottom sheet. Return a sheet-only bridge whose `configure()` rejects, so
	// nav-pill keeps the HTML pill while the account / reminders ResponsiveModals
	// render as native sheets (via `presentSheet`). Same JS contract as iOS.
	if (TAURI_PLATFORM === 'android') return htmlPillSheetBridge(lg);

	// Beyond here is Apple-only (iOS composition / macOS tab bar).
	if (!IS_APPLE) return undefined;

	if (TAURI_PLATFORM === 'ios') {
		// iOS < 26 has no Liquid Glass, and a standalone native UITabBar floated
		// over the webview proved unreliable there (floating icons, offset hit
		// areas). The composed glass pill below is iOS-26-only too, so pre-26 falls
		// back to the shared HTML nav pill — same as Android — via a sheet-only
		// bridge whose `configure()` rejects; native sheets stay native.
		//
		// Detect iOS 26 via the plugin's native `isGlassSupported` (an
		// `#available(iOS 26)` check), NOT the user-agent: WKWebView freezes the
		// UA OS version (reports "OS 18_x" on iOS 26), so a UA parse always fails.
		const glassSupported = await lg
			.isGlassSupported()
			.then((g) => g.supported)
			.catch(() => false);
		if (!glassSupported) return htmlPillSheetBridge(lg);

		// The plugin stays agnostic: it offers generic `container` / `tabBar` /
		// `button` components, and the Pendi nav is COMPOSED here in the app. We
		// build one bottom container (a horizontal stack) holding the tab bar and,
		// beside it, the account avatar as a separate button — not a tab. The
		// avatar never opens a page; as a tab it would steal the selection from
		// whatever page the user is on, so it's a sibling button whose tap just
		// opens the account sheet (its id arrives via the component `click` event)
		// while the bar's selected tab is left untouched. Sharing one container is
		// what aligns the two on the same row (no per-view positioning).
		const NAV_ID = 'pendi-nav';
		const TABS_ID = 'pendi-nav-tabs';
		const PROFILE_ID = 'pendi-nav-profile';
		let profileTapId: string | undefined;

		const compose = (config: Parameters<NativeNavBridge['configure']>[0]) => {
			profileTapId = config.accessory?.id;
			const children: CreateComponentOptions[] = [
				{
					id: TABS_ID,
					kind: 'tabBar',
					props: {
						items: config.items,
						tint: config.tint,
						selectedId: config.selectedId,
						// Spread the tabs across the full bar width.
						itemPositioning: 'fill'
					}
				}
			];
			if (config.accessory) {
				children.push({
					id: PROFILE_ID,
					kind: 'button',
					props: {
						image: config.accessory.image,
						sfSymbol: config.accessory.sfSymbol,
						circular: true,
						glass: !config.accessory.image,
						width: 50,
						height: 50
					}
				});
			}
			return lg.createComponent({
				id: NAV_ID,
				kind: 'container',
				anchor: 'bottom',
				// `inset` is the side margin; `dy` controls vertical (bottom offset =
				// inset + dy; more negative dy = lower). `dx` nudges the whole bar
				// horizontally — negative shifts left to offset the glass pill's
				// built-in left inset (which the avatar on the right lacks), so the
				// margins look balanced. `spacing` is the bar↔avatar gap (negative
				// pulls the avatar into the pill's side inset).
				dx: -10,
				dy: -20,
				props: { axis: 'horizontal', align: 'center', spacing: -8, inset: 10 },
				children
			});
		};

		return {
			configure: (config) => compose(config),
			onSelected: async (handler) => {
				const sub = await lg.onComponentEvent((e) => {
					if (e.id === TABS_ID && e.event === 'select' && e.detail) handler(e.detail);
					else if (e.id === PROFILE_ID && e.event === 'click' && profileTapId)
						handler(profileTapId);
				});
				return () => void sub.unregister();
			},
			// Re-highlight without rebuilding the bar (no event, no flicker).
			select: (id) => lg.updateComponent(TABS_ID, { selectedId: id }),
			setBadge: async () => {},
			remove: () => lg.removeComponent(NAV_ID),
			// The avatar is the container's own child (composed above), so the
			// standalone-profile methods no-op; its tap arrives via `onSelected`.
			setProfileButton: async () => {},
			// …but when the photo changes we patch that child button in place
			// (configure() rebuilds the container and can't repaint an existing
			// child, so updateComponent is the live-update path — same as `select`).
			updateProfileButton: ({ image, sfSymbol }) =>
				lg.updateComponent(PROFILE_ID, { image, sfSymbol, glass: !image }).catch(() => {}),
			onProfileTap: async () => () => {},
			removeProfileButton: async () => {},
			insets: () => lg.getTabBarInsets(),
			presentSheet: (config) => lg.presentSheet(config),
			dismissSheet: (id) => lg.dismissSheet(id),
			onSheetRow: async (handler: (rowId: string, sheetId: string) => void) => {
				const sub = await lg.onSheetRow((e) => handler(e.rowId, e.sheetId));
				return () => void sub.unregister();
			},
			onSheetDismissed: async (handler: (sheetId: string) => void) => {
				const sub = await lg.onSheetDismissed((e) => handler(e.sheetId));
				return () => void sub.unregister();
			},
			onSheetField: async (handler: (sheetId: string, rowId: string, value: string) => void) => {
				const sub = await lg.onSheetField((e) => handler(e.sheetId, e.rowId, e.value));
				return () => void sub.unregister();
			},
			onSheetSubmit: async (handler: (sheetId: string, rowId: string, values: string) => void) => {
				const sub = await lg.onSheetSubmit((e) => handler(e.sheetId, e.rowId, e.values));
				return () => void sub.unregister();
			}
		};
	}

	// macOS: the dedicated tab-bar path (NSSegmentedControl capsule + an overlay
	// account button). Switches to the iOS composition once macOS gains the
	// container/tabBar components.
	const PROFILE_ID = 'pendi-profile';
	return {
		configure: (config) => lg.configureTabBar(config),
		onSelected: async (handler) => {
			const sub = await lg.onTabSelected((e) => handler(e.id));
			return () => void sub.unregister();
		},
		select: (id) => lg.selectTab(id),
		setBadge: (id, value) => lg.setBadge(id, value).catch(() => {}),
		remove: () => lg.removeTabBar(),
		setProfileButton: ({ image, sfSymbol }) =>
			lg.createComponent({
				id: PROFILE_ID,
				kind: 'button',
				anchor: 'bottomTrailing',
				props: { glass: true, circular: true, image, sfSymbol, width: 52, height: 52 }
			}),
		onProfileTap: async (handler) => {
			const sub = await lg.onComponentEvent((e) => {
				if (e.id === PROFILE_ID && e.event === 'click') handler();
			});
			return () => void sub.unregister();
		},
		removeProfileButton: () => lg.removeComponent(PROFILE_ID).catch(() => {})
	};
}

type SystemComponentsApi = typeof import('@sosweetham/tauri-plugin-system-components-api');

/**
 * Sheet-only bridge for platforms with no usable native bottom bar: Android (no
 * native tab bar) and iOS < 26 (a standalone native UITabBar over the webview
 * proved unreliable — floating icons, offset hit areas — and there's no Liquid
 * Glass to justify it). `configure()` rejects so nav-pill falls back to the
 * shared HTML pill; the sheet methods forward to the plugin so the account /
 * reminders ResponsiveModals still present as native sheets.
 */
function htmlPillSheetBridge(lg: SystemComponentsApi): NativeNavBridge {
	const noopUnsub = async () => () => {};
	return {
		// No usable native bar here — reject so the shared HTML pill renders.
		configure: () => Promise.reject(new Error('native tab bar unavailable on this platform')),
		onSelected: noopUnsub,
		select: async () => {},
		setBadge: async () => {},
		remove: async () => {},
		setProfileButton: async () => {},
		onProfileTap: noopUnsub,
		removeProfileButton: async () => {},
		// Native Material BottomSheetDialog — same contract as iOS.
		presentSheet: (config) => lg.presentSheet(config),
		dismissSheet: (id) => lg.dismissSheet(id),
		onSheetRow: async (handler: (rowId: string, sheetId: string) => void) => {
			const sub = await lg.onSheetRow((e) => handler(e.rowId, e.sheetId));
			return () => void sub.unregister();
		},
		onSheetDismissed: async (handler: (sheetId: string) => void) => {
			const sub = await lg.onSheetDismissed((e) => handler(e.sheetId));
			return () => void sub.unregister();
		},
		onSheetField: async (handler: (sheetId: string, rowId: string, value: string) => void) => {
			const sub = await lg.onSheetField((e) => handler(e.sheetId, e.rowId, e.value));
			return () => void sub.unregister();
		},
		onSheetSubmit: async (handler: (sheetId: string, rowId: string, values: string) => void) => {
			const sub = await lg.onSheetSubmit((e) => handler(e.sheetId, e.rowId, e.values));
			return () => void sub.unregister();
		}
	};
}
