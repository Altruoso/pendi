import { isTauri } from '@tauri-apps/api/core';
import type { NativeNavBridge } from '@pendi/app-core';
import type { CreateComponentOptions } from 'tauri-plugin-system-components-api';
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
	if (!IS_APPLE || !isTauri()) return undefined;
	const lg = await import('tauri-plugin-system-components-api');

	if (TAURI_PLATFORM === 'ios') {
		const NAV_ID = 'pendi-nav';
		const TABS_ID = 'pendi-nav-tabs';
		const PROFILE_ID = 'pendi-nav-profile';
		// The account button's id (from `accessory`), reported on its tap so the
		// app opens the account menu — set whenever the nav is (re)composed.
		let profileTapId: string | undefined;

		const compose = (config: Parameters<NativeNavBridge['configure']>[0]) => {
			profileTapId = config.accessory?.id;
			const children: CreateComponentOptions[] = [
				{
					id: TABS_ID,
					kind: 'tabBar',
					props: { items: config.items, tint: config.tint, selectedId: config.selectedId }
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
						// A glass disc behind the SF Symbol when there's no avatar yet.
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
				props: { axis: 'horizontal', align: 'center', spacing: 10, inset: 0 },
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
			// Re-highlight without rebuilding the bar.
			select: (id) => lg.updateComponent(TABS_ID, { selectedId: id }),
			setBadge: async () => {},
			remove: () => lg.removeComponent(NAV_ID),
			// The account button is the container's child (composed in `configure`),
			// so the standalone-profile methods no-op on iOS; its tap arrives via
			// `onSelected` as the accessory id.
			setProfileButton: async () => {},
			onProfileTap: async () => () => {},
			removeProfileButton: async () => {},
			// TODO: report the container's occlusion (getComponentInsets) so sheets
			// clear it. For now this reads the (unmounted) legacy bar → 0.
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
