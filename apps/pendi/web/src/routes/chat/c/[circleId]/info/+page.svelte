<script lang="ts">
	import ChatCircleInfo from '@pendi/app-core/pages/chat-circle-info';
	import { page } from '$app/state';
</script>

<ChatCircleInfo id={page.params.circleId ?? ''} />
