<script lang="ts">
	import { onMount } from 'svelte';
	import type { Circle } from '@pendi/types';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { ChevronLeft, Users, UserPlus } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import MemberPicker from './member-picker.svelte';
	import HangoutForm from './hangout-form.svelte';

	// Standalone "Plan a hangout" entry point (the chat compose menu) — the same
	// flow the circle detail offers, but launched without a circle in hand. A
	// hangout always lives in a circle, so step one resolves WHICH circle: pick an
	// existing one, or pick people and either drop it into an existing circle or
	// spin up a brand-new one. Step two is the shared HangoutForm, unchanged.
	let { onPlanned }: { onPlanned: (circleId: string) => void } = $props();

	let phase = $state<'who' | 'details'>('who');
	// Who's this with: a whole circle, or a hand-picked set of people.
	let mode = $state<'circle' | 'people'>('circle');
	// People path: drop the hangout into an existing circle or make a new one.
	let placement = $state<'existing' | 'new'>('new');

	let circles = $state<Circle[]>([]);
	let circleModeId = $state(''); // selected circle in "A circle" mode
	let existingCircleId = $state(''); // selected circle in people → existing
	let emails = $state<string[]>([]); // picked people (emails) in people mode
	let newCircleName = $state('');

	let resolving = $state(false);
	let error = $state('');
	// The circle the hangout will live in, resolved at the end of step one.
	let target = $state<Circle | null>(null);

	onMount(async () => {
		try {
			circles = await api.getCircles();
		} catch {
			// No server / no circles — the people → new-circle path still works.
		}
		if (circles.length) {
			circleModeId = circles[0].id;
			existingCircleId = circles[0].id;
		} else {
			// Nothing to pick from yet — start on the people path, new circle.
			mode = 'people';
			placement = 'new';
		}
	});

	const circleLabel = (id: string) => {
		const c = circles.find((x) => x.id === id);
		return c ? `${c.emoji ? `${c.emoji} ` : ''}${c.name}` : 'Choose a circle…';
	};

	// Resolve the target circle from step one, creating/inviting as needed, then
	// advance to the hangout details form.
	async function resolveAndContinue() {
		error = '';
		if (mode === 'circle') {
			const c = circles.find((x) => x.id === circleModeId);
			if (!c) {
				error = 'Pick a circle.';
				return;
			}
			target = c;
			phase = 'details';
			return;
		}

		// people mode
		if (!emails.length) {
			error = 'Add at least one person.';
			return;
		}
		resolving = true;
		try {
			if (placement === 'new') {
				const name = newCircleName.trim();
				if (!name) {
					error = 'Give the new circle a name.';
					return;
				}
				target = await api.createCircle({ name, inviteEmails: emails });
			} else {
				const c = circles.find((x) => x.id === existingCircleId);
				if (!c) {
					error = 'Pick a circle to plan in.';
					return;
				}
				// Pull the picked people into that circle — best-effort, since some
				// (or all) may already be members; either way the hangout reaches them.
				try {
					await api.inviteToCircle(c.id, emails);
				} catch {
					/* already members / non-critical — proceed to planning */
				}
				target = c;
			}
			phase = 'details';
		} catch (e) {
			error = errorMessage(e, SOCIAL_FALLBACK.hangoutCircle);
		} finally {
			resolving = false;
		}
	}

	function onHangoutCreated() {
		if (target) onPlanned(target.id);
	}
</script>

{#if phase === 'who'}
	<div class="space-y-4">
		<!-- Who's this with? -->
		<div class="grid grid-cols-2 gap-2">
			<Button
				type="button"
				variant={mode === 'circle' ? 'default' : 'outline'}
				class="gap-1.5"
				onclick={() => (mode = 'circle')}
			>
				<Users class="size-4" /> A circle
			</Button>
			<Button
				type="button"
				variant={mode === 'people' ? 'default' : 'outline'}
				class="gap-1.5"
				onclick={() => (mode = 'people')}
			>
				<UserPlus class="size-4" /> Some people
			</Button>
		</div>

		{#if mode === 'circle'}
			{#if circles.length}
				<div class="space-y-1.5">
					<Label>Circle</Label>
					<Select.Root type="single" bind:value={circleModeId}>
						<Select.Trigger class="w-full min-w-0">
							<span class="truncate">{circleLabel(circleModeId)}</span>
						</Select.Trigger>
						<Select.Content>
							{#each circles as c (c.id)}
								<Select.Item value={c.id} label={`${c.emoji ? `${c.emoji} ` : ''}${c.name}`} />
							{/each}
						</Select.Content>
					</Select.Root>
					<p class="text-xs text-muted-foreground">Everyone in the circle is invited.</p>
				</div>
			{:else}
				<p class="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
					You're not in any circles yet — pick some people instead.
				</p>
			{/if}
		{:else}
			<div class="space-y-1.5">
				<Label>People</Label>
				<MemberPicker bind:value={emails} />
			</div>

			<div class="space-y-2">
				<span class="text-sm font-medium">Plan it in</span>
				{#if circles.length}
					<div class="grid grid-cols-2 gap-2">
						<Button
							type="button"
							size="sm"
							variant={placement === 'new' ? 'default' : 'outline'}
							onclick={() => (placement = 'new')}
						>
							A new circle
						</Button>
						<Button
							type="button"
							size="sm"
							variant={placement === 'existing' ? 'default' : 'outline'}
							onclick={() => (placement = 'existing')}
						>
							An existing circle
						</Button>
					</div>
				{/if}

				{#if placement === 'new' || !circles.length}
					<Input bind:value={newCircleName} placeholder="Name the circle — e.g. Climbing crew" />
					<p class="text-xs text-muted-foreground">
						We'll create the circle and invite everyone you picked.
					</p>
				{:else}
					<Select.Root type="single" bind:value={existingCircleId}>
						<Select.Trigger class="w-full min-w-0">
							<span class="truncate">{circleLabel(existingCircleId)}</span>
						</Select.Trigger>
						<Select.Content>
							{#each circles as c (c.id)}
								<Select.Item value={c.id} label={`${c.emoji ? `${c.emoji} ` : ''}${c.name}`} />
							{/each}
						</Select.Content>
					</Select.Root>
					<p class="text-xs text-muted-foreground">
						The people you picked are added to this circle.
					</p>
				{/if}
			</div>
		{/if}

		{#if error}<p class="text-sm text-destructive">{error}</p>{/if}

		<Button class="w-full" disabled={resolving} onclick={resolveAndContinue}>
			{resolving ? 'Setting up…' : 'Continue'}
		</Button>
	</div>
{:else if target}
	<div class="space-y-4">
		<button
			type="button"
			class="flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
			onclick={() => (phase = 'who')}
		>
			<ChevronLeft class="size-4" />
			Planning for {target.emoji ? `${target.emoji} ` : ''}{target.name}
		</button>
		<HangoutForm circleId={target.id} onCreated={onHangoutCreated} />
	</div>
{/if}
