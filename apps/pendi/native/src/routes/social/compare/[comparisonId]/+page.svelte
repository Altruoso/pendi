<script lang="ts">
	import Comparison from '@pendi/app-core/pages/comparison';
	import { page } from '$app/state';
</script>

<Comparison id={page.params.comparisonId ?? ''} />
