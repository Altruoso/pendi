<script lang="ts">
	import InviteAccept from '@pendi/app-core/pages/invite-accept';
	import { page } from '$app/state';
</script>

<InviteAccept token={page.params.token ?? ''} />
