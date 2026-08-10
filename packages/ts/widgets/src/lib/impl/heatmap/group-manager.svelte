<script lang="ts">
	// Manage reusable tracker GROUPS ("Family" = people, "Anime" = shows). A group
	// is the WHO/WHAT (a named set of member refs of one refKind); trackers fold
	// over it with their own metric. Define once, reuse everywhere — editing the
	// group updates every tracker that references it. All I/O via app-injected ctx
	// ports; with no host support it degrades to a teach note.
	//
	// The editor validates against the same DTO the ports take, so a name past the
	// 80 the server enforces is refused on the field instead of dying in a promise
	// nobody was listening to: `save()` used to be `try`/`finally` with no `catch`,
	// which meant a rejected write stopped the spinner, left the editor open, and
	// told the person nothing at all.
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import { cn } from '@pendi/ui/utils';
	import { Plus, Trash2, Users, Check } from '@lucide/svelte';
	import {
		CreateTrackerGroupRequest,
		TrackerRefKind,
		type TrackerGroup,
		type TrackerRefKind as RefKind
	} from '@pendi/types';
	import type { TrackerCtx } from '../../types.js';
	import { HEAT_COLORS, baseColor } from './palette.js';

	let {
		open = $bindable(false),
		ctx
	}: {
		open?: boolean;
		ctx: TrackerCtx;
	} = $props();
	// Which systems a group of this refKind can drive (for the helper copy).
	const REFKIND_LABEL: Record<string, string> = {
		conversation: 'People (chats)',
		circle: 'Circles',
		pursuit: 'Pursuits',
		project: 'Projects',
		rhythm: 'Rhythms',
		commitment: 'Commitments',
		amenity: 'Amenities',
		media: 'Shows / games',
		libraryKind: 'Library kinds'
	};
	// Which systems drive each refKind's members (for ref lookup).
	const REFKIND_SYSTEM: Record<
		string,
		'messages' | 'pursuit' | 'project' | 'rhythm' | 'commitment' | 'amenity' | 'media'
	> = {
		conversation: 'messages',
		pursuit: 'pursuit',
		project: 'project',
		rhythm: 'rhythm',
		commitment: 'commitment',
		amenity: 'amenity',
		media: 'media'
	};

	/** Said by the schema for a name of only spaces, and by the error map below
	 *  for one with nothing in it — the same mistake, so the same sentence
	 *  (Zod's own is "Too small: expected string to have >=1 characters"). */
	const BLANK_NAME = 'Give the group a name — "Family", "The shows we watch".';
	/** The editor's shape IS the create DTO — a fresh object over its own fields so
	 *  the extra check below can never leak back onto the shared schema. The only
	 *  thing added is that `min(1)` admits "   ", which is not a name anyone typed. */
	const GroupForm = z.object({ ...CreateTrackerGroupRequest.shape }).check((issueCtx) => {
		const v = issueCtx.value;
		if (typeof v?.name === 'string' && v.name.length > 0 && v.name.trim().length === 0)
			issueCtx.issues.push({ code: 'custom', input: v.name, path: ['name'], message: BLANK_NAME });
	});
	const groupFormError: z.core.$ZodErrorMap = (issue) =>
		issue.code === 'too_small' && issue.path?.length === 1 && issue.path[0] === 'name'
			? BLANK_NAME
			: undefined;

	const NEW_GROUP = {
		emoji: '👪',
		color: 'connection',
		refKind: 'conversation' as RefKind
	};

	/** A group's own fields, or a blank one. Members are copied VERBATIM: a member
	 *  the picker can't show (a dynamic `filter` member, which only the API and the
	 *  chat tools create) is still a member, and an editor that quietly dropped it
	 *  would delete part of somebody's group for opening it. */
	function seedGroup(g?: TrackerGroup | null) {
		return {
			name: g?.name ?? '',
			emoji: g?.emoji ?? NEW_GROUP.emoji,
			color: g?.color ?? NEW_GROUP.color,
			refKind: g?.refKind ?? NEW_GROUP.refKind,
			members: (g?.members ?? []).map((m) => ({ ...m }))
		};
	}

	const form = superForm(defaults(seedGroup(null), zod4(GroupForm)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(GroupForm, { error: groupFormError }),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			saveError = '';
			const payload = { ...f.data, name: f.data.name.trim() };
			try {
				if (editing) {
					await ctx.updateTrackerGroup?.(editing.id, payload);
				} else if (ctx.createTrackerGroup) {
					// Null is this port's "it didn't happen"; before, nothing read it and
					// the editor closed on a group that was never made.
					if (!(await ctx.createTrackerGroup(payload))) {
						saveError = "That didn't save. Give it another go in a moment.";
						return;
					}
				}
			} catch {
				saveError = "That didn't save. Give it another go in a moment.";
				return;
			}
			cancel();
		}
	});
	const { form: formData, errors, enhance, submitting, reset } = form;

	const groups = $derived(ctx.listTrackerGroups?.() ?? undefined);
	const members = $derived($formData.members ?? []);

	// ── editor state (create OR edit one group) ──
	let editing = $state<TrackerGroup | null>(null);
	let creating = $state(false);
	let saveError = $state('');

	// Candidate refs for the chosen refKind (loaded from the host).
	let candidates = $state<Array<{ id: string; label: string }>>([]);
	let loadingRefs = $state(false);
	let refsForKind = $state<string | null>(null);

	$effect(() => {
		const kind = $formData.refKind;
		const sys = REFKIND_SYSTEM[kind];
		if (!(creating || editing) || !sys || !ctx.listSignalRefs) return;
		if (refsForKind === kind) return;
		refsForKind = kind;
		loadingRefs = true;
		void ctx
			.listSignalRefs(sys)
			.then((r) => (candidates = r))
			.catch(() => (candidates = []))
			.finally(() => (loadingRefs = false));
	});

	function startCreate() {
		editing = null;
		creating = true;
		saveError = '';
		reset({ data: seedGroup(null) });
		refsForKind = null;
		candidates = [];
	}
	function startEdit(g: TrackerGroup) {
		creating = false;
		editing = g;
		saveError = '';
		reset({ data: seedGroup(g) });
		refsForKind = null;
		candidates = [];
	}
	function cancel() {
		creating = false;
		editing = null;
		saveError = '';
	}

	function toggleMember(c: { id: string; label: string }) {
		$formData.members = members.some((m) => m.ref === c.id)
			? members.filter((m) => m.ref !== c.id)
			: [...members, { ref: c.id, label: c.label }];
	}

	async function remove(g: TrackerGroup) {
		if (typeof window !== 'undefined' && !window.confirm(`Delete the "${g.name}" group?`)) return;
		saveError = '';
		try {
			await ctx.deleteTrackerGroup?.(g.id);
		} catch {
			saveError = "That didn't delete. Give it another go in a moment.";
		}
	}
