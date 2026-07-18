<script lang="ts">
	// Manage reusable tracker GROUPS ("Family" = people, "Anime" = shows). A group
	// is the WHO/WHAT (a named set of member refs of one refKind); trackers fold
	// over it with their own metric. Define once, reuse everywhere — editing the
	// group updates every tracker that references it. All I/O via app-injected ctx
	// ports; with no host support it degrades to a teach note.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import { cn } from '@pendi/ui/utils';
	import { Plus, Trash2, Users, Check } from '@lucide/svelte';
	import { TrackerRefKind, type TrackerGroup, type TrackerRefKind as RefKind } from '@pendi/types';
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

	const groups = $derived(ctx.listTrackerGroups?.() ?? undefined);

	// ── editor state (create OR edit one group) ──
	let editing = $state<TrackerGroup | null>(null);
	let creating = $state(false);
	let gName = $state('');
	let gEmoji = $state('👪');
	let gColor = $state('connection');
	let gRefKind = $state<RefKind>('conversation');
	let gMembers = $state<Array<{ ref?: string; label?: string }>>([]);
	let busy = $state(false);

	// Candidate refs for the chosen refKind (loaded from the host).
	let candidates = $state<Array<{ id: string; label: string }>>([]);
	let loadingRefs = $state(false);
	let refsForKind = $state<string | null>(null);

	$effect(() => {
		const kind = gRefKind;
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
		gName = '';
		gEmoji = '👪';
		gColor = 'connection';
		gRefKind = 'conversation';
		gMembers = [];
		refsForKind = null;
		candidates = [];
	}
	function startEdit(g: TrackerGroup) {
		creating = false;
		editing = g;
		gName = g.name;
		gEmoji = g.emoji ?? '👪';
		gColor = g.color ?? 'connection';
		gRefKind = g.refKind;
		gMembers = g.members.map((m) => ({ ref: m.ref, label: m.label }));
		refsForKind = null;
		candidates = [];
	}
	function cancel() {
		creating = false;
		editing = null;
	}

	function toggleMember(c: { id: string; label: string }) {
		const has = gMembers.some((m) => m.ref === c.id);
		gMembers = has
			? gMembers.filter((m) => m.ref !== c.id)
			: [...gMembers, { ref: c.id, label: c.label }];
	}

	async function save() {
		const name = gName.trim();
		if (!name || busy) return;
		busy = true;
		try {
			const payload = {
				name,
				emoji: gEmoji || undefined,
				color: gColor,
				refKind: gRefKind,
				members: gMembers.filter((m) => m.ref)
			};
			if (editing) await ctx.updateTrackerGroup?.(editing.id, payload);
			else await ctx.createTrackerGroup?.(payload);
			cancel();
		} finally {
			busy = false;
		}
	}

	async function remove(g: TrackerGroup) {
		if (typeof window !== 'undefined' && !window.confirm(`Delete the "${g.name}" group?`)) return;
		await ctx.deleteTrackerGroup?.(g.id);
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
			<div class="space-y-3">
				<div class="flex items-center gap-2">
					<Input bind:value={gName} placeholder="Name (e.g. &quot;Family&quot;)" class="flex-1" />
				</div>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="space-y-1.5">
						<span class="text-[11px] font-medium text-muted-foreground">Icon</span>
						<EmojiPicker value={gEmoji} onSelect={(e) => (gEmoji = e)} placeholder="👪" />
					</div>
					<div class="space-y-1.5">
						<span class="text-[11px] font-medium text-muted-foreground">Color</span>
						<div class="flex flex-wrap gap-1.5">
							{#each HEAT_COLORS as c (c.key)}
								<button
									type="button"
									class={cn(
										'size-7 rounded-full border-2 transition-transform hover:scale-110',
										gColor === c.key ? 'border-foreground' : 'border-transparent'
									)}
									style="background: {baseColor(c.key)}"
									aria-label={c.label}
									onclick={() => (gColor = c.key)}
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
										gRefKind === kind
											? 'border-primary bg-primary/10 text-primary'
											: 'text-muted-foreground hover:bg-muted/60'
									)}
									onclick={() => (gRefKind = kind)}>{REFKIND_LABEL[kind] ?? kind}</button
								>
							{/if}
						{/each}
					</div>
				</div>

				<div class="space-y-1.5">
					<span class="text-[11px] font-medium text-muted-foreground">
						Members{gMembers.length ? ` (${gMembers.length})` : ''}
					</span>
					{#if loadingRefs}
						<p class="text-xs text-muted-foreground">Loading…</p>
					{:else if candidates.length === 0}
						<p class="text-xs text-muted-foreground">Nothing to add here yet.</p>
					{:else}
						<div class="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border p-1">
							{#each candidates as c (c.id)}
								{@const on = gMembers.some((m) => m.ref === c.id)}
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
				</div>

				<div class="flex justify-end gap-2 pt-1">
					<Button variant="ghost" onclick={cancel}>Cancel</Button>
					<Button onclick={save} disabled={!gName.trim() || busy}>
						{editing ? 'Save group' : 'Create group'}
					</Button>
				</div>
			</div>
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
			<Button variant="outline" class="w-full" onclick={startCreate}>
				<Plus class="size-4" /> New group
			</Button>
		{/if}
	</div>
</ResponsiveModal>
