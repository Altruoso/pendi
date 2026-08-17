<script lang="ts">
	// One title, watched together — the full view. Where the card is a glance on
	// somebody's page, this is the whole of it: everyone in it, where each of
	// them is, and every act that changes the arrangement.
	//
	// Three things it is deliberately NOT. There is no chart, because a position
	// is not a series — how far through a title somebody is has no per-day shape,
	// and the pace question belongs to a tracker comparison, which already has a
	// real axis and real statistics behind it. There is no ordering control,
	// because every ordering of these rows is a ranking. And there is nothing at
	// all at the finish line: no badge, no colour, no completed state about
	// anybody but the person reading it.
	//
	// What the steward may edit is much narrower than a tracker comparison's, and
	// that narrowness is the point of the entity: the TITLE'S IDENTITY is not
	// patchable by anyone, ever. A different title is a different comparison, in
	// exactly the way a different audience is — letting a steward swap it would
	// retarget every other member's consent at something they never agreed to
	// watch. What is left is the shared display: a title that was wrong or has
	// since been better romanised, and art the creator's row did not have.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	// Types from `@pendi/types` are deliberately NOT imported under their own
	// names here: svelte-package names the generated component class after the
	// file, so a `MediaComparison` type in scope collides with the
	// `MediaComparison` component in the emitted .d.ts and the default export
	// resolves to the type — which fails at every route that mounts this page,
	// and only once the package is built.
	import { UpdateMediaComparisonRequest } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import { ExternalLink, Pencil, Plus, Tv } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { isGone } from '$lib/api-errors.js';
	import { errorMessage } from '$lib/error-message.js';
	import { media } from '$lib/media-store.svelte.js';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import {
		canStepOut,
		invitedAs,
		isOwnedBy,
		isPendingFor,
		isWatchingOnly,
		needsTheirCopy,
		notInYet,
		NOT_HERE_ANY_MORE,
		withWhomLabel
	} from '$lib/media-comparison-view.js';
	import BackButton from '$lib/components/back-button.svelte';
	import BindMediaModal from '$lib/components/media-comparisons/bind-media-modal.svelte';
	import MediaPositions from '$lib/components/media-comparisons/media-positions.svelte';

	let { id }: { id: string } = $props();

	onMount(() => {
		void media.load();
		// Idempotent: opens the live wiring, so an open page follows everybody
		// else's marks and membership changes rather than only the viewer's own.
		mediaComparisons.start();
	});

	const c = $derived(mediaComparisons.get(id));
	const me = $derived(auth.user?.id ?? '');

	const pending = $derived(!!c && isPendingFor(c, me));
	/** Accepted, and their row points at a copy that no longer exists. NOT the
	 *  same page-state as `pending`, and there is deliberately no `needsMe` here
	 *  joining the two any more: one of them is not in yet and the other is
	 *  already in with a broken pointer, and folding them together is what cost a
	 *  dangling member the exit and the member list. */
	const dangling = $derived(!!c && needsTheirCopy(c, me));
	const watchingOnly = $derived(!!c && isWatchingOnly(c, me));
	const asWatcher = $derived(!!c && pending && invitedAs(c, me) === 'watcher');
	// Stewardship, never `c.owner` — the creator field is historical and happily
	// names somebody who has since left.
	const steward = $derived(!!c && isOwnedBy(c, me));
	/** Whether stepping out is offered at all. The server refuses it to the
	 *  CREATOR alone, who ends it instead, so `canStepOut` reads `owner` — the one
	 *  question on this page that field is the right answer to, and deliberately
	 *  not the stewardship above, which an heir also has. */
	const canLeave = $derived(!!c && canStepOut(c, me));
	const waiting = $derived(c ? notInYet(c).filter((m) => m.user.id !== me) : []);
	const withWhom = $derived(c ? withWhomLabel(c, me) : '');

	const ownRow = $derived(
		c
			? media.tracked.find((t) => t.provider === c.provider && t.externalId === c.externalId)
			: undefined
	);
	const cover = $derived(c?.imageUrl ?? ownRow?.imageUrl);
	const catalogUrl = $derived(c?.url?.startsWith('https://') ? c.url : undefined);

	let bindOpen = $state(false);
	let editOpen = $state(false);
	let leaveOpen = $state(false);
	let deleteOpen = $state(false);
	let busy = $state(false);

	async function confirmBind(mediaId: string) {
		if (!c) return;
		const wasWatching = watchingOnly;
		busy = true;
		try {
			if (pending) {
				await mediaComparisons.accept(c.id, { mediaId });
				toast.success("You're in 🧡");
			} else {
				await mediaComparisons.bind(c.id, { mediaId });
				toast.success(wasWatching ? "You're watching this alongside them now 🧡" : 'Linked.');
			}
			bindOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't save that just now."));
		} finally {
			busy = false;
		}
	}

	async function followAlong() {
		if (!c) return;
		busy = true;
		try {
			await mediaComparisons.accept(c.id, {});
			toast.success("You're following along 🧡");
			bindOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			busy = false;
		}
	}

	async function decline() {
		if (!c) return;
		try {
			await mediaComparisons.decline(c.id);
			await goto(resolve('/social'));
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't respond just now."));
		}
	}

	async function leave() {
		if (!c) return;
		try {
			await mediaComparisons.leave(c.id);
			await goto(resolve('/social'));
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't step out just now."));
		}
	}

	async function remove() {
		if (!c) return;
		try {
			await mediaComparisons.remove(c.id);
			await goto(resolve('/social'));
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't end it just now."));
		}
	}

	// ── The steward's edit: the shared DISPLAY, and nothing about the subject ──
	const editForm = superForm(
		defaults({ title: '', imageUrl: null }, zod4(UpdateMediaComparisonRequest)),
		{
			SPA: true,
			resetForm: false,
			validators: zod4Client(UpdateMediaComparisonRequest),
			async onUpdate({ form: f }) {
				if (!f.valid || !c) return;
				try {
					await mediaComparisons.update(c.id, {
						title: f.data.title,
						// `null` CLEARS the shared art and drops every viewer back to
						// whatever their own row shows; an empty box means exactly that.
						imageUrl: f.data.imageUrl?.trim() ? f.data.imageUrl.trim() : null
					});
					toast.success('Updated.');
					editOpen = false;
				} catch (e) {
					toast.error(
						isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't save that just now.")
					);
				}
			}
		}
	);
	const {
		form: editData,
		enhance: editEnhance,
		submitting: editSubmitting,
		reset: editReset
	} = editForm;

	function openEdit() {
		if (!c) return;
		editReset({ data: { title: c.title, imageUrl: c.imageUrl ?? null } });
		editOpen = true;
	}
