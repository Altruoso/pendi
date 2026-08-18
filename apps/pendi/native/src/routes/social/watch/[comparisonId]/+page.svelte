<script lang="ts">
	import MediaComparison from '@pendi/app-core/pages/media-comparison';
	import { page } from '$app/state';
</script>

<MediaComparison id={page.params.comparisonId ?? ''} />
