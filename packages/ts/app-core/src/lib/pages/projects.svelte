<script lang="ts">
	/**
	 * Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md).
	 * A calm vertical list; the selected project expands in place with its
	 * steps, the computed schedule (projected finish, honest range, buffer),
	 * and one-tap effort logging. Everything here is the deterministic floor:
	 * it works identically hosted, self-hosted, BYOK, and on-device with zero
	 * AI keys.
	 */
	import type { Project, ProjectDetail, ProjectStep, ProjectStepPlan } from '@pendi/types';
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { getLocalTimeZone, parseDate, DateFormatter } from '@internationalized/date';
	import { FolderKanban, Pencil, Plus, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Input } from '@pendi/ui/input';
	import { Progress } from '@pendi/ui/progress';
	import * as Popover from '@pendi/ui/popover';
	import * as Dialog from '@pendi/ui/dialog';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { onLive } from '$lib/live.js';
	import { isLoggedInOrLocal, auth } from '$lib/auth.svelte.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import ProjectEditor from '$lib/components/projects/project-editor.svelte';
	import StepEditor from '$lib/components/projects/step-editor.svelte';
	import HealthChip from '$lib/components/projects/health-chip.svelte';
	import MembersSection from '$lib/components/projects/members-section.svelte';

	// Collaboration is a connected-mode feature (docs/ARCHITECTURE.md): the
	// members surface and live refresh exist only against a server.
	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	let ready = $state(false);
	let selected = $state<string | null>(null);
	let detail = $state<ProjectDetail | null>(null);
	let detailLoading = $state(false);

	let editorOpen = $state(false);
	let editorProject = $state<Project | null>(null);
	let stepEditorOpen = $state(false);
	let editorStep = $state<ProjectStep | null>(null);
	let confirmDelete = $state<Project | null>(null);

	onMount(() => {
		void (async () => {
			await auth.restore().catch(() => undefined);
			await projectsData.load();
			ready = true;
		})();
		if (!serverBacked()) return;
		// Coarse live refresh: a co-member's change refetches the slice.
		const reload = (projectId: string) => {
			void projectsData.load();
			if (selected === projectId)
				void api
					.getProject(projectId)
					.then((d) => (detail = d))
					.catch(() => undefined);
		};
		const offA = onLive('project.changed', (ev) => reload(ev.projectId));
		const offB = onLive('project.step.changed', (ev) => reload(ev.projectId));
		return () => {
			offA();
			offB();
		};
	});

	async function select(id: string) {
		if (selected === id) {
			selected = null;
			detail = null;
			return;
		}
		selected = id;
		detailLoading = true;
		try {
			detail = await api.getProject(id);
		} catch {
			toast.error("Couldn't load that project.");
			selected = null;
		} finally {
			detailLoading = false;
		}
	}

	async function refresh(keepDetail = true) {
		await projectsData.load();
		if (keepDetail && selected) {
			try {
				detail = await api.getProject(selected);
			} catch {
				/* list stays */
			}
		}
	}

	function openCreate() {
		editorProject = null;
		editorOpen = true;
	}
	function openEdit(p: Project) {
		editorProject = p;
		editorOpen = true;
	}
	async function onProjectSaved(created: ProjectDetail | null) {
		await projectsData.load();
		if (created) {
			selected = created.project.id;
			detail = created;
		} else if (selected) {
			detail = await api.getProject(selected).catch(() => detail);
		}
	}

	function openAddStep() {
		editorStep = null;
		stepEditorOpen = true;
	}
	function openEditStep(s: ProjectStep) {
		editorStep = s;
		stepEditorOpen = true;
	}
	async function removeStep(s: ProjectStep) {
		if (!detail) return;
		try {
			await api.deleteProjectStep(detail.project.id, s.id);
			await refresh();
		} catch {
			toast.error("Couldn't remove that step.");
		}
	}

	// One-tap reality: log minutes and/or flip done; the server returns the
	// recomputed detail so health and the forecast stay honest.
	let logNote = $state('');
	let logCustom = $state('');
	let logOpenFor = $state<string | null>(null);
	async function logStep(
		s: ProjectStep,
		req: { deltaMin?: number; note?: string; done?: boolean }
	) {
		if (!detail) return;
		try {
			detail = await api.logProjectStep(detail.project.id, s.id, req);
			logOpenFor = null;
			logNote = '';
			logCustom = '';
			void projectsData.load();
		} catch {
			toast.error("Couldn't log that.");
		}
	}

	async function setStatus(p: Project, status: 'active' | 'shelved') {
		try {
			await api.updateProject(p.id, { status });
			await refresh();
		} catch {
			toast.error("Couldn't update the project.");
		}
	}
	async function removeProject() {
		const p = confirmDelete;
		if (!p) return;
		confirmDelete = null;
		try {
			await api.deleteProject(p.id);
			if (selected === p.id) {
				selected = null;
				detail = null;
			}
			await projectsData.load();
		} catch {
			toast.error("Couldn't delete the project.");
		}
	}

	// ── formatting ─────────────────────────────────────────────────────────
	const tz = getLocalTimeZone();
	const dfmt = new DateFormatter('en', { month: 'short', day: 'numeric' });
	const fmtDate = (iso?: string) => (iso ? dfmt.format(parseDate(iso).toDate(tz)) : null);
	const fmtMin = (min: number) => {
		const h = Math.floor(min / 60);
		const m = Math.round(min % 60);
		return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
	};

	const planFor = $derived.by(() => {
		const map = new SvelteMap<string, ProjectStepPlan>();
		for (const p of detail?.schedule.steps ?? []) map.set(p.stepId, p);
		return map;
	});
	// The first unblocked, not-done step — "up next".
	const nextStepId = $derived(
		detail?.steps.find((s) => s.status !== 'done' && !planFor.get(s.id)?.blocked)?.id ?? null
	);
	const donePct = $derived.by(() => {
		if (!detail) return 0;
		const total = detail.steps.length || 1;
		return Math.round((detail.steps.filter((s) => s.status === 'done').length / total) * 100);
	});

	const active = $derived(projectsData.items.filter((li) => li.project.status === 'active'));
	const resting = $derived(projectsData.items.filter((li) => li.project.status !== 'active'));