</script>

<ResponsiveModal
	bind:open
	title="Groups"
	description="Reusable collections you can track together — a family of people, a set of shows. Define once, use in any tracker."
>
	<div class="space-y-4">
		{#if !ctx.listTrackerGroups}
			<p class="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
				Groups need a Pendi account.
			</p>
		{:else if creating || editing}
			<!-- Editor -->
			<form method="POST" use:enhance class="space-y-3">
				<Form.Field {form} name="name">
					<Form.Control>
						{#snippet children({ props })}
							<Input
								{...props}
								bind:value={$formData.name}
								placeholder="Name (e.g. &quot;Family&quot;)"
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors class="text-xs" />
				</Form.Field>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="space-y-1.5">
						<span class="text-[11px] font-medium text-muted-foreground">Icon</span>
						<EmojiPicker
							value={$formData.emoji ?? ''}
							onSelect={(e) => ($formData.emoji = e)}
							placeholder="👪"
						/>
					</div>
					<div class="space-y-1.5">
						<span class="text-[11px] font-medium text-muted-foreground">Color</span>
						<div class="flex flex-wrap gap-1.5">
							{#each HEAT_COLORS as c (c.key)}
								<button
									type="button"
									class={cn(
										'size-7 rounded-full border-2 transition-transform hover:scale-110',
										$formData.color === c.key ? 'border-foreground' : 'border-transparent'
									)}
									style="background: {baseColor(c.key)}"
									aria-label={c.label}
									onclick={() => ($formData.color = c.key)}
								></button>
							{/each}
						</div>
					</div>
				</div>

				<div class="space-y-1.5">
					<span class="text-[11px] font-medium text-muted-foreground">What kind of things</span>
					<div class="flex flex-wrap gap-1">
						{#each TrackerRefKind.options as kind (kind)}
							{#if REFKIND_SYSTEM[kind]}
								<button
									type="button"
									class={cn(
										'rounded-full border px-2.5 py-1 text-xs transition-colors',
										$formData.refKind === kind
											? 'border-primary bg-primary/10 text-primary'
											: 'text-muted-foreground hover:bg-muted/60'
									)}
									onclick={() => ($formData.refKind = kind)}>{REFKIND_LABEL[kind] ?? kind}</button
								>
							{/if}
						{/each}
					</div>
				</div>

				<div class="space-y-1.5">
					<span class="text-[11px] font-medium text-muted-foreground">
						Members{members.length ? ` (${members.length})` : ''}
					</span>
					{#if loadingRefs}
						<p class="text-xs text-muted-foreground">Loading…</p>
					{:else if candidates.length === 0}
						<p class="text-xs text-muted-foreground">Nothing to add here yet.</p>
					{:else}
						<div class="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border p-1">
							{#each candidates as c (c.id)}
								{@const on = members.some((m) => m.ref === c.id)}
								<button
									type="button"
									class={cn(
										'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
										on ? 'bg-primary/10' : 'hover:bg-muted/60'
									)}
									onclick={() => toggleMember(c)}
								>
									<span
										class={cn(
											'flex size-4 shrink-0 items-center justify-center rounded border',
											on
												? 'border-primary bg-primary text-primary-foreground'
												: 'border-muted-foreground/40'
										)}
									>
										{#if on}<Check class="size-3" />{/if}
									</span>
									<span class="min-w-0 flex-1 truncate">{c.label}</span>
								</button>
							{/each}
						</div>
					{/if}
					{#if $errors.members?._errors?.length}
						<p class="text-xs text-destructive">{$errors.members._errors[0]}</p>
					{/if}
				</div>

				{#if saveError}<p class="text-sm text-destructive" role="alert">{saveError}</p>{/if}

				<div class="flex justify-end gap-2 pt-1">
					<Button variant="ghost" onclick={cancel}>Cancel</Button>
					<Form.Button disabled={$submitting}>
						{editing ? 'Save group' : 'Create group'}
					</Form.Button>
				</div>
			</form>
		{:else}
			<!-- List -->
			{#if groups === undefined}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{:else if groups.length === 0}
				<div class="flex flex-col items-center gap-2 py-6 text-center text-muted-foreground">
					<Users class="size-6" />
					<p class="text-sm">No groups yet. Make one to track a set of things together.</p>
				</div>
			{:else}
				<div class="flex flex-col gap-1.5">
					{#each groups as g (g.id)}
						<div class="flex items-center gap-2 rounded-lg border px-3 py-2">
							<span class="text-base">{g.emoji ?? '👪'}</span>
							<button type="button" class="min-w-0 flex-1 text-left" onclick={() => startEdit(g)}>
								<span class="block truncate text-sm font-medium">{g.name}</span>
								<span class="block truncate text-[11px] text-muted-foreground">
									{REFKIND_LABEL[g.refKind] ?? g.refKind} · {g.members.length} member{g.members
										.length === 1
										? ''
										: 's'}
								</span>
							</button>
							<button
								type="button"
								class="rounded-md p-1 text-muted-foreground transition-colors hover:text-destructive"
								aria-label="Delete group"
								onclick={() => remove(g)}
							>
								<Trash2 class="size-3.5" />
							</button>
						</div>
					{/each}
				</div>
			{/if}
			{#if saveError}<p class="text-sm text-destructive" role="alert">{saveError}</p>{/if}
			<Button variant="outline" class="w-full" onclick={startCreate}>
				<Plus class="size-4" /> New group
			</Button>
		{/if}
	</div>
</ResponsiveModal>
