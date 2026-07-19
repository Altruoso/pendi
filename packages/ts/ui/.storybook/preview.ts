import type { Preview } from '@storybook/sveltekit';

// Same self-hosted faces the apps bundle, so typography matches production.
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/fraunces/index.css';
// Accessible faces the data-app-font axis can swap in (see app.css).
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/opendyslexic/400.css';
import '@fontsource/opendyslexic/700.css';
// The full design system: Tailwind tokens, theme + accent axes, base styles.
import '../src/lib/app.css';

/** Mirrors PrefsStore.apply() (@pendi/app-core prefs.svelte.ts): the three axes
 *  live on <html> as data-theme / data-accent / data-app-font, and the
 *  dark-family themes also carry the `dark` class + a dark color-scheme. */
const THEMES = ['dawn', 'dusk', 'light', 'dark', 'contrast'] as const;
const ACCENTS = ['clementine', 'sage', 'terracotta', 'sky', 'lavender', 'honey', 'slate'] as const;
const FONTS = ['default', 'atkinson', 'opendyslexic', 'apple'] as const;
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
		},
		font: {
			description: 'Pendi app font (data-app-font on <html>)',
			toolbar: {
				title: 'Font',
				icon: 'document',
				items: [...FONTS],
				dynamicTitle: true
			}
		}
	},
	initialGlobals: {
		theme: 'dawn',
		accent: 'clementine',
		font: 'default'
	},
	decorators: [
		(story, context) => {
			const theme = (context.globals.theme as string) || 'dawn';
			const accent = (context.globals.accent as string) || 'clementine';
			const font = (context.globals.font as string) || 'default';
			const el = document.documentElement;
			el.dataset.theme = theme;
			el.dataset.accent = accent;
			if (font === 'default') delete el.dataset.appFont;
			else el.dataset.appFont = font;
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
