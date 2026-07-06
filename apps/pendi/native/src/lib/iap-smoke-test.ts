import { runtime } from '@pendi/app-core';

const PRODUCT_ID = 'app.pendi.ai.monthly';

/**
 * TEMPORARY dev-only IAP smoke test (issue #100 bring-up). Renders an
 * on-screen panel with one button per bridge call because the iOS 26.5
 * simulator's Web Inspector can't evaluate console input. Remove together
 * with the [patch.crates-io] override once the real subscription UI lands.
 */
export function mountIapSmokeTest(): void {
	const iap = runtime.iap();

	// HMR / re-init safe: replace any panel from a previous mount.
	document.getElementById('iap-smoke-test')?.remove();
	const panel = document.createElement('div');
	panel.id = 'iap-smoke-test';
	panel.style.cssText =
		// Anchored at the top, clear of the status bar — the bottom is occupied
		// by the floating nav tab bar.
		'position:fixed;top:calc(env(safe-area-inset-top, 24px) + 8px);left:0;right:0;z-index:2147483647;background:rgba(0,0,0,.92);color:#7cfc00;font:11px/1.5 Menlo,monospace;height:45vh;display:flex;flex-direction:column';
	const bar = document.createElement('div');
	bar.style.cssText = 'display:flex;gap:6px;padding:6px;flex-wrap:wrap';
	const log = document.createElement('pre');
	log.style.cssText = 'overflow:auto;margin:0;padding:6px;white-space:pre-wrap;flex:1';
	panel.append(bar, log);
	document.body.append(panel);

	const out = (label: string, v: unknown) => {
		log.textContent += `\n${label} ${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`;
		log.scrollTop = log.scrollHeight;
	};
	const btn = (label: string, fn: () => Promise<unknown>) => {
		const b = document.createElement('button');
		b.textContent = label;
		b.style.cssText =
			'background:#111;color:#7cfc00;border:1px solid #7cfc00;border-radius:4px;padding:5px 9px;font:inherit';
		b.onclick = () =>
			fn().then(
				(r) => out(`${label} ✓`, r ?? 'ok'),
				(e) => out(`${label} ✗`, String(e))
			);
		bar.append(b);
	};

	if (!iap) {
		out('iap bridge', 'undefined — not a mobile build?');
		return;
	}
	btn('supported', () => iap.isSupported());
	btn('products', () => iap.getProducts([PRODUCT_ID]));
	btn('buy', () => iap.purchase(PRODUCT_ID, { appAccountToken: crypto.randomUUID() }));
	btn('restore', () => iap.restorePurchases());
	btn('owned', () => iap.getEntitlements());
	btn('status', () => iap.getSubscriptionStatus(PRODUCT_ID));
	btn('manage', () => iap.manageSubscriptions());
	void iap.onPurchaseUpdated((p) => out('event →', p));
	out('ready', 'tap the buttons above (payment sheet appears on buy)');
}
