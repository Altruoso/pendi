<script lang="ts">
	// Widget adapter: the to-do plate. TodosCard is self-contained (fetches its
	// own data), so this just sizes it into the cell and suppresses taps while the
	// board is in edit mode (so drag/resize owns the cell).
	import type { WidgetProps } from '@pendi/widgets';
	import TodosCard from '../../components/todos-card.svelte';

	let { editing }: WidgetProps = $props();
</script>

<div
	class="h-full overflow-auto [&>section]:!mb-0 [&>section]:h-full"
	class:pointer-events-none={editing}
>
	<TodosCard />
</div>
