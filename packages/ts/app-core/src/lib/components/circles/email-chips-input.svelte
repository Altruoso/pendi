<script lang="ts">
	import { X } from '@lucide/svelte';

	let {
		value = $bindable([]),
		placeholder = 'friend@email.com'
	}: { value?: string[]; placeholder?: string } = $props();

	let draft = $state('');
	const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

	function commit() {
		const e = draft.trim().toLowerCase().replace(/,+$/, '');
		if (e && EMAIL.test(e) && !value.includes(e)) value = [...value, e];
		draft = '';
	}

	function onkeydown(ev: KeyboardEvent) {
		if (ev.key === 'Enter' || ev.key === ',') {
			ev.preventDefault();
			commit();
		} else if (ev.key === 'Backspace' && !draft && value.length) {
			value = value.slice(0, -1);
		}
	}

	const remove = (e: string) => (value = value.filter((x) => x !== e));
</script>

<!-- Matches the shadcn Input look (h-8, rounded-lg, border-input, focus ring),
     but grows to wrap chips. -->
<div
	class="flex min-h-8 w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1 transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
>
	{#each value as e (e)}
		<span
			class="inline-flex items-center gap-1 rounded-md bg-muted py-0.5 pr-1 pl-2 text-xs"
		>
			{e}
			<button
				type="button"
				class="rounded-sm text-muted-foreground hover:text-foreground"
				onclick={() => remove(e)}
				aria-label="Remove {e}"
			>
				<X class="size-3" />
			</button>
		</span>
	{/each}
	<input
		class="h-6 min-w-[10rem] flex-1 appearance-none border-0 bg-transparent p-0 text-sm shadow-none outline-none placeholder:text-muted-foreground focus:ring-0 focus-visible:ring-0"
		type="email"
		{placeholder}
		bind:value={draft}
		{onkeydown}
		onblur={commit}
	/>
</div>
