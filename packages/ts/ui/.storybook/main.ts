import type { StorybookConfig } from '@storybook/sveltekit';

const config: StorybookConfig = {
	// Stories live in src/stories (NOT src/lib): svelte-package ships everything
	// under src/lib, and story files must never reach the published dist.
	stories: ['../src/**/*.mdx', '../src/**/*.stories.@(js|ts|svelte)'],
	addons: ['@storybook/addon-svelte-csf', '@storybook/addon-docs', '@storybook/addon-a11y'],
	framework: {
		name: '@storybook/sveltekit',
		options: {}
	},
	staticDirs: ['../static']
};

export default config;
