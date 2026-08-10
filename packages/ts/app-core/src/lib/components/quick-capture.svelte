<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Tabs from '@pendi/ui/tabs';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { todosData } from '$lib/todos-data.svelte.js';
	import { withSearch } from '$lib/resolve.js';
	import { destinationOf, isPast, QuickCaptureForm } from './quick-capture-form.js';

	// Quick capture — the ambient "+" on the nav pill. One line in, one tap out:
	// a to-do or a reminder saves through the same api the plate uses
	// (a reminder IS a to-do with a remind time, mirroring plate-section), and an
	// event hands off to the Today page's existing ?plan= add flow instead of
	// duplicating the event editor. Manual-first: no AI anywhere in this path.
	//
	// The fields and their one conversion live in `quick-capture-form.ts`, where
	// they can be tested — including the reminder time, whose unreadable case
	// used to `return` with the modal still open and nothing said.
	let { open = $bindable(false) }: { open?: boolean } = $props();

	// A friendly default for the reminder time: the next full hour, in the local
	// datetime-local shape (same conversion the plate applies on save).
	function nextHourLocal(): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const d = new Date(Date.now() + 60 * 60 * 1000);
		d.setMinutes(0, 0, 0);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}

	const form = superForm(
		defaults({ kind: 'todo', title: '', remindAt: '' }, zod4(QuickCaptureForm)),
		{
			SPA: true,
			resetForm: false,
			validators: zod4Client(QuickCaptureForm),
			async onUpdate({ form: f }) {
				if (!f.valid) return;
				const to = destinationOf(f.data);
				if (to.kind === 'refused') {
					// The validators refused every reachable one of these already, so
					// reaching here is a bug — and a bug that says nothing is the one this
					// whole file is fixing.
					toast.error(to.reason);
					return;
				}
				if (to.kind === 'today') {
					// Same param shape the rhythm "Plan it today" deep link uses; Today
					// opens its Add-Event editor prefilled and strips the param after.
					open = false;
					$formData.title = '';
					void goto(withSearch(resolve('/'), `?plan=${encodeURIComponent(to.title)}`));
					return;
				}
				try {
					await api.createTodo(to.request);
					// Keep any mounted to-dos widget / plate in step with the new item.
					void todosData.load();
					const wasReminder = f.data.kind === 'reminder';
					$formData.title = '';
					$formData.remindAt = '';
					open = false;
					toast.success(wasReminder ? 'Pendi will nudge you.' : 'On your plate.');
				} catch (e) {
					toast.error(errorMessage(e, "Couldn't save that."));
				}
			}
		}
	);
	const { form: formData, enhance, submitting } = form;

	$effect(() => {
		if (open && $formData.kind === 'reminder' && !$formData.remindAt) {
			$formData.remindAt = nextHourLocal();
		}
	});

	const placeholder = $derived(
		$formData.kind === 'todo'
			? 'Call mom, water the plants, return the parcel…'
			: $formData.kind === 'reminder'
				? 'What should Pendi remind you about?'
				: 'What are you planning?'
	);
	const submitLabel = $derived(
		$formData.kind === 'todo'
			? 'Add it'
			: $formData.kind === 'reminder'
				? 'Set the reminder'
				: 'Plan it today'
	);

	/** A reminder set for a time already gone by is allowed — the server's sweep
	 *  delivers anything due at or before now — so this says what will happen
	 *  rather than moving the time or blocking the save.
	 *
	 *  It re-reads the clock whenever the field changes, which is exactly when
	 *  the answer can change for the person: it is a note about what they just
	 *  typed, not a countdown. */
	const remindingInThePast = $derived(
		$formData.kind === 'reminder' && isPast($formData.remindAt, new Date())
	);
</script>

<ResponsiveModal bind:open title="Quick add" description="Catch it now, place it later.">
	<form method="POST" use:enhance class="space-y-3 px-2 pt-2">
		<Tabs.Root
			value={$formData.kind}
			onValueChange={(v) => ($formData.kind = v as typeof $formData.kind)}
		>
			<!-- min-h (not h): the list base pins h-8 behind a group modifier that
			     tailwind-merge can't override, and min-height wins over it. 44px floor. -->
			<Tabs.List class="grid min-h-11 w-full grid-cols-3">
				<Tabs.Trigger value="todo">To-do</Tabs.Trigger>
				<Tabs.Trigger value="reminder">Reminder</Tabs.Trigger>
				<Tabs.Trigger value="event">Event</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>

		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="sr-only">What to capture</Form.Label>
					<Input {...props} bind:value={$formData.title} {placeholder} />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		{#if $formData.kind === 'reminder'}
			<Form.Field {form} name="remindAt">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Remind me at</Form.Label>
						<Input {...props} type="datetime-local" bind:value={$formData.remindAt} />
					{/snippet}
				</Form.Control>
				{#if remindingInThePast}
					<Form.Description
						>That time has gone by, so Pendi will nudge you shortly.</Form.Description
					>
				{/if}
				<Form.FieldErrors />
			</Form.Field>
		{:else if $formData.kind === 'event'}
			<p class="text-xs text-muted-foreground">Opens today's plan with this ready to place.</p>
		{/if}

		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Form.Button disabled={$submitting}>{$submitting ? 'Saving…' : submitLabel}</Form.Button>
		</div>
	</form>
</ResponsiveModal>
