<script lang="ts">
	// The switch that makes any of this possible, and the people it finds — one
	// title's worth, on the title's own surface. Per TITLE, off by default, and
	// SYMMETRIC: both sides must have turned it on for the same title, so nobody
	// learns what is on somebody's playlist without being findable on theirs.
	//
	// Two consequences the copy and the markup have to keep. An EMPTY LIST IS THE
	// ORDINARY ANSWER, so finding nobody is never reported as a failure. And it is
	// not a growth prompt: nothing here counts friends or urges an invitation, and
	// nothing beyond the switch renders — or is asked of the server — while the
	// switch is off.
	import { toast } from 'svelte-sonner';
	import type { TrackedMedia } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { errorMessage } from '$lib/error-message.js';
	import { media } from '$lib/media-store.svelte.js';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import { companionsState, firstName } from '$lib/media-comparison-view.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import StartMediaComparisonModal from './start-media-comparison-modal.svelte';

	let { item }: { item: TrackedMedia } = $props();

	// ABSENT AND `false` BOTH MEAN NO — a privacy switch fails closed, and absent
	// is what every row written before this field existed says.
	const isOpen = $derived(item.openToCompany === true);

	// Asked for only while the viewer's own row is open — see the header.
	const answer = $derived(
		isOpen ? mediaComparisons.companions(item.provider, item.externalId) : undefined
	);
	const companions = $derived(companionsState(item.openToCompany, answer));

	let busy = $state(false);

	/**
	 * NOT optimistic: this is a consent act, and a switch that flipped ahead of
	 * the write would show somebody as findable before they were.
	 *
	 * Withdrawing has to keep working forever, which is why the field is a plain
	 * boolean and not a set-only flag. It has no bearing on comparisons that
	 * already exist — those were separately accepted, and they are left by their
	 * members rather than by going quiet here.
	 */
	async function setOpen(v: boolean) {
		if (busy) return;
		busy = true;
		try {
			await media.patch(item.id, { openToCompany: v });
			// Both directions change who this title's answer contains: the viewer's
			// own row rides in the same query the friends' rows do.
			mediaComparisons.invalidateCompanions(item.provider, item.externalId);
		} catch (e) {
			toast.error(errorMessage(e, "Couldn't change that just now."));
		} finally {
			busy = false;
		}
	}

	/** Who the create form is being opened for. Held past the close so the modal
	 *  keeps its shape through its own exit animation; `startOpen` is what
	 *  governs whether it is on screen. */
	let startFor = $state<{ id: string; name: string } | null>(null);
	let startOpen = $state(false);

	function askTo(id: string, name: string) {
		startFor = { id, name };
		startOpen = true;
	}
</script>

<div class="space-y-2.5 rounded-lg border p-3">
	<div class="flex items-start justify-between gap-4">
		<div class="min-w-0 space-y-0.5">
			<Label for="open-to-company-{item.id}" class="text-sm font-medium">
				Open to watching this together
			</Label>
			<p class="text-xs text-muted-foreground">
				A friend who's turned this on for the same title sees that you're watching it, and you see
				the same about them. Nothing else from your playlist, and nothing about how far either of
				you has got.
			</p>
		</div>
		<Switch
			id="open-to-company-{item.id}"
			checked={isOpen}
			disabled={busy}
			onCheckedChange={setOpen}
		/>
	</div>

	{#if companions.kind === 'loading'}
		<div class="h-9 animate-pulse rounded-lg bg-muted"></div>
	{:else if companions.kind === 'none'}
		<!-- The commonest answer. Said as a fact with the door left open, never as
		     a miss. -->
		<p class="text-xs text-muted-foreground">
			No one else so far. It's on, so if a friend turns it on for this too, you'll both see it.
		</p>
	{:else if companions.kind === 'some'}
		<ul class="space-y-1.5">
			{#each companions.companions as c (c.user.id)}
				<li class="flex items-center gap-2.5">
					<AvatarChip user={c.user} class="size-7 shrink-0" />
					<span class="min-w-0 flex-1 truncate text-sm">
						{firstName(c.user.name)} is watching this too
					</span>
					{#if c.comparisonId}
						<!-- Already comparing, so the door is the one that exists rather
						     than a second invitation. Dynamic route; this route-less
						     package can't type-resolve params. -->
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<Button
							size="sm"
							variant="ghost"
							class="shrink-0"
							href={`/social/watch/${c.comparisonId}`}
						>
							Open
						</Button>
					{:else}
						<Button
							size="sm"
							variant="outline"
							class="shrink-0"
							onclick={() => askTo(c.user.id, firstName(c.user.name))}
						>
							Watch together
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

{#if startFor}
	<!-- Keyed on the person, so opening it for somebody else re-seeds the form
	     rather than carrying the last one's audience into it. -->
	{#key startFor.id}
		<StartMediaComparisonModal
			bind:open={startOpen}
			scope="friend"
			audienceId={startFor.id}
			audienceLabel={startFor.name}
			mediaId={item.id}
		/>
	{/key}
{/if}
