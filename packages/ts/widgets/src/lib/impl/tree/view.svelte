<script lang="ts">
	// Threlte <Canvas> host for a baked tree. Kept separate from the scene so the
	// widget can lazy-load this (and with it THREE + Threlte) only when a tree is
	// actually on the board. The renderer is transparent by default, so the
	// widget's gradient shows through.
	import { Canvas } from '@threlte/core';
	import TreeScene from './scene.svelte';
	import type { BakedStage, PresetMeta, TreeSpec } from '@pendi/florasynth';

	interface Props {
		stage: BakedStage;
		spec: TreeSpec;
		preset: PresetMeta;
		/** The texture DIRECTORY; the cache epoch rides `assetVersion`, not this. */
		textureBaseUrl: string;
		assetVersion?: number;
		interactive?: boolean;
		autoRotate?: boolean;
		keyboard?: boolean;
		maxLeaves?: number;
		onTap?: () => void;
		rainKey?: number;
		sky?: string;
		ground?: string;
		skyHdrUrl?: string;
		groundTexUrl?: string;
	}
	let props: Props = $props();
</script>

<Canvas>
	<TreeScene {...props} />
</Canvas>
