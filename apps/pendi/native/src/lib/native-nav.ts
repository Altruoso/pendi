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
 * iOS composes a bottom `container` holding a single `tabBar` whose items are the
 * page tabs plus the account avatar (a trailing circular item). macOS still uses
 * the dedicated tab-bar path until its container/tabBar components land.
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
		// build one bottom container holding a single `tabBar` whose items are the
		// page tabs plus the account avatar as a trailing circular item (see
		// compose()). The avatar isn't a real page: its selection is intercepted in
		// onNativeSelect (NavPill) to open the account sheet and re-assert the
		// current tab, so the bar's highlight never actually lands on it.
		const NAV_ID = 'pendi-nav';
		const TABS_ID = 'pendi-nav-tabs';
		const PROFILE_ID = 'pendi-nav-profile';
		let profileTapId: string | undefined;

		const compose = (config: Parameters<NativeNavBridge['configure']>[0]) => {
			profileTapId = config.accessory?.id;
			// The page tabs, then the quick-capture action, then the account avatar
			// (a circular bitmap) — all INSIDE the glass bar rather than separate
			// floating buttons, in the same order as the HTML pill. Neither trailing
			// element is a real page: onNativeSelect opens its surface and re-selects
			// the current tab, so the bar's selection never actually lands on them.
			const items = [
				...config.items,
				...(config.action
					? [
							{
								id: config.action.id,
								title: config.action.title ?? '',
								image: config.action.image,
								sfSymbol: config.action.sfSymbol
							}
						]
					: []),
				...(config.accessory
					? [
							{
								id: config.accessory.id,
								title: config.accessory.title ?? '',
								image: config.accessory.image,
								sfSymbol: config.accessory.sfSymbol,
								circular: true
							}
						]
					: [])
			];
			const children: CreateComponentOptions[] = [
				{
					id: TABS_ID,
					kind: 'tabBar',
					props: {
						items,
						tint: config.tint,
						selectedId: config.selectedId,
						itemPositioning: 'fill'
					}
				}
			];
			return lg.createComponent({
				id: NAV_ID,
				kind: 'container',
				anchor: 'bottom',
				// One child now (the bar holds the avatar too), so it centers itself —
				// no dx nudge or bar↔avatar spacing needed. `dy` sets the bottom offset.
				dy: -20,
				props: { axis: 'horizontal', align: 'center', inset: 10 },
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
			// Re-highlight without rebuilding the bar (no event, no flicker). Swallow
			// errors: while a modal is open the bar is removed (suppressed), so a
			// stray select() would otherwise reject on the missing component.
			select: (id) => lg.updateComponent(TABS_ID, { selectedId: id }).catch(() => {}),
			setBadge: async () => {},
			remove: () => lg.removeComponent(NAV_ID),
			// The avatar is a tab item inside the bar now, so the standalone-profile
			// methods no-op; its tap arrives via `onSelected` (the TABS_ID select
			// event, id === accessory id). A changed photo is repainted by a full
			// reconfigure() rebuild (NavPill's re-tint effect), so this no-ops too.
			setProfileButton: async () => {},
			updateProfileButton: async () => {},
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
		// configureTabBar takes page tabs only, so fold the quick-capture action in
		// as a trailing segment — otherwise macOS is the one native chrome with no
		// quick-add door at all (the HTML pill's "+" is absent once the native bar
		// is up). Its tap arrives through onTabSelected like any segment and is
		// intercepted by id in NavPill, which opens the shared sheet instead of
		// navigating; the capsule's highlight is restored by the reconfigure that
		// follows the sheet closing.
		configure: (config) =>
			lg.configureTabBar({
				...config,
				items: config.action
					? [
							...config.items,
							{
								id: config.action.id,
								title: config.action.title ?? '',
								sfSymbol: config.action.sfSymbol
							}
						]
					: config.items
			}),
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
