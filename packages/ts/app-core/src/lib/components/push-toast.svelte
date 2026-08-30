<script lang="ts">
	/**
	 * The in-app surface for a push that lands while the app is open — iOS shows
	 * no system banner for those, so this is the whole affordance. A custom toast
	 * loses sonner's own styling (`data-styled` goes false), which is why the
	 * container look is spelled out here.
	 */
	interface Props {
		title: string;
		body?: string;
		/** Absent when the push names nothing to open, which is what makes this a
		 *  plain notice rather than a control. */
		onOpen?: () => void;
		/** Supplied by svelte-sonner to every custom toast. */
		closeToast?: () => void;
	}

	let { title, body, onOpen, closeToast }: Props = $props();

	const BOX =
		'flex w-full flex-col gap-1 rounded-xl border bg-popover p-4 text-left text-popover-foreground shadow-lg';
</script>

{#snippet content()}
	<span class="text-sm font-medium">{title}</span>
	{#if body}
		<span class="line-clamp-2 text-sm text-muted-foreground">{body}</span>
	{/if}
{/snippet}

{#if onOpen}
	<button
		type="button"
		class="{BOX} cursor-pointer transition-colors hover:bg-accent"
		onclick={() => {
			closeToast?.();
			onOpen();
		}}
	>
		{@render content()}
	</button>
{:else}
	<div class={BOX}>
		{@render content()}
	</div>
{/if}
