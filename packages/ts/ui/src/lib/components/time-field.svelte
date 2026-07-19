<script lang="ts" module>
	const pad = (n: number) => String(n).padStart(2, '0');

	function parse(v: string | undefined): { h: number; m: number } | null {
		const match = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim());
		if (!match) return null;
		const h = Number(match[1]);
		const m = Number(match[2]);
		if (h > 23 || m > 59) return null;
		return { h, m };
	}

	/** Display a canonical "HH:mm" honouring an explicit 12h/24h preference. */
	export function formatTime(v: string, hour12: boolean): string {
		const p = parse(v);
		if (!p) return v ?? '';
		if (!hour12) return `${pad(p.h)}:${pad(p.m)}`;
		const ap = p.h < 12 ? 'AM' : 'PM';
		const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
		return `${h12}:${pad(p.m)} ${ap}`;
	}
</script>

<script lang="ts">
	import { Clock } from '@lucide/svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A themed time picker that replaces bare `<input type="time">`. The canonical
	 * bound value is always "HH:mm" 24h (so superforms/zod are untouched); only the
	 * DISPLAY honours `hour12`, explicitly via prop rather than silent OS locale. The
	 * popover offers hour/minute wheels plus a typed field, and renders identically
	 * across iOS WebView, Android WebView, and desktop.
	 */
	let {
		value = $bindable(),
		onValueChange,
		minuteStep = 5,
		hour12 = false,
		disabled = false,
		id,
		name,
		placeholder = 'Set a time',
		'aria-label': ariaLabel,
		class: className,
		...restProps
	}: {
		value?: string;
		onValueChange?: (v: string) => void;
		minuteStep?: number;
		hour12?: boolean;
		disabled?: boolean;
		id?: string;
		name?: string;
		placeholder?: string;
		'aria-label'?: string;
		class?: string;
		[key: string]: unknown;
	} = $props();

	let open = $state(false);
	let hourCol = $state<HTMLElement | null>(null);
	let minCol = $state<HTMLElement | null>(null);

	const parsed = $derived(parse(value));
	const curH = $derived(parsed?.h ?? -1);
	const curM = $derived(parsed?.m ?? -1);
	const display = $derived(value && parsed ? formatTime(value, hour12) : '');

	const hours = Array.from({ length: 24 }, (_, i) => i);
	const minutes = $derived(
		Array.from({ length: Math.ceil(60 / minuteStep) }, (_, i) => i * minuteStep)
	);

	function set(h: number, m: number) {
		const v = `${pad(h)}:${pad(m)}`;
		value = v;
		onValueChange?.(v);
	}
	function setHour(h: number) {
		set(h, curM < 0 ? 0 : curM);
	}
	function setMinute(m: number) {
		set(curH < 0 ? 0 : curH, m);
	}
	function onType(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value.trim();
		const p = parse(raw);
		if (p) set(p.h, p.m);
	}
	// Enter commits the typed time and closes the popover (it must never bubble
	// into a surrounding form submit).
	function onTypedKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		onType(e);
		open = false;
	}

	// Centre the current selection when the popover opens.
	$effect(() => {
		if (!open) return;
		queueMicrotask(() => {
			hourCol?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' });
			minCol?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' });
		});
	});
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		{id}
		{disabled}
		aria-label={ariaLabel}
		class={cn(
			'border-input bg-background hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-ring/50 inline-flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 text-sm transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50',
			className
		)}
		{...restProps}
	>
		<span class={cn('tabular-nums', !display && 'text-muted-foreground')}>
			{display || placeholder}
		</span>
		<Clock class="text-muted-foreground size-4" />
	</Popover.Trigger>
	{#if name}
		<input type="hidden" {name} value={value ?? ''} />
	{/if}
	<Popover.Content class="w-56 p-2">
		<input
			type="text"
			inputmode="numeric"
			aria-label="Type a time as HH:mm"
			placeholder="HH:mm"
			value={parsed ? `${pad(curH)}:${pad(curM)}` : ''}
			onchange={onType}
			onkeydown={onTypedKeydown}
			class="border-input focus-visible:border-ring focus-visible:ring-ring/50 mb-2 h-8 w-full rounded-md border bg-transparent px-2.5 text-center text-sm tabular-nums outline-none focus-visible:ring-[3px]"
		/>
		<div class="flex gap-1.5">
			<div
				bind:this={hourCol}
				class="h-40 flex-1 snap-y overflow-y-auto scroll-smooth rounded-md"
				role="listbox"
				aria-label="Hour"
			>
				{#each hours as h (h)}
					<button
						type="button"
						role="option"
						aria-selected={h === curH}
						data-selected={h === curH}
						onclick={() => setHour(h)}
						class={cn(
							'hover:bg-muted block w-full snap-center rounded-md py-1.5 text-center text-sm tabular-nums transition-colors',
							h === curH && 'bg-accent text-accent-foreground font-semibold'
						)}
					>
						{pad(h)}
					</button>
				{/each}
			</div>
			<div class="text-muted-foreground flex items-center font-semibold">:</div>
			<div
				bind:this={minCol}
				class="h-40 flex-1 snap-y overflow-y-auto scroll-smooth rounded-md"
				role="listbox"
				aria-label="Minute"
			>
				{#each minutes as m (m)}
					<button
						type="button"
						role="option"
						aria-selected={m === curM}
						data-selected={m === curM}
						onclick={() => setMinute(m)}
						class={cn(
							'hover:bg-muted block w-full snap-center rounded-md py-1.5 text-center text-sm tabular-nums transition-colors',
							m === curM && 'bg-accent text-accent-foreground font-semibold'
						)}
					>
						{pad(m)}
					</button>
				{/each}
			</div>
		</div>
	</Popover.Content>
</Popover.Root>
