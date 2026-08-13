<script lang="ts">
	// Shared "Report" dialog for messages, users, and circles. Submits to the
	// moderation API, where reports queue for staff review in the admin console.
	import { toast } from 'svelte-sonner';
	import { REPORT_REASON_LABELS, ReportReason, type ReportTargetKind } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Textarea } from '@pendi/ui/textarea';
	import { api } from '$lib/api.js';
	import { reportNoteError } from '$lib/report-form.js';

	let {
		open = $bindable(false),
		kind,
		targetId,
		conversation,
		title = 'Report'
	}: {
		open?: boolean;
		kind: ReportTargetKind;
		targetId: string;
		conversation?: string;
		title?: string;
	} = $props();

	const REASONS = ReportReason.options.map((value) => ({
		value,
		label: REPORT_REASON_LABELS[value]
	}));

	let reason = $state<ReportReason | ''>('');
	let note = $state('');
	let submitting = $state(false);

	/** Said the moment the note runs long — so a paste that overshoots is
	 *  answered here, not by a 400 the toast can only call "please try again". */
	const noteError = $derived(reportNoteError(note));

	async function submit() {
		if (!reason || noteError) return;
		submitting = true;
		try {
			await api.reportContent({
				kind,
				targetId,
				...(conversation ? { conversation } : {}),
				reason,
				...(note.trim() ? { note: note.trim() } : {})
			});
			toast.success('Thanks — our team will review this.');
			open = false;
			reason = '';
			note = '';
		} catch {
			toast.error("Couldn't send the report. Please try again.");
		} finally {
			submitting = false;
		}
	}
</script>

<!-- An input surface — a reason and free-text details — so it gets the
     platform-aware shell (bottom sheet on a phone, centered dialog on a
     desktop) rather than a bare Dialog, per AI.md. -->
<ResponsiveModal
	bind:open
	{title}
	description="Tell us what's wrong. Reports are reviewed by our team and kept confidential."
	class="sm:max-w-md"
>
	<div class="space-y-4">
		<div class="space-y-1.5">
			<Label>Reason</Label>
			<Select.Root type="single" bind:value={reason}>
				<Select.Trigger>{reason ? REPORT_REASON_LABELS[reason] : 'Choose a reason'}</Select.Trigger>
				<Select.Content>
					{#each REASONS as r (r.value)}
						<Select.Item value={r.value} label={r.label} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
		<div class="space-y-1.5">
			<Label for="report-note">Details (optional)</Label>
			<!-- No `maxlength`: a hard stop is invisible while typing and on a paste
			     it is silent truncation — and a report is the last place to quietly
			     drop the end of what someone wrote. `reportNoteError` keeps the
			     schema's ceiling instead, and says so while the words are still
			     editable. -->
			<Textarea
				id="report-note"
				bind:value={note}
				aria-invalid={noteError ? 'true' : undefined}
				aria-describedby={noteError ? 'report-note-error' : undefined}
				placeholder="Anything that helps us understand the problem…"
			/>
			{#if noteError}
				<p id="report-note-error" class="text-sm font-medium text-destructive">{noteError}</p>
			{/if}
		</div>
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<!-- Disabled only with the reason for it on screen directly above — the
			     ceiling is a fact the person can act on, never a dead control. -->
			<Button type="button" disabled={!reason || submitting || !!noteError} onclick={submit}>
				{submitting ? 'Sending…' : 'Submit report'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
