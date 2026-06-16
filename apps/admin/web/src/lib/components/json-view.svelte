<script lang="ts">
	import { prettyJson } from '$lib/format';

	let { value, max = 384 }: { value: unknown; max?: number } = $props();
</script>

<pre
	class="overflow-auto rounded-lg bg-muted/50 p-3 font-mono text-xs ring-1 ring-border"
	style="max-height: {max}px">{prettyJson(value)}</pre>
