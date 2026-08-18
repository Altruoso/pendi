<script lang="ts">
	import { Switch as SwitchPrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		checked = $bindable(false),
		size = 'default',
		...restProps
	}: WithoutChildrenOrChild<SwitchPrimitive.RootProps> & {
		size?: 'sm' | 'default';
	} = $props();
</script>

<!-- The checked track takes the MARK, not the raw accent, because the thumb on
     top of it is `bg-background` on the light family (it only becomes
     `--primary-foreground` under `dark:`). So on Dawn/Light/Contrast/Sand
     thumb-against-track is a mark relationship, not a fill one, and it was
     failing: Dawn × Clementine 2.72, Sand × Honey 1.69. The track is also
     `border-transparent`, and on Sand × Honey the checked and unchecked tracks
     differ by only 1.31:1, so on that pairing neither cue read and the switch
     had no visible state. With the mark the thumb clears 3.00 on every pairing.

     On the dark family this trades contrast rather than gaining it, and the
     direction is worth knowing before the next accent is added. Eleven of the
     fourteen dark pairings take the identity and do not move at all. The three
     that do are all Slate, whose dark-family `--primary-foreground` is
     `#f7f8fa` — near-WHITE ink, not the dark ink the other lifted accents
     carry — so lightening the track moves it toward the thumb: dusk 5.66 →
     4.50, umber 5.66 → 4.71, dark 5.66 → 5.43. All still well past the 3:1 a
     graphical object owes, which is why this is the right trade, but a light
     `--primary-foreground` means the mark push and the thumb push point the
     same way. Measure that pairing rather than assuming this helps it. -->
<SwitchPrimitive.Root
	bind:ref
	bind:checked
	data-slot="switch"
	data-size={size}
	class={cn(
		'data-checked:bg-primary-mark data-unchecked:bg-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 dark:data-unchecked:bg-input/80 shrink-0 rounded-full border border-transparent focus-visible:ring-3 aria-invalid:ring-3 data-[size=default]:h-[18.4px] data-[size=default]:w-[32px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] peer group/switch relative inline-flex items-center transition-all outline-none after:absolute after:-inset-x-3 after:-inset-y-2 data-disabled:cursor-not-allowed data-disabled:opacity-50',
		className
	)}
	{...restProps}
>
	<SwitchPrimitive.Thumb
		data-slot="switch-thumb"
		class="bg-background dark:data-unchecked:bg-foreground dark:data-checked:bg-primary-foreground rounded-full group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=sm]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0 pointer-events-none block ring-0 transition-transform rtl:data-[state=checked]:translate-x-[calc(-100%)]"
	/>
</SwitchPrimitive.Root>
