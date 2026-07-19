import type { Preview } from '@storybook/sveltekit';

// Same self-hosted faces the apps bundle, so typography matches production.
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/fraunces/index.css';
// The full design system: Tailwind tokens, theme + accent axes, base styles.
import '../src/lib/app.css';

/** Mirrors PrefsStore.apply() (@pendi/app-core prefs.svelte.ts): the two axes
 *  live on <html> as data-theme / data-accent, and the dark-family themes also
 *  carry the `dark` class + a dark color-scheme. */
const THEMES = ['dawn', 'dusk', 'light', 'dark', 'contrast'] as const;
const ACCENTS = ['clementine', 'sage', 'terracotta', 'sky', 'lavender', 'honey', 'slate'] as const;
const DARK_THEMES = new Set(['dusk', 'dark']);

const preview: Preview = {
	globalTypes: {
		theme: {
			description: 'Pendi surface theme (data-theme on <html>)',
			toolbar: {
				title: 'Theme',
				icon: 'paintbrush',
				items: [...THEMES],
				dynamicTitle: true
			}
		},
		accent: {
			description: 'Pendi accent (data-accent on <html>)',
			toolbar: {
				title: 'Accent',
				icon: 'circlehollow',
				items: [...ACCENTS],
				dynamicTitle: true
			}
		}
	},
	initialGlobals: {
		theme: 'dawn',
		accent: 'clementine'
	},
	decorators: [
		(story, context) => {
			const theme = (context.globals.theme as string) || 'dawn';
			const accent = (context.globals.accent as string) || 'clementine';
			const el = document.documentElement;
			el.dataset.theme = theme;
			el.dataset.accent = accent;
			const isDark = DARK_THEMES.has(theme);
			el.classList.toggle('dark', isDark);
			el.style.colorScheme = isDark ? 'dark' : 'light';
			return story();
		}
	],
	parameters: {
		// The design system owns the canvas: body background/foreground come from
		// app.css tokens, so Storybook's own background switcher must stay out.
		backgrounds: { disable: true },
		controls: {
			matchers: {
				color: /(background|color)$/i,
				date: /Date$/i
			}
		}
	}
};

export default preview;
