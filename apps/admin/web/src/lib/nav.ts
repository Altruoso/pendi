import {
	Boxes,
	CreditCard,
	Cpu,
	Database,
	Flag,
	LayoutDashboard,
	Rss,
	ScrollText,
	Settings,
	Smile,
	Users
} from '@lucide/svelte';
import type { Component } from 'svelte';

export interface NavItem {
	href: string;
	label: string;
	icon: Component<{ class?: string }>;
	/** Extra terms the command palette matches (beyond the label). */
	keywords?: string[];
}

export interface NavGroup {
	label: string;
	items: NavItem[];
}

/** The single source of the admin IA — the sidebar, the mobile nav, and the
 *  command palette's "Go to" group all render from this. */
export const NAV_GROUPS: NavGroup[] = [
	{
		label: 'People',
		items: [
			{ href: '/', label: 'Overview', icon: LayoutDashboard, keywords: ['home', 'dashboard'] },
			{ href: '/users', label: 'Users', icon: Users, keywords: ['accounts', 'members'] },
			{ href: '/moderation', label: 'Moderation', icon: Flag, keywords: ['reports', 'stories'] }
		]
	},
	{
		label: 'Product',
		items: [
			{ href: '/circles', label: 'Circles', icon: Boxes, keywords: ['groups'] },
			{ href: '/feeds', label: 'Feeds', icon: Rss, keywords: ['rss', 'reader'] },
			{
				href: '/library',
				label: 'Library',
				icon: Smile,
				keywords: ['emoji', 'stickers', 'gifs', 'trees']
			}
		]
	},
	{
		label: 'Revenue',
		items: [
			{
				href: '/billing',
				label: 'Billing',
				icon: CreditCard,
				keywords: ['pricing', 'subscriptions', 'subscribers', 'codes', 'paywall', 'usage']
			}
		]
	},
	{
		label: 'System',
		items: [
			{ href: '/data', label: 'Data', icon: Database, keywords: ['tables', 'records', 'browser'] },
			{ href: '/audit', label: 'Audit log', icon: ScrollText, keywords: ['history', 'changes'] },
			{ href: '/model-hub', label: 'Model hub', icon: Cpu, keywords: ['llm', 'ai', 'routing'] },
			{ href: '/settings', label: 'Settings', icon: Settings, keywords: ['discord', 'support'] }
		]
	}
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export function isNavActive(pathname: string, href: string): boolean {
	return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
