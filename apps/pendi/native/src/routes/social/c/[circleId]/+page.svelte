<script lang="ts">
	import ChatThread from '@pendi/app-core/pages/chat-thread';
	import { page } from '$app/state';
</script>

<ChatThread kind="circle" id={page.params.circleId ?? ''} />
