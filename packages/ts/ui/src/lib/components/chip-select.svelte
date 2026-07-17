<script lang="ts">
	import { X } from '@lucide/svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A tag input: committed values become visible, removable chips instead of a
	 * comma-separated string the user has to parse in their head. Type + Enter/comma
	 * commits, Backspace on an empty field removes the last chip, optional
	 * `suggestions` drive lightweight autocomplete. Value is a plain string[] in and
	 * out; no domain logic lives inside.
	 */
	let {
		value = $bindable([]),
		onValueChange,
		suggestions = [],
		placeholder = 'Add and press Enter',
		max,
		allowCustom = true,
		normalize = (raw: string) => raw.trim(),
		disabled = false,
		id,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: string[];
		onValueChange?: (v: string[]) => void;
		suggestions?: string[];
		placeholder?: string;
		max?: number;
		allowCustom?: boolean;
		normalize?: (raw: string) => string;
		disabled?: boolean;
		id?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	let draft = $state('');
	let active = $state(-1);
	let inputEl = $state<HTMLInputElement | null>(null);
	const uid = $props.id();
	const listId = `${uid}-list`;

	const atMax = $derived(max != null && value.length >= max);

	const matches = $derived.by(() => {
		const q = draft.trim().toLowerCase();
		return suggestions
			.filter((s) => !value.includes(s) && (q === '' ? true : s.toLowerCase().includes(q)))
			.slice(0, 6);
	});

	function set(next: string[]) {
		value = next;
		onValueChange?.(next);
	}

	function add(raw: string) {
		if (disabled || atMax) return;
		const v = normalize(raw);
		if (!v) return;
		if (!allowCustom && !suggestions.includes(v)) return;
		if (value.includes(v)) {
			draft = '';
			active = -1;
			return;
		}
		set([...value, v]);
		draft = '';
		active = -1;
	}

	function remove(v: string) {
		if (disabled) return;
		set(value.filter((x) => x !== v));
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ',') {
			e.preventDefault();
			if (active >= 0 && matches[active]) add(matches[active]);
			else add(draft);
		} else if (e.key === 'Backspace' && draft === '' && value.length) {
			e.preventDefault();
			remove(value[value.length - 1]);
		} else if (e.key === 'ArrowDown' && matches.length) {
			e.preventDefault();
			active = (active + 1) % matches.length;
		} else if (e.key === 'ArrowUp' && matches.length) {
			e.preventDefault();
			active = active <= 0 ? matches.length - 1 : active - 1;
		} else if (e.key === 'Escape') {
			active = -1;
		}
	}
</script>

<div class={cn('relative', className)}>
	<!-- Looks like a text field; clicking anywhere focuses the input. -->
	<div
		role="presentation"
		onclick={() => inputEl?.focus()}
		class={cn(
			'border-input bg-background focus-within:border-ring focus-within:ring-ring/50 flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5 text-sm transition-colors focus-within:ring-[3px]',
			disabled && 'pointer-events-none opacity-50'
		)}
	>
		{#each value as tag (tag)}
			<Badge variant="secondary" class="gap-1 pr-1">
				<span class="truncate">{tag}</span>
				<button
					type="button"
					tabindex="-1"
					aria-label={`Remove ${tag}`}
					class="hover:bg-background/60 -mr-0.5 grid size-4 place-items-center rounded-full transition-colors"
					onclick={(e) => {
						e.stopPropagation();
						remove(tag);
					}}
				>
					<X class="size-3" />
				</button>
			</Badge>
		{/each}
		<input
			bind:this={inputEl}
			bind:value={draft}
			{id}
			{disabled}
			aria-label={ariaLabel}
			placeholder={atMax ? '' : placeholder}
			autocomplete="off"
			role="combobox"
			aria-expanded={matches.length > 0}
			aria-controls={listId}
			aria-autocomplete="list"
			onkeydown={onKeydown}
			onblur={() => setTimeout(() => (active = -1), 120)}
			class="text-foreground placeholder:text-muted-foreground min-w-24 flex-1 bg-transparent outline-none disabled:cursor-not-allowed"
		/>
	</div>

	{#if matches.length > 0 && !atMax}
		<ul
			id={listId}
			class="bg-popover text-popover-foreground absolute z-50 mt-1 w-full overflow-hidden rounded-lg border shadow-md"
			role="listbox"
		>
			{#each matches as m, i (m)}
				<li>
					<button
						type="button"
						role="option"
						aria-selected={i === active}
						class={cn(
							'hover:bg-accent hover:text-accent-foreground w-full px-3 py-1.5 text-left text-sm transition-colors',
							i === active && 'bg-accent text-accent-foreground'
						)}
						onmousedown={(e) => {
							e.preventDefault();
							add(m);
						}}
					>
						{m}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
