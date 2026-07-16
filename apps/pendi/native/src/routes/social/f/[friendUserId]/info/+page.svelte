<script lang="ts">
	import ChatFriendInfo from '@pendi/app-core/pages/chat-friend-info';
	import { page } from '$app/state';
</script>

<ChatFriendInfo id={page.params.friendUserId ?? ''} />