</script>

{#snippet putYoursIn()}
	<!-- The one direction that moves, on the viewer's own row and nobody else's.
	     There is deliberately no control for the reverse: everybody else agreed to
	     an arrangement with a known set of people showing their progress, and
	     quietly stopping while carrying on reading changes that for all of them
	     without anyone being asked. Stepping out is the honest exit, and it lives
	     at the bottom of this page with everything else that ends something. -->
	<Button size="sm" variant="ghost" class="gap-1.5" onclick={() => (bindOpen = true)}>
		<Plus class="size-3.5" /> Put yours in
	</Button>
{/snippet}

<div class="mx-auto w-full max-w-2xl space-y-5 px-5 py-4">
	<BackButton />

	{#if c === undefined}
		<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
	{:else if c === null}
		<!-- Gone, or the viewer is no longer in it. Nothing here says which: a
		     member removed and a comparison deleted read the same on purpose. -->
		<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
			This one isn't here any more.
		</p>
	{:else}
		<div class="flex gap-4">
			{#if cover}
				<img src={cover} alt="" class="h-32 w-22 shrink-0 rounded-lg object-cover" />
			{:else}
				<span class="flex h-32 w-22 shrink-0 items-center justify-center rounded-lg bg-muted">
					<Tv class="size-6 text-muted-foreground" />
				</span>
			{/if}
			<div class="min-w-0 flex-1 space-y-1">
				<h1 class="font-display text-xl leading-tight font-semibold">{c.title}</h1>
				{#if withWhom}
					<!-- Named from MEMBERSHIP, never from `owner`: that field is the
					     historical creator and can credit somebody long gone. -->
					<p class="text-sm text-muted-foreground">Watching with {withWhom}</p>
				{/if}
				<div class="flex flex-wrap gap-2 pt-1">
					{#if catalogUrl}
						<Button variant="outline" size="sm" class="gap-1.5" href={catalogUrl} target="_blank">
							<ExternalLink class="size-3.5" /> Look it up
						</Button>
					{/if}
					{#if steward}
						<Button variant="ghost" size="sm" class="gap-1.5" onclick={openEdit}>
							<Pencil class="size-3.5" /> Edit
						</Button>
					{/if}
				</div>
			</div>
		</div>

		<!-- **PENDING is the only state that replaces the page; a DANGLING binding
		     adds to it.** They are not the same kind of thing and were treated as
		     one. Somebody who has not answered has no business reading anybody's
		     progress, so an unanswered offer is the whole page. Somebody whose copy
		     came loose is already IN: they accepted, everybody else agreed to an
		     arrangement that includes them, and their power over their own row is
		     total regardless (docs/COMPARISONS.md). Hiding the page from them took
		     away the exit, the end-it control if they were the steward, and the sight
		     of everyone they are in it with — over a broken pointer they may not even
		     want to repair. -->
		{#if pending}
			<div class="space-y-2.5 rounded-xl border p-4">
				<p class="text-sm text-muted-foreground">
					{#if asWatcher}
						<!-- The upgrade is theirs to make, so the offer says so rather than
						     leaving the one-way arrangement looking final. -->
						An invitation to follow along. You'd see how far they've got and show none of your own — and
						you can put your own copy in whenever you like.
					{:else}
						An invitation to watch this one side by side.
					{/if}
				</p>
				<div class="flex flex-wrap gap-2">
					{#if asWatcher}
						<Button disabled={busy} onclick={followAlong}>
							{busy ? 'One moment…' : 'Follow along'}
						</Button>
					{:else}
						<Button onclick={() => (bindOpen = true)}>I'm watching this too</Button>
					{/if}
					<Button variant="ghost" onclick={decline}>Not now</Button>
				</div>
			</div>
		{:else}
			{#if dangling}
				<!-- The repair, offered ALONGSIDE everything else rather than instead of
				     it. The cause is stated only where it is known: a binding dangles
				     when the copy it pointed at stopped existing, and untracking the
				     title is the whole of that — adding it back afterwards is one way it
				     happens and not the only one. So the sentence turns on whether there
				     is a row to point at, exactly as `bind-media-modal.svelte` already
				     does; naming a re-add to somebody who simply untracked it describes
				     a thing they did not do. -->
				<div class="space-y-2.5 rounded-xl border p-4">
					<p class="text-sm text-muted-foreground">
						{#if ownRow}
							Your copy came loose — this points your row at the one on your playlist now.
						{:else}
							Your copy came loose when this left your playlist. Add it back there and come back to
							link it — or step out, and nothing of yours is shown.
						{/if}
					</p>
					<div class="flex flex-wrap gap-2">
						<Button onclick={() => (bindOpen = true)}>Link my copy</Button>
					</div>
				</div>
			{/if}
			<div class="space-y-3">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Where everyone is
				</h2>
				<!-- The member list, in the server's own order. No sort control, and
				     no way to add one: `memberRows` returns a readonly array, so an
				     ordering is a type error rather than a review comment. -->
				<!-- Passed CONDITIONALLY rather than gated inside the snippet: a
				     snippet prop is truthy whatever its body emits, so a snippet that
				     rendered nothing would still make the row reserve a slot for it. -->
				<MediaPositions
					comparison={c}
					currentUserId={me}
					showLastWatched
					mineAction={watchingOnly ? putYoursIn : undefined}
				/>
				{#if waiting.length}
					<!-- A neutral fact about people who owe nobody an answer. They are
					     not in yet; they are not late. -->
					<p class="text-xs text-muted-foreground">
						{waiting.length === 1
							? `${waiting[0].user.name.trim().split(/\s+/)[0]} is`
							: `${waiting.length} are`} not in yet.
					</p>
				{/if}
			</div>

			<!-- A toolbar renders only when it has something to offer: the creator of
			     a comparison nobody has joined yet neither steps out of it nor is
			     handed an empty rule above nothing. -->
			{#if canLeave || steward}
				<div class="flex flex-wrap justify-end gap-2 border-t pt-4">
					<!-- Stepping out is always one tap away, and it never asks why —
					     including for an HEIR steward, who can look after this one but
					     never asked to. It is NOT offered to the creator: the server
					     refuses them the exit and tells them to end it instead, so the
					     button could only ever fail, and a 400 nobody can act on is worse
					     than no button. They end it, right beside this. The tracker
					     comparison page carries the same pair of controls under the same
					     rule; `canStepOut` holds it for both so the two cannot drift. -->
					{#if canLeave}
						<Button
							variant="ghost"
							size="sm"
							class="text-muted-foreground hover:text-destructive"
							onclick={() => (leaveOpen = true)}
						>
							Step out
						</Button>
					{/if}
					{#if steward}
						<Button
							variant="ghost"
							size="sm"
							class="text-destructive"
							onclick={() => (deleteOpen = true)}
						>
							End it for everyone
						</Button>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</div>

{#if c}
	<BindMediaModal
		bind:open={bindOpen}
		comparison={c}
		moment={pending ? 'accept' : watchingOnly ? 'upgrade' : 'repair'}
		{busy}
		onConfirm={confirmBind}
		onWatchInstead={pending ? followAlong : undefined}
	/>

	<!-- The steward's form. `mediaKind`, `provider` and `externalId` are absent
	     from `UpdateMediaComparisonRequest` permanently, so there is nothing here
	     that could retarget what is being watched — only what everybody reads. -->
	<ResponsiveModal
		bind:open={editOpen}
		title="Edit the shared display"
		description="What everyone in this one sees. It doesn't change which title it is."
		class="sm:max-w-md"
	>
		<form method="POST" use:editEnhance class="space-y-4">
			<Form.Field form={editForm} name="title" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Title</Form.Label>
						<Input {...props} bind:value={$editData.title} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={editForm} name="imageUrl" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Cover image</Form.Label>
						<Input
							{...props}
							bind:value={
								() => $editData.imageUrl ?? '', (v) => ($editData.imageUrl = v ? String(v) : null)
							}
							placeholder="https://…"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<p class="text-xs text-muted-foreground">
				Leave the image empty and everyone falls back to whatever their own copy shows.
			</p>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (editOpen = false)} disabled={$editSubmitting}>
					Cancel
				</Button>
				<Form.Button disabled={$editSubmitting}>
					{$editSubmitting ? 'Saving…' : 'Save'}
				</Form.Button>
			</div>
		</form>
	</ResponsiveModal>

	<!-- Stepping out is always right here, and it never asks why. -->
	<ConfirmDialog
		bind:open={leaveOpen}
		title={watchingOnly ? `Stop following “${c.title}”?` : `Step out of “${c.title}”?`}
		description="You'll stop seeing how far the others have got, and they'll stop seeing yours. Your playlist and everything you've marked stay exactly as they are."
		confirmLabel={watchingOnly ? 'Stop following' : 'Step out'}
		cancelLabel="Stay"
		onConfirm={() => void leave()}
	/>

	<ConfirmDialog
		bind:open={deleteOpen}
		destructive
		title={`End “${c.title}” for everyone?`}
		description="It disappears for everyone in it. Nobody's playlist or progress is touched."
		confirmLabel="End it"
		cancelLabel="Keep it"
		onConfirm={() => void remove()}
	/>
{/if}