</script>

<div class="mx-auto w-full max-w-2xl px-4 pt-6 pb-28 sm:px-6">
	{#if !ready}
		<div class="space-y-3" aria-hidden="true">
			<div class="h-8 w-40 animate-pulse rounded-lg bg-muted"></div>
			{#each [0, 1, 2] as i (i)}
				<div class="h-16 animate-pulse rounded-xl bg-muted"></div>
			{/each}
		</div>
	{:else if !isLoggedInOrLocal()}
		<div class="mx-auto max-w-sm pt-16 text-center">
			<h1 class="font-display text-2xl font-semibold tracking-tight">Projects</h1>
			<p class="mt-2 text-sm text-muted-foreground">Log in to plan the big things in steps.</p>
			<Button href={resolve('/login')} class="mt-4">Log in</Button>
		</div>
	{:else}
		<header class="mb-6 flex items-start justify-between gap-3">
			<div class="space-y-1">
				<h1 class="font-display text-3xl font-semibold tracking-tight">Projects</h1>
				<p class="text-sm text-muted-foreground">
					Big things, broken into steps Pendi can find time for.
				</p>
			</div>
			<Button size="sm" onclick={openCreate} aria-label="New project">
				<Plus class="size-4" /> New project
			</Button>
		</header>

		{#if !projectsData.items.length}
			<div class="rounded-xl border border-dashed p-8 text-center">
				<FolderKanban class="mx-auto size-8 text-muted-foreground" />
				<p class="mt-3 font-medium">Something you're building, studying for, or making?</p>
				<p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
					Break it into steps with rough sizes and Pendi schedules the work, keeps an honest finish
					date, and tells you early when a deadline needs more room.
				</p>
				<Button class="mt-4" onclick={openCreate}>Start a project</Button>
			</div>
		{:else}
			<div class="space-y-3">
				{#each [...active, ...resting] as li (li.project.id)}
					{@const p = li.project}
					{@const isOpen = selected === p.id}
					<section class="rounded-xl border transition-colors {isOpen ? '' : 'hover:bg-muted/40'}">
						<button
							type="button"
							class="flex w-full items-center gap-3 p-4 text-left"
							aria-expanded={isOpen}
							onclick={() => select(p.id)}
						>
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<span
										class="truncate font-medium {p.status !== 'active'
											? 'text-muted-foreground'
											: ''}"
									>
										{p.title}
									</span>
									<HealthChip health={li.health} />
									{#if p.status === 'shelved'}
										<span
											class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
										>
											resting
										</span>
									{/if}
								</div>
								<p class="mt-0.5 text-xs text-muted-foreground">
									{li.stepsDone} of {li.stepsTotal} steps
									{#if li.remainingMin > 0}&nbsp;· about {fmtMin(li.remainingMin)} left{/if}
									{#if p.targetDate}&nbsp;· due {fmtDate(p.targetDate)}{/if}
									{#if li.projectedFinish && p.status === 'active'}
										&nbsp;· lands ≈ {fmtDate(li.projectedFinish)}
									{/if}
								</p>
							</div>
						</button>

						{#if isOpen}
							<div class="border-t px-4 pt-3 pb-4">
								{#if detailLoading}
									<div class="h-24 animate-pulse rounded-lg bg-muted" aria-hidden="true"></div>
								{:else if detail}
									<!-- The schedule, honestly: finish, range, buffer. -->
									<div class="space-y-2">
										<div class="flex items-center gap-3">
											<Progress value={donePct} class="h-1.5 flex-1" />
											<span class="text-xs tabular-nums text-muted-foreground">{donePct}%</span>
										</div>
										<p class="text-xs text-muted-foreground">
											{#if detail.schedule.projectedFinish}
												Finishes ≈ <span class="font-medium text-foreground"
													>{fmtDate(detail.schedule.projectedFinish)}</span
												>
												{#if detail.schedule.finishP50 && detail.schedule.finishP85}
													&nbsp;· likely by {fmtDate(detail.schedule.finishP50)}, safely by {fmtDate(
														detail.schedule.finishP85
													)}
												{/if}
												{#if detail.project.targetDate && detail.schedule.bufferDays > 0}
													&nbsp;· buffer {Math.max(
														0,
														Math.round(100 - detail.schedule.bufferConsumedPct * 100)
													)}% intact
												{/if}
											{:else if detail.steps.every((s) => s.status === 'done') && detail.steps.length}
												All steps done. Lovely.
											{:else}
												Add a step or two and the schedule appears.
											{/if}
										</p>
										{#each detail.schedule.notes as note (note)}
											<p class="text-xs text-muted-foreground italic">{note}</p>
										{/each}
									</div>

									<!-- Steps, in working order. -->
									<ul class="mt-4 space-y-1.5">
										{#each detail.steps as s (s.id)}
											{@const plan = planFor.get(s.id)}
											{@const done = s.status === 'done'}
											<li
												class="group flex min-h-9 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40"
											>
												<Checkbox
													checked={done}
													onCheckedChange={(v) => logStep(s, { done: v === true })}
													aria-label="Mark {s.title} {done ? 'open' : 'done'}"
												/>
												<span class="min-w-0 flex-1">
													<span
														class="block truncate text-sm {done
															? 'text-muted-foreground line-through'
															: ''}"
													>
														{s.title}
													</span>
													{#if !done && plan?.blocked}
														<span class="block text-[11px] text-muted-foreground">
															waits on {detail.steps
																.filter((x) => s.dependsOn.includes(x.id) && x.status !== 'done')
																.map((x) => x.title)
																.join(', ')}
														</span>
													{/if}
												</span>
												{#if s.id === nextStepId}
													<span
														class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
													>
														up next
													</span>
												{/if}
												{#if !done && plan}
													<span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
														{fmtMin(Math.max(0, plan.effortMin - s.loggedMin))}
													</span>
												{/if}
												{#if !done}
													<Popover.Root
														open={logOpenFor === s.id}
														onOpenChange={(v) => (logOpenFor = v ? s.id : null)}
													>
														<Popover.Trigger
															class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-primary focus-visible:opacity-100"
															aria-label="Log time on {s.title}"
															title="Log time"
														>
															<Plus class="size-3.5" />
														</Popover.Trigger>
														<Popover.Content align="end" class="w-60 space-y-2 p-3">
															<p class="text-xs font-medium">Log time on it</p>
															<div class="flex gap-1.5">
																{#each [15, 30, 60] as m (m)}
																	<Button
																		variant="outline"
																		size="sm"
																		class="h-7 flex-1 text-xs"
																		onclick={() =>
																			logStep(s, {
																				deltaMin: m,
																				note: logNote.trim() || undefined
																			})}
																	>
																		+{fmtMin(m)}
																	</Button>
																{/each}
															</div>
															<div class="flex gap-1.5">
																<Input
																	bind:value={logCustom}
																	type="number"
																	min="1"
																	placeholder="minutes"
																	class="h-7 flex-1 text-xs"
																	aria-label="Custom minutes"
																/>
																<Button
																	variant="outline"
																	size="sm"
																	class="h-7 text-xs"
																	disabled={!Number(logCustom)}
																	onclick={() =>
																		logStep(s, {
																			deltaMin: Number(logCustom),
																			note: logNote.trim() || undefined
																		})}
																>
																	Log
																</Button>
															</div>
															<Input
																bind:value={logNote}
																placeholder="note (optional)"
																class="h-7 text-xs"
																aria-label="Log note"
															/>
														</Popover.Content>
													</Popover.Root>
												{/if}
												<button
													type="button"
													class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
													aria-label="Edit {s.title}"
													title="Edit step"
													onclick={() => openEditStep(s)}
												>
													<Pencil class="size-3.5" />
												</button>
												<button
													type="button"
													class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100"
													aria-label="Remove {s.title}"
													title="Remove step"
													onclick={() => removeStep(s)}
												>
													<X class="size-3.5" />
												</button>
											</li>
										{/each}
									</ul>

									<div class="mt-3 flex flex-wrap items-center gap-2">
										<Button variant="outline" size="sm" onclick={openAddStep} aria-label="Add step">
											<Plus class="size-3.5" /> Add step
										</Button>
										<span class="flex-1"></span>
										<Button
											variant="ghost"
											size="sm"
											class="text-muted-foreground"
											onclick={() => openEdit(detail!.project)}
										>
											Edit
										</Button>
										{#if detail.project.status === 'active'}
											<Button
												variant="ghost"
												size="sm"
												class="text-muted-foreground"
												onclick={() => setStatus(detail!.project, 'shelved')}
											>
												Let it rest
											</Button>
										{:else}
											<Button
												variant="ghost"
												size="sm"
												class="text-muted-foreground"
												onclick={() => setStatus(detail!.project, 'active')}
											>
												Pick it back up
											</Button>
										{/if}
										<Button
											variant="ghost"
											size="sm"
											class="text-muted-foreground hover:text-destructive"
											onclick={() => (confirmDelete = detail!.project)}
										>
											Delete
										</Button>
									</div>

									{#if serverBacked()}
										<MembersSection
											projectId={detail.project.id}
											steps={detail.steps}
											onChanged={() => refresh()}
										/>
									{/if}
								{/if}
							</div>
						{/if}
					</section>
				{/each}
			</div>
		{/if}
	{/if}
</div>

<ProjectEditor bind:open={editorOpen} project={editorProject} onSaved={onProjectSaved} />
{#if detail}
	<StepEditor
		bind:open={stepEditorOpen}
		projectId={detail.project.id}
		step={editorStep}
		siblings={detail.steps}
		onSaved={() => refresh()}
	/>
{/if}

<!-- Destructive confirm: a Dialog, never browser confirm(). -->
<Dialog.Root open={confirmDelete !== null} onOpenChange={(v) => !v && (confirmDelete = null)}>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Delete "{confirmDelete?.title}"?</Dialog.Title>
			<Dialog.Description>
				The project, its steps, and its log go with it. This can't be undone.
			</Dialog.Description>
		</Dialog.Header>
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (confirmDelete = null)}>Keep it</Button>
			<Button variant="destructive" onclick={removeProject}>Delete</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
