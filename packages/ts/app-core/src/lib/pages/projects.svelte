<script lang="ts">
	/**
	 * Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md).
	 * A calm vertical list; the selected project expands in place with its
	 * steps, the computed schedule (projected finish, honest range, buffer),
	 * and one-tap effort logging. Everything here is the deterministic floor:
	 * it works identically hosted, self-hosted, BYOK, and on-device with zero
	 * AI keys.
	 */
	import {
		formatCalendarDate,
		formatDuration,
		precisionFor,
		type Project,
		type ProjectDetail,
		type ProjectStep,
		type ProjectStepPlan,
		type ProjectCadence,
		type ProjectMembersDetail,
		type ProjectInvite,
		type ProjectHandoff
	} from '@pendi/types';
	import { onMount, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { ResolvedPathname } from '$app/types';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { FolderKanban, Pencil, Plus, Repeat, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Input } from '@pendi/ui/input';
	import { Progress } from '@pendi/ui/progress';
	import * as Popover from '@pendi/ui/popover';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import DateField from '@pendi/ui/date-field';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import EmptyState from '@pendi/ui/empty-state';
	import ListRow from '@pendi/ui/list-row';
	import Notice from '@pendi/ui/notice';
	import SectionHeader from '@pendi/ui/section-header';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { STEP_ERROR } from './projects-copy.js';
	import { DAY_BUDGET_MINUTES, LOG_MINUTES, parseMinutes } from '$lib/minutes-input.js';
	import { runtime } from '$lib/runtime.js';
	import { onLive } from '$lib/live.js';
	import { isLoggedInOrLocal, auth } from '$lib/auth.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import { lifeSignal, signalTouches } from '$lib/life-signal.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import BackButton from '$lib/components/back-button.svelte';
	import ProjectEditor from '$lib/components/projects/project-editor.svelte';
	import StepEditor from '$lib/components/projects/step-editor.svelte';
	import HealthChip from '$lib/components/projects/health-chip.svelte';
	import MembersSection from '$lib/components/projects/members-section.svelte';
	import KanbanView from '$lib/components/projects/kanban-view.svelte';
	import ProjectTimeline from '$lib/components/projects/project-timeline.svelte';
	import CadenceEditor from '$lib/components/projects/cadence-editor.svelte';
	import { describeRecurrence } from '$lib/components/projects/cadence-copy.js';
	import * as Tabs from '@pendi/ui/tabs';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { ChevronDown } from '@lucide/svelte';
	import { effectiveShelf, projectUid } from '@pendi/engine';

	// Collaboration is a connected-mode feature (docs/ARCHITECTURE.md): the
	// members surface and live refresh exist only against a server.
	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	// Two number fields on this page take minutes by hand. `min`/`max`/`step` in
	// their markup steer the spinner and constrain nothing that is typed, so the
	// bounds are read from `minutes-input.ts` and the page REFUSES what falls
	// outside them — it used to clamp one and discard the other, both without a
	// word. The log field is SIGNED: see `LOG_MINUTES` for why.
	/** Both minute fields are `<Input type="number">`, which hands back a NUMBER
	 *  while it parses and `undefined` the moment the field is emptied — so
	 *  "is there anything in it" is not a comparison against `''`. */
	const filled = (v: string | number | undefined) => v != null && String(v).trim() !== '';

	let ready = $state(false);
	let selected = $state<string | null>(null);
	let detail = $state<ProjectDetail | null>(null);
	let membersDetail = $state<ProjectMembersDetail | null>(null);
	let detailLoading = $state(false);
	// The expanded card's view, and the page's top-level lens. BOTH ride the URL
	// (`?tab=` / `?shelf=`), so a reload, a deep link and browser back/forward all
	// land where the person was — the query params used to be read once on mount
	// and never written back.
	const viewTab = useSyncedTab(['steps', 'board', 'timeline'] as const, 'steps', 'tab');
	const listTab = useSyncedTab(['active', 'resting', 'invites'] as const, 'active', 'shelf');
	// Which step the timeline is descended INTO. `?s=` carries it, so a caller
	// that knows the step (the focal-project widget, a notification) lands on the
	// step's own days rather than on the whole run with the step to hunt for.
	let timelineStep = $state<string | null>(null);
	// Invites are the security boundary: nobody lands on a project roster
	// without saying yes here first (hosted only; on-device has no groups).
	let invites = $state<ProjectInvite[]>([]);
	let handoffs = $state<ProjectHandoff[]>([]);
	async function loadInvites() {
		if (!serverBacked()) return;
		invites = await api.getProjectInvites().catch(() => []);
		handoffs = await api.getProjectHandoffs().catch(() => []);
	}
	async function answerHandoff(h: ProjectHandoff, accept: boolean) {
		try {
			if (accept) await api.acceptProjectHandoff(h.projectId, h.stepId);
			else await api.declineProjectHandoff(h.projectId, h.stepId);
			handoffs = handoffs.filter((x) => !(x.projectId === h.projectId && x.stepId === h.stepId));
			await refresh();
		} catch {
			toast.error("Couldn't answer that.");
		}
	}
	async function answerInvite(inv: ProjectInvite, accept: boolean) {
		try {
			if (accept) await api.acceptProjectInvite(inv.projectId);
			else await api.declineProjectInvite(inv.projectId);
			invites = invites.filter((i) => i.projectId !== inv.projectId);
			if (accept) await projectsData.load();
		} catch {
			toast.error("Couldn't answer the invite.");
		}
	}
	let pastDueOpen = $state(false);
	// Resting and Invites only render when they hold something (no dead chrome);
	// answering the last invite bounces back to Active.
	const pendingCount = $derived(invites.length + handoffs.length);
	$effect(() => {
		if (listTab.value === 'invites' && !pendingCount) listTab.value = 'active';
		if (listTab.value === 'resting' && !resting.length) listTab.value = 'active';
	});

	let editorOpen = $state(false);
	let editorProject = $state<Project | null>(null);
	let stepEditorOpen = $state(false);
	let editorStep = $state<ProjectStep | null>(null);
	let confirmDelete = $state<Project | null>(null);
	let confirmDeleteOpen = $state(false);
	function askDelete(p: Project) {
		confirmDelete = p;
		confirmDeleteOpen = true;
	}

	// Labels for the commitment a project is paired to, so a card can read "part
	// of Work" without opening it. A pairing whose commitment is gone simply has
	// no label here, matching the engine's degrade-to-unpaired.
	let commitmentLabels = $state<Record<string, string>>({});

	onMount(() => {
		void (async () => {
			await auth.restore().catch(() => undefined);
			await projectsData.load();
			await loadInvites();
			const profile = await loadProfile().catch(() => null);
			commitmentLabels = Object.fromEntries(
				(profile?.commitments ?? []).map((c) => [c.id, c.label])
			);
			ready = true;
			// Deep link from a day's project block: ?p=<projectId>&tab=timeline
			// expands that project straight onto the requested view. `tab` is
			// already two-way through useSyncedTab; only `p` is read here.
			const p = page.url.searchParams.get('p');
			const step = page.url.searchParams.get('s');
			// Someone with only pending invites came for the invites — land there.
			if ((invites.length || handoffs.length) && !projectsData.items.length) {
				listTab.value = 'invites';
			}
			const target = p ? projectsData.items.find((li) => li.project.id === p) : undefined;
			if (target) {
				pastDueOpen = true; // in case it lives on the collapsed shelf
				// A resting/done project lives on the Resting tab — land there.
				if (['resting', 'done'].includes(effectiveShelf(target.project, todayISO))) {
					listTab.value = 'resting';
				}
				await select(target.project.id, step);
			} else if (p && invites.some((i) => i.projectId === p)) {
				// A deep link to a project the user was only INVITED to: the
				// invite strip is its one surface until they say yes.
				listTab.value = 'invites';
			}
		})();
		if (!serverBacked()) return;
		// Coarse live refresh: a co-member's change refetches the slice.
		const reload = (projectId: string) => {
			void projectsData.load();
			void loadInvites();
			if (selected === projectId) {
				void api
					.getProject(projectId)
					.then((d) => (detail = d))
					.catch(() => undefined);
				void api
					.getProjectMembers(projectId)
					.then((m) => (membersDetail = m))
					.catch(() => undefined);
			}
		};
		const offA = onLive('project.changed', (ev) => reload(ev.projectId));
		const offB = onLive('project.step.changed', (ev) => reload(ev.projectId));
		return () => {
			offA();
			offB();
		};
	});

	/**
	 * The page's whole position lives in the URL: `?p=` (which card is open) and
	 * `?s=` (which step the timeline is descended into), beside `?tab=`/`?shelf=`
	 * from useSyncedTab. Both used to be read once on mount and never written
	 * back, so a reload or a back/forward lost the place.
	 *
	 * Built by hand rather than through URLSearchParams, matching
	 * use-synced-tab.svelte.ts: the repo forbids the mutable built-in, and every
	 * param on this page shares one write path so two writers cannot drop each
	 * other's key.
	 */
	function writeUrlState() {
		const pairs: string[] = [];
		for (const [k, v] of page.url.searchParams.entries()) {
			if (k !== 'p' && k !== 's') pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
		}
		if (selected) pairs.push(`p=${encodeURIComponent(selected)}`);
		// A step only means something inside its project, so `s` never outlives `p`.
		if (selected && timelineStep) pairs.push(`s=${encodeURIComponent(timelineStep)}`);
		const q = pairs.join('&');
		if (q === page.url.search.replace(/^\?/, '')) return;
		// `page.url.pathname` is already base-resolved; appending the query keeps
		// it resolved, so it must NOT pass through resolve() again.
		const target = `${page.url.pathname}${q ? `?${q}` : ''}` as ResolvedPathname;
		void goto(target, { replaceState: true, keepFocus: true, noScroll: true });
	}
	// State → URL. Equality-guarded on both sides, so this and the URL → state
	// effect below settle after one pass instead of trading writes.
	$effect(() => {
		void selected;
		void timelineStep;
		untrack(() => {
			if (ready) writeUrlState();
		});
	});

	async function select(id: string, step: string | null = null) {
		if (selected === id) {
			selected = null;
			detail = null;
			timelineStep = null;
			return;
		}
		selected = id;
		timelineStep = step;
		detailLoading = true;
		try {
			// The roster + division proposal feed every view (board bars, gantt
			// hues, the People section), so it loads once alongside the detail.
			const [d, m] = await Promise.all([
				api.getProject(id),
				serverBacked() ? api.getProjectMembers(id).catch(() => null) : Promise.resolve(null)
			]);
			detail = d;
			membersDetail = m;
		} catch {
			toast.error("Couldn't load that project.");
			selected = null;
		} finally {
			detailLoading = false;
		}
	}

	// URL → state: back/forward, and the deep links other surfaces hand off
	// (a day block, a notification, the focal-project widget's "Open the project").
	$effect(() => {
		const p = page.url.searchParams.get('p');
		const step = page.url.searchParams.get('s');
		untrack(() => {
			if (!ready) return;
			if ((p ?? null) !== selected) {
				if (p) void select(p, step);
				else {
					selected = null;
					detail = null;
					timelineStep = null;
				}
				return;
			}
			if (p && (step ?? null) !== timelineStep) timelineStep = step;
		});
	});

	// An AI edit must land here without a reload. The SSE channel above only
	// carries a CO-MEMBER's change, so a project the chat created or renamed
	// never reached this page; `lifeSignal` is the in-app counterpart every other
	// Life anchor already listens to.
	$effect(() => {
		void lifeSignal.version;
		const touched = signalTouches('project');
		untrack(() => {
			if (touched) void refresh();
		});
	});

	// A chat card's "Edit in form" hands off here: expand the project it names,
	// or open the create form when it names none, so an AI-created project
	// round-trips to the manual editor (AI.md — the form is the door).
	$effect(() => {
		// Wait for the list before consuming, exactly as pursuits-section,
		// rhythms-section and exam-prep-section all do. `consumeLifeIntent` is
		// one-shot: consuming while `items` is still empty resolves nothing,
		// dismisses the proposal for good, and drops the person on a blank create
		// form. That is unrecoverable here in particular, because the lookup below
		// runs inside `untrack` and so cannot re-run when the list arrives.
		//
		// Reachable despite this page normally loading first: a `project` preview
		// card is producible from the ONBOARDING chat, where neither this page nor
		// the Life section is mounted, so the intent waits in `lifeIntent.current`
		// and is consumed on the first mount after — with an empty list.
		//
		// `settled`, then always consume. Waiting for `loaded` (success) instead
		// left the intent parked for the whole session after a failed fetch, and
		// any later successful load woke it — navigating out of whatever the
		// person was doing, or opening a create modal on its own, long after the
		// moment had passed. An unrequested action is worse than a failed one.
		if (!lifeIntent.current || !projectsData.settled) return;
		const intent = consumeLifeIntent('project');
		if (!intent) return;
		if (!projectsData.loaded) {
			toast.error("Couldn't load your projects just now. Ask again in a moment.");
			return;
		}
		untrack(() => {
			// The preview card files `label` and never `entityId` (`previewCard()`
			// has no id parameter at all), so branching on the id alone dropped
			// every hand-off this button actually produces — and it arrives AFTER
			// the card has been durably dismissed, so an empty create form in its
			// place loses the proposal for good. Every other anchor in
			// FORM_EDIT_ANCHORS falls back to the title; this one now does too.
			const byId = intent.entityId
				? projectsData.items.find((li) => li.project.id === intent.entityId)
				: undefined;
			// Exact, then case-folded — see the note in projects-section.svelte for
			// why one-sided trimming was not parity, and why folding ALONE would
			// silently pick the wrong project on a case collision.
			const raw = intent.label?.trim();
			const key = raw?.toLowerCase();
			const target =
				byId ??
				(raw
					? (projectsData.items.find((li) => li.project.title.trim() === raw) ??
						projectsData.items.find((li) => li.project.title.trim().toLowerCase() === key))
					: undefined);
			if (target) void select(target.project.id);
			else if (intent.entityId) void select(intent.entityId);
			else openCreate();
		});
	});

	async function refresh(keepDetail = true) {
		await projectsData.load();
		if (keepDetail && selected) {
			try {
				const [d, m] = await Promise.all([
					api.getProject(selected),
					serverBacked() ? api.getProjectMembers(selected).catch(() => null) : Promise.resolve(null)
				]);
				detail = d;
				membersDetail = m;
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
	// The editor reports BOTH shapes: a freshly created detail, or the updated
	// project row from an edit. Taking only the first argument silently dropped
	// the edit, so a rename sat stale until the next refetch.
	async function onProjectSaved(created: ProjectDetail | null, updated: Project | null) {
		await projectsData.load();
		if (created) {
			selected = created.project.id;
			detail = created;
			return;
		}
		if (updated && detail && detail.project.id === updated.id) {
			// Paint the new title/date immediately, then reconcile the schedule
			// (a new target date moves the forecast, which only the server knows).
			detail = { ...detail, project: updated };
		}
		if (selected) detail = await api.getProject(selected).catch(() => detail);
	}

	// ── Recurring work: a standing charge on capacity, never a step. It has no
	// finish, so the DAG, the buffer, the Monte Carlo and the completion figure
	// all leave it alone (docs/PROJECTS.md). Loaded per project alongside the
	// detail; a failure just means the list is empty, never a broken card.
	let cadences = $state<ProjectCadence[]>([]);
	let cadenceEditorOpen = $state(false);
	let editorCadence = $state<ProjectCadence | null>(null);
	let confirmCadence = $state<ProjectCadence | null>(null);
	let confirmCadenceOpen = $state(false);
	async function loadCadences(projectId: string | null) {
		if (!projectId) {
			cadences = [];
			return;
		}
		cadences = await api.getProjectCadences(projectId).catch(() => []);
	}
	$effect(() => {
		const id = detail?.project.id ?? null;
		untrack(() => void loadCadences(id));
	});
	function openAddCadence() {
		editorCadence = null;
		cadenceEditorOpen = true;
	}
	function openEditCadence(c: ProjectCadence) {
		editorCadence = c;
		cadenceEditorOpen = true;
	}
	function askRemoveCadence(c: ProjectCadence) {
		confirmCadence = c;
		confirmCadenceOpen = true;
	}
	async function removeCadence() {
		const c = confirmCadence;
		if (!c || !detail) return;
		confirmCadence = null;
		try {
			await api.deleteProjectCadence(detail.project.id, c.id);
			await Promise.all([loadCadences(detail.project.id), refresh()]);
		} catch {
			toast.error("Couldn't remove that just now.");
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
	/** `<Input type="number">` writes a number here, or `undefined` when cleared. */
	let logCustom = $state<string | number | undefined>('');
	let logOpenFor = $state<string | null>(null);
	/** The typed custom amount, or why it cannot be logged. Signed: a negative
	 *  takes minutes back off, which is how a mis-log is corrected by hand. */
	const logMinutes = $derived(parseMinutes(logCustom, LOG_MINUTES));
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
	// One date vocabulary for the whole page, locale-aware and calendar-safe
	// (`formatCalendarDate` is @internationalized/date under the hood). The chart
	// inside a card renders the SAME string, so nothing says "Jul 21" above a
	// chart saying "07/21".
	const tz = getLocalTimeZone();
	const fmtDate = (iso?: string | null) => (iso ? formatCalendarDate(iso) : null);
	/**
	 * A project the person declared LEISURE keeps every capability and loses its
	 * counters BY DEFAULT: a completion bar and a "minutes left" figure on time
	 * taken for its own sake is the harm docs/WELLBEING_EVIDENCE.md §4.1 measured,
	 * and consent is not a defence there (people opted into the harmful condition
	 * 70–93% of the time and forecast the opposite effect). `obligation` beats
	 * `leisure` when a project carries both — owed time is kept, per the shared
	 * `precisionFor` rule. The steps themselves stay exactly where they are.
	 */
	const countersOff = (p: Project) => precisionFor(p.nature) === 'window';
	const fmtMin = (min: number) => formatDuration(min);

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

	// Shelves are DERIVED (docs/PROJECTS.md): a project past its date presents
	// on its own shelf and the engine pauses its sessions; a new date brings
	// it right back. Nothing is stored, nothing is guilt-tripped.
	const todayISO = $derived(today(tz).toString());
	const active = $derived(
		projectsData.items.filter((li) => effectiveShelf(li.project, todayISO) === 'active')
	);
	const pastDueItems = $derived(
		projectsData.items.filter((li) => effectiveShelf(li.project, todayISO) === 'past-due')
	);
	const resting = $derived(
		projectsData.items.filter((li) =>
			['resting', 'done'].includes(effectiveShelf(li.project, todayISO))
		)
	);

	// Only ACCEPTED members appear on the board/timeline: work is never divided
	// onto someone who hasn't said yes.
	const acceptedMembers = $derived(
		(membersDetail?.members ?? []).filter((m) => m.status !== 'invited')
	);

	// Assignee faces for the timeline bars — fetched once per roster (presigned
	// URLs), initials fall back when someone has no photo.
	let memberAvatars = $state<Record<string, string | null>>({});
	$effect(() => {
		const withPhoto = acceptedMembers.filter(
			(m) => m.user.hasAvatar && memberAvatars[m.user.id] === undefined
		);
		if (!withPhoto.length) return;
		for (const m of withPhoto) {
			void api
				.getAvatarUrl(m.user.id)
				.catch(() => null)
				.then((url) => (memberAvatars = { ...memberAvatars, [m.user.id]: url }));
		}
	});

	// Finish work from ANY view — rides the same log the checkbox uses.
	async function markStepDone(s: ProjectStep) {
		await moveStep(s, 'done');
	}

	// Dragging a bar's start grip. LATER is a floor (the SNET date). EARLIER
	// is a statement of intent — "work on THIS one first" — so the step also
	// jumps the queue (owner reorder; topology still wins), and when the
	// engine still can't land it there the reason is said out loud instead of
	// the bar silently snapping back.
	async function moveStepStart(s: ProjectStep, date: string) {
		if (!detail) return;
		const projectId = detail.project.id;
		const before = detail.schedule.steps.find((p) => p.stepId === s.id)?.plannedStart;
		const target = date < todayISO ? todayISO : date; // the past holds no plans
		const movingEarlier = before != null && target < before;
		try {
			await api.updateProjectStep(projectId, s.id, { notBefore: target });
			if (movingEarlier && isOwner && detail.steps.length > 1) {
				await api.reorderProjectSteps(projectId, {
					ids: [s.id, ...detail.steps.filter((x) => x.id !== s.id).map((x) => x.id)]
				});
			}
			await refresh();
			const after = detail?.schedule.steps.find((p) => p.stepId === s.id)?.plannedStart;
			if (movingEarlier && after && after > target) {
				const fresh = detail?.steps.find((x) => x.id === s.id);
				const waits = (fresh?.dependsOn ?? [])
					.map((d) => detail?.steps.find((x) => x.id === d))
					.filter((d) => d != null && d.status !== 'done')
					.map((d) => d!.title);
				toast.info(`It starts ${fmtDate(after)} at the earliest.`, {
					description: waits.length
						? `It waits on ${waits.join(', ')} first.`
						: 'The earlier days are already spoken for. Pin minutes on a day to claim room there.'
				});
			}
		} catch (e) {
			// A step write is refused for reasons a person can act on ("Only the
			// project owner can change this."), and `errorMessage` is what digs that
			// sentence out of a `PendiApiError` while refusing the wire text — status
			// line, route and all — that used to arrive here as `e.message`. Every
			// catch below that used to show `e.message` reads this way now, and its
			// fallback lives in `projects-copy.ts`. The catches that never carried a
			// description — unchain, assign, the project save — keep their own line.
			toast.error(errorMessage(e, STEP_ERROR.moveStart));
		}
	}

	// The shared finish-date editor: one small modal, reachable from the board
	// and the timeline alike (same data, many doors).
	let deadlineStep = $state<ProjectStep | null>(null);
	let deadlineDraft = $state('');
	function openDeadline(s: ProjectStep) {
		deadlineStep = s;
		deadlineDraft = s.targetDate ?? '';
	}
	async function saveDeadline(clear = false) {
		const s = deadlineStep;
		if (!s || !detail) return;
		deadlineStep = null;
		try {
			await api.updateProjectStep(detail.project.id, s.id, {
				targetDate: clear || !deadlineDraft ? null : deadlineDraft
			});
			await refresh();
		} catch (e) {
			toast.error(errorMessage(e, STEP_ERROR.finishDate));
		}
	}

	// Undo a mistaken "done": the step reopens where it left off (same log
	// the checkbox and the board ride, so nothing is lost).
	async function reopenStep(s: ProjectStep) {
		await moveStep(s, 'todo');
	}

	// The per-day minute pin editor: tap a day cell on a bar, declare the
	// minutes that date gets (0 = rest day for the step), the engine
	// auto-fills the remaining effort around the pins.
	let budgetCell = $state<{ step: ProjectStep; date: string } | null>(null);
	/** `<Input type="number">` writes a number here, or `undefined` when cleared. */
	let budgetDraft = $state<string | number | undefined>('');
	/** What the typed minutes are, or why they cannot be used. Read live so the
	 *  modal can say so before the button is pressed. */
	const budgetMinutes = $derived(parseMinutes(budgetDraft, DAY_BUDGET_MINUTES));
	function openDayBudget(s: ProjectStep, date: string, minutes: number) {
		budgetCell = { step: s, date };
		budgetDraft = s.dayBudgets?.[date] != null ? String(s.dayBudgets[date]) : String(minutes || '');
	}
	async function saveDayBudget(clear = false) {
		const cell = budgetCell;
		if (!cell || !detail) return;
		const next: Record<string, number> = { ...(cell.step.dayBudgets ?? {}) };
		if (clear) delete next[cell.date];
		else {
			// Checked BEFORE the modal closes. Closing first is what turned an
			// unusable number into a discarded one: the pin never happened and the
			// modal was already gone, so nothing could say so. And it refuses out of
			// range rather than clamping — quietly turning 5000 into 1440 is the
			// silent repair PRODUCT.md rules out.
			if (!budgetMinutes.ok) return;
			next[cell.date] = budgetMinutes.minutes;
		}
		budgetCell = null;
		try {
			await api.updateProjectStep(detail.project.id, cell.step.id, {
				dayBudgets: Object.keys(next).length ? next : null
			});
			await refresh();
		} catch (e) {
			toast.error(errorMessage(e, STEP_ERROR.dayMinutes));
		}
	}

	// Break periods: stepping away from a step for a stretch is first-class —
	// zero minutes land inside a break, the plan flows around it and resumes
	// after. One step (from a bar's menu) or a whole SELECTION (from the
	// timeline's select mode) share the modal; steps re-resolve from the
	// refreshed detail so the list is never stale.
	let breakStepIds = $state<string[]>([]);
	let breakFrom = $state('');
	let breakTo = $state('');
	const breakSteps = $derived(
		detail ? detail.steps.filter((s) => breakStepIds.includes(s.id)) : []
	);
	const breakStep = $derived(breakSteps.length === 1 ? breakSteps[0] : null);
	function openBreaks(s: ProjectStep) {
		openBreaksMany([s]);
	}
	function openBreaksMany(stepsToPause: ProjectStep[]) {
		breakStepIds = stepsToPause.map((s) => s.id);
		breakFrom = todayISO;
		breakTo = todayISO;
	}
	async function addBreak() {
		if (!detail || !breakSteps.length || !breakFrom || !breakTo) return;
		const pid = detail.project.id;
		const from = breakFrom <= breakTo ? breakFrom : breakTo;
		const to = breakFrom <= breakTo ? breakTo : breakFrom;
		const results = await Promise.allSettled(
			breakSteps.map((s) =>
				api.updateProjectStep(pid, s.id, { breaks: [...(s.breaks ?? []), { from, to }] })
			)
		);
		await refresh();
		const failed = results.filter((r) => r.status === 'rejected').length;
		if (failed) toast.error(`${failed} of ${results.length} steps couldn't take the break.`);
		else if (breakSteps.length > 1) breakStepIds = [];
	}
	async function endBreak(i: number) {
		if (!breakStep || !detail) return;
		const next = (breakStep.breaks ?? []).filter((_, idx) => idx !== i);
		try {
			await api.updateProjectStep(detail.project.id, breakStep.id, {
				breaks: next.length ? next : null
			});
			await refresh();
		} catch (e) {
			toast.error(errorMessage(e, STEP_ERROR.endBreak));
		}
	}

	// Batch moves over a timeline selection — one refresh, honest tallies.
	async function assignMany(stepsToAssign: ProjectStep[], userId: string | null) {
		if (!detail) return;
		const pid = detail.project.id;
		const results = await Promise.allSettled(
			stepsToAssign.map((s) => api.assignProjectStep(pid, s.id, { assignee: userId }))
		);
		await refresh();
		const failed = results.filter((r) => r.status === 'rejected').length;
		if (failed) toast.error(`${failed} of ${results.length} couldn't be handed over.`);
		else toast.success(userId ? 'Handed over. They get the final say.' : 'Nobody has them now.');
	}
	async function markDoneMany(stepsToFinish: ProjectStep[]) {
		if (!detail) return;
		const pid = detail.project.id;
		const open = stepsToFinish.filter((s) => s.status !== 'done');
		const results = await Promise.allSettled(
			open.map((s) => api.logProjectStep(pid, s.id, { done: true }))
		);
		await refresh();
		const failed = results.filter((r) => r.status === 'rejected').length;
		if (failed) toast.error(`${failed} of ${open.length} couldn't be marked done.`);
		else if (open.length) toast.success(`${open.length} marked done.`);
	}

	// Jump from a timeline bar to that day's Today view — with the Your-day
	// timeline OPEN (?w=your-day) and scrolled to the step's block (?focus=),
	// so "see it on your day" lands on the block, not just the date.
	function openDay(d: string, step: ProjectStep) {
		if (!detail) return;
		const focus = encodeURIComponent(projectUid(detail.project.id, step.id));
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is in the literal
		void goto(`${resolve('/')}?d=${d}&w=your-day&focus=${focus}`);
	}

	// Un-chain: parallel is the default in real projects — the owner clears a
	// step's dependencies in one tap and it stops waiting on anything.
	async function unchainStep(s: ProjectStep) {
		if (!detail) return;
		try {
			await api.updateProjectStep(detail.project.id, s.id, { dependsOn: [] });
			await refresh();
			toast.success('It runs in parallel now.');
		} catch {
			toast.error("Couldn't update the step.");
		}
	}

	// Drag-to-resize on the timeline declares new EFFORT for a step; the
	// engine recomputes the honest dates from it (owner-only, structure).
	async function resizeStepEffort(s: ProjectStep, estimateMin: number) {
		if (!detail) return;
		try {
			await api.updateProjectStep(detail.project.id, s.id, { estimateMin });
			await refresh();
		} catch (e) {
			toast.error(errorMessage(e, STEP_ERROR.effort));
		}
	}

	// Local/single-user mode is always the owner; hosted resolves from the roster.
	const meId = $derived(auth.user?.id ?? null);
	const isOwner = $derived(
		!serverBacked() ||
			membersDetail == null ||
			membersDetail.members.length === 0 ||
			membersDetail.members.find((m) => m.role === 'owner')?.user.id === meId
	);

	// Board moves: done-transitions ride the log (member-allowed, keeps the
	// record honest); todo/in-progress ride the structure patch (owner, or the
	// step's assignee via the server carve-out).
	async function moveStep(s: ProjectStep, to: ProjectStep['status']) {
		if (!detail) return;
		try {
			if (to === 'done') {
				detail = await api.logProjectStep(detail.project.id, s.id, { done: true });
				void projectsData.load();
			} else if (s.status === 'done') {
				await api.logProjectStep(detail.project.id, s.id, { done: false });
				const now = (await api.getProject(detail.project.id)).steps.find((x) => x.id === s.id);
				if (now && now.status !== to)
					await api.updateProjectStep(detail.project.id, s.id, { status: to });
				await refresh();
			} else {
				await api.updateProjectStep(detail.project.id, s.id, { status: to });
				await refresh();
			}
		} catch (e) {
			toast.error(errorMessage(e, STEP_ERROR.moveStatus));
		}
	}
	async function assignStep(s: ProjectStep, userId: string | null) {
		if (!detail) return;
		try {
			detail = await api.assignProjectStep(detail.project.id, s.id, { assignee: userId });
			void refresh();
		} catch {
			toast.error("Couldn't assign that step.");
		}
	}
</script>

<!-- The app's standard page measure. The timeline no longer needs a bespoke
     breakpoint ladder to be readable: it fits its container at every width. -->
<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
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
			<div>
				<!-- A way back out — this page has no tab of its own. -->
				<BackButton fallback="/" text="Back" class="mb-2 -ml-2" />
				<div class="space-y-1">
					<h1 class="font-display text-3xl font-semibold tracking-tight">Projects</h1>
					<p class="text-sm text-muted-foreground">
						Big things, broken into steps Pendi can find time for.
					</p>
				</div>
			</div>
			<Button size="sm" onclick={openCreate} aria-label="New project">
				<Plus class="size-4" /> New project
			</Button>
		</header>

		{#if !projectsData.items.length && !invites.length && !handoffs.length}
			<EmptyState
				icon={FolderKanban}
				title="Something you're building, studying for, or making?"
				description="Break it into steps with rough sizes and Pendi schedules the work, keeps an honest finish date, and tells you early when a deadline needs more room."
			>
				<Button onclick={openCreate}>Start a project</Button>
			</EmptyState>
		{:else}
			{#snippet projectCard(li: (typeof projectsData.items)[number])}
				{@const p = li.project}
				{@const isOpen = selected === p.id}
				{@const pairedLabel = p.commitment ? commitmentLabels[p.commitment.id] : undefined}
				<section class="rounded-xl border transition-colors {isOpen ? '' : 'hover:bg-muted/40'}">
					<!-- The header row is the expand toggle, so Edit has to be its
					     SIBLING rather than sit inside it — a button cannot nest in a
					     button. Putting it here uses the dead space beside the title
					     that was already there, and saves the expanded panel a whole
					     row of its own. Only while open: a pencil on every collapsed
					     row would be chrome on a list whose job is to stay calm. -->
					<div class="flex items-center">
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-3 p-4 text-left"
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
									{#if pairedLabel}
										<span
											class="max-w-32 shrink-0 truncate rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
										>
											part of {pairedLabel}
										</span>
									{/if}
									{#if p.status === 'shelved'}
										<span
											class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
										>
											resting
										</span>
									{:else if effectiveShelf(p, todayISO) === 'past-due'}
										<span
											class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
										>
											past its date
										</span>
									{/if}
								</div>
								<p class="mt-0.5 text-xs text-muted-foreground">
									{li.stepsDone} of {li.stepsTotal} steps
									{#if li.remainingMin > 0 && !countersOff(p)}&nbsp;· about {fmtMin(
											li.remainingMin
										)} left{/if}
									{#if p.targetDate}&nbsp;· due {fmtDate(p.targetDate)}{/if}
									{#if li.projectedFinish && p.status === 'active'}
										&nbsp;· lands ≈ {fmtDate(li.projectedFinish)}
									{/if}
								</p>
							</div>
						</button>
						{#if isOpen}
							<Button
								variant="outline"
								size="sm"
								class="mr-4 h-8 shrink-0 gap-1.5 text-xs"
								onclick={() => openEdit(p)}
							>
								<Pencil class="size-3.5" />
								<!-- Label hidden on a narrow phone: this row already carries a
								     truncating title, a health chip and a "part of X" chip, and
								     everything but the title is shrink-0, so the label came
								     straight out of the title's width. -->
								<span class="sr-only sm:not-sr-only">Edit</span>
							</Button>
						{/if}
					</div>

					{#if isOpen}
						<div class="border-t px-4 pt-3 pb-4">
							{#if detailLoading}
								<div class="h-24 animate-pulse rounded-lg bg-muted" aria-hidden="true"></div>
							{:else if detail}
								<!-- The schedule, honestly: finish, range, buffer. -->
								<div class="space-y-2">
									{#if !countersOff(detail.project)}
										<div class="flex items-center gap-3">
											<Progress value={donePct} class="h-1.5 flex-1" />
											<span class="text-xs tabular-nums text-muted-foreground">{donePct}%</span>
										</div>
									{/if}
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

								{#if effectiveShelf(detail.project, todayISO) === 'past-due'}
									<Notice class="mt-3">
										<p class="text-xs text-muted-foreground">
											This one is past its date, so Pendi paused its sessions. A new date brings it
											right back.
										</p>
										<div class="mt-2 flex flex-wrap gap-2">
											<Button
												variant="outline"
												size="sm"
												class="h-7 text-xs"
												onclick={() => openEdit(detail!.project)}
											>
												Give it a new date
											</Button>
											<Button
												variant="ghost"
												size="sm"
												class="h-7 text-xs text-muted-foreground"
												onclick={async () => {
													try {
														await api.updateProject(detail!.project.id, { status: 'done' });
														await refresh();
													} catch {
														toast.error("Couldn't update the project.");
													}
												}}
											>
												Mark it done
											</Button>
										</div>
									</Notice>
								{/if}

								<Tabs.Root bind:value={viewTab.value} class="mt-4">
									<Tabs.List class="h-8">
										<Tabs.Trigger value="steps" class="text-xs">Steps</Tabs.Trigger>
										<Tabs.Trigger value="board" class="text-xs">Board</Tabs.Trigger>
										<Tabs.Trigger value="timeline" class="text-xs">Timeline</Tabs.Trigger>
									</Tabs.List>

									<Tabs.Content value="board" class="mt-3">
										{#if viewTab.value === 'board'}
											<KanbanView
												{detail}
												members={acceptedMembers}
												{isOwner}
												{meId}
												onMove={moveStep}
												onAssign={assignStep}
												onEditStep={openEditStep}
												onUnchain={isOwner ? unchainStep : undefined}
												onSetDeadline={openDeadline}
											/>
										{/if}
									</Tabs.Content>
									<Tabs.Content value="timeline" class="mt-3">
										{#if viewTab.value === 'timeline'}
											<ProjectTimeline
												steps={detail.steps}
												schedule={detail.schedule}
												members={acceptedMembers}
												targetDate={detail.project.targetDate ?? null}
												refDate={todayISO}
												natures={detail.project.nature}
												bind:openStepId={timelineStep}
												{isOwner}
												{meId}
												avatarUrls={memberAvatars}
												dayCapacityMin={detail.project.dailyBudgetMin ?? 60}
												onAssign={assignStep}
												onResizeEffort={resizeStepEffort}
												onOpenDay={openDay}
												onMoveStart={moveStepStart}
												onMarkDone={markStepDone}
												onEditDayBudget={openDayBudget}
												onEditBreaks={openBreaks}
												onBreakMany={openBreaksMany}
												onAssignMany={serverBacked() ? assignMany : undefined}
												onMarkDoneMany={markDoneMany}
												onReopen={reopenStep}
												onUnchain={isOwner ? unchainStep : undefined}
												onSetDeadline={openDeadline}
											/>
										{/if}
									</Tabs.Content>
									<Tabs.Content value="steps">
										<!-- Steps, in working order. The `+ Add` lives in the section
										     header (the app's one add affordance), never at the end of
										     a list that can be pages long. -->
										<SectionHeader
											level={3}
											title="Steps"
											subtitle="In working order. Pendi finds the days."
											class="mt-4"
										>
											{#snippet actions()}
												<Button
													variant="outline"
													size="sm"
													class="h-8 text-xs"
													onclick={openAddStep}
													aria-label="Add step"
												>
													<Plus class="size-3.5" /> Add
												</Button>
											{/snippet}
										</SectionHeader>
										<ul class="mt-3 space-y-1.5">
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
																{#if isOwner}
																	·
																	<button
																		type="button"
																		class="text-primary underline-offset-2 hover:underline"
																		onclick={() => unchainStep(s)}
																	>
																		it doesn't need to wait
																	</button>
																{/if}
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
																		step="1"
																		placeholder="minutes"
																		class="h-7 flex-1 text-xs"
																		aria-label="Minutes to log — a negative takes minutes back off"
																	/>
																	<Button
																		variant="outline"
																		size="sm"
																		class="h-7 text-xs"
																		disabled={!logMinutes.ok}
																		onclick={() =>
																			logMinutes.ok &&
																			logStep(s, {
																				deltaMin: logMinutes.minutes,
																				note: logNote.trim() || undefined
																			})}
																	>
																		Log
																	</Button>
																</div>
																{#if filled(logCustom) && !logMinutes.ok}
																	<p class="text-xs text-destructive">{logMinutes.message}</p>
																{:else}
																	<!-- The correction path, said out loud: without it, taking
																	     minutes back off a mis-log would be something only the
																	     assistant knew how to do. -->
																	<p class="text-[11px] text-muted-foreground">
																		A negative takes minutes back off.
																	</p>
																{/if}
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

										<!-- Recurring work: the standing review, the weekly changelog.
										     It sits beside the steps because that is where a person
										     looks for "what this project involves", but it is a charge
										     on capacity rather than a step: no finish, no slack, no
										     place in the completion figure. -->
										{@const running = effectiveShelf(detail.project, todayISO) === 'active'}
										<SectionHeader
											level={3}
											title="Recurring work"
											subtitle="Things with no finish line, kept beside the steps."
											class="mt-6"
										>
											{#snippet actions()}
												{#if isOwner}
													<Button
														variant="outline"
														size="sm"
														class="h-8 text-xs"
														disabled={!running}
														onclick={openAddCadence}
														aria-label="Add recurring work"
													>
														<Plus class="size-3.5" /> Add
													</Button>
												{/if}
											{/snippet}
										</SectionHeader>
										<!-- Honest about where this stands. The schedule does not yet
										     read recurring work at all, and a person who declares one and
										     watches nothing change has been misled by our silence, not by
										     a bug. Said once, quietly, rather than on every row. -->
										<Notice class="mt-3">
											<p class="text-xs text-muted-foreground">
												{#if !running}
													This project is resting, so nothing here is claiming any time. It comes
													back with the project.
												{:else}
													Saved, and yours to edit. Pendi does not shape your days around this yet,
													so nothing here is taking time from them.
												{/if}
											</p>
										</Notice>
										{#if cadences.length}
											<ul class="mt-3 space-y-1.5">
												{#each cadences as c (c.id)}
													<li
														class="group flex min-h-9 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40"
													>
														<Repeat class="size-4 shrink-0 text-muted-foreground" />
														<span class="min-w-0 flex-1">
															<span class="block truncate text-sm">{c.title}</span>
															<span class="block truncate text-[11px] text-muted-foreground">
																{describeRecurrence(c.recurrence)}
																{#if c.from || c.to}
																	&nbsp;·
																	{c.from ? `from ${fmtDate(c.from)}` : ''}
																	{c.to ? `until ${fmtDate(c.to)}` : ''}
																{/if}
															</span>
														</span>
														{#if isOwner}
															<button
																type="button"
																class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
																aria-label="Edit {c.title}"
																onclick={() => openEditCadence(c)}
															>
																<Pencil class="size-3.5" />
															</button>
															<button
																type="button"
																class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100"
																aria-label="Remove {c.title}"
																onclick={() => askRemoveCadence(c)}
															>
																<X class="size-3.5" />
															</button>
														{/if}
													</li>
												{/each}
											</ul>
										{:else}
											<EmptyState
												icon={Repeat}
												class="mt-3"
												title="Nothing that keeps coming round."
												description="A standing review, a weekly write-up, invites going out every Monday."
											>
												{#if isOwner && running}
													<Button size="sm" onclick={openAddCadence}>Add one</Button>
												{/if}
											</EmptyState>
										{/if}
									</Tabs.Content>
								</Tabs.Root>

								<!-- Edit has moved to the top of the panel; what is left here is
								     the rarer, heavier set: resting, reviving, deleting. -->
								<div class="mt-3 flex flex-wrap items-center gap-2">
									<span class="flex-1"></span>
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
										onclick={() => askDelete(detail!.project)}
									>
										Delete
									</Button>
								</div>

								{#if serverBacked()}
									<MembersSection
										projectId={detail.project.id}
										steps={detail.steps}
										detail={membersDetail}
										onChanged={() => refresh()}
									/>
								{/if}
							{/if}
						</div>
					{/if}
				</section>
			{/snippet}

			<Tabs.Root bind:value={listTab.value}>
				<Tabs.List class="mb-4 h-8">
					<Tabs.Trigger value="active" class="text-xs">Active</Tabs.Trigger>
					{#if resting.length}
						<Tabs.Trigger value="resting" class="text-xs">Resting</Tabs.Trigger>
					{/if}
					{#if pendingCount}
						<Tabs.Trigger value="invites" class="text-xs">
							Invites
							<span
								class="ml-1 rounded-full bg-primary/15 px-1.5 text-[10px] text-primary tabular-nums"
							>
								{pendingCount}
							</span>
						</Tabs.Trigger>
					{/if}
				</Tabs.List>

				<Tabs.Content value="active">
					<div class="space-y-3">
						{#each active as li (li.project.id)}
							{@render projectCard(li)}
						{/each}

						{#if pastDueItems.length}
							<Collapsible.Root bind:open={pastDueOpen}>
								<Collapsible.Trigger
									class="flex w-full items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-left text-sm transition-colors hover:bg-muted/40"
								>
									<span class="font-medium">Past their date</span>
									<span class="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
										{pastDueItems.length}
									</span>
									<span class="flex-1 truncate text-xs text-muted-foreground">
										The date came and went, and that's okay.
									</span>
									<ChevronDown
										class="size-4 shrink-0 text-muted-foreground transition-transform {pastDueOpen
											? 'rotate-180'
											: ''}"
									/>
								</Collapsible.Trigger>
								<Collapsible.Content class="mt-3 space-y-3">
									{#each pastDueItems as li (li.project.id)}
										{@render projectCard(li)}
									{/each}
								</Collapsible.Content>
							</Collapsible.Root>
						{/if}

						{#if !active.length && !pastDueItems.length}
							<EmptyState
								icon={FolderKanban}
								title="Nothing in motion right now."
								description="That is a fine place to be. Start one whenever you're ready."
							>
								<Button size="sm" onclick={openCreate}>Start a project</Button>
							</EmptyState>
						{/if}
					</div>
				</Tabs.Content>

				{#if resting.length}
					<Tabs.Content value="resting">
						<div class="space-y-3">
							{#each resting as li (li.project.id)}
								{@render projectCard(li)}
							{/each}
						</div>
					</Tabs.Content>
				{/if}

				{#if pendingCount}
					<Tabs.Content value="invites">
						<div class="space-y-2">
							{#each handoffs as h (h.projectId + h.stepId)}
								<ListRow title={h.stepTitle} subtitle="Handed to you in {h.projectTitle}">
									{#snippet trailing()}
										<div class="flex shrink-0 items-center gap-2">
											<Button size="sm" class="h-8 text-xs" onclick={() => answerHandoff(h, true)}>
												Pick it up
											</Button>
											<Button
												variant="ghost"
												size="sm"
												class="h-8 text-xs text-muted-foreground"
												onclick={() => answerHandoff(h, false)}
											>
												Pass
											</Button>
										</div>
									{/snippet}
								</ListRow>
							{/each}
							{#each invites as inv (inv.projectId)}
								<ListRow title={inv.title} subtitle="{inv.owner.name} invited you">
									{#snippet trailing()}
										<div class="flex shrink-0 items-center gap-2">
											<Button size="sm" class="h-8 text-xs" onclick={() => answerInvite(inv, true)}>
												Accept
											</Button>
											<Button
												variant="ghost"
												size="sm"
												class="h-8 text-xs text-muted-foreground"
												onclick={() => answerInvite(inv, false)}
											>
												Decline
											</Button>
										</div>
									{/snippet}
								</ListRow>
							{/each}
						</div>
					</Tabs.Content>
				{/if}
			</Tabs.Root>
		{/if}
	{/if}
</main>

<ProjectEditor bind:open={editorOpen} project={editorProject} onSaved={onProjectSaved} />
{#if detail}
	<CadenceEditor
		bind:open={cadenceEditorOpen}
		projectId={detail.project.id}
		cadence={editorCadence}
		onSaved={async () => {
			await Promise.all([loadCadences(detail!.project.id), refresh()]);
		}}
	/>
{/if}
{#if confirmCadence}
	<ConfirmDialog
		bind:open={confirmCadenceOpen}
		destructive
		title={`Remove "${confirmCadence.title}"?`}
		description="It goes for good, and it is not recoverable. The project itself is untouched."
		confirmLabel="Remove"
		cancelLabel="Keep it"
		onConfirm={removeCadence}
	/>
{/if}
{#if detail}
	<StepEditor
		bind:open={stepEditorOpen}
		projectId={detail.project.id}
		step={editorStep}
		siblings={detail.steps}
		onSaved={() => refresh()}
	/>
{/if}

<!-- The shared finish-date editor: board and timeline both open this. -->
<ResponsiveModal
	open={deadlineStep !== null}
	onOpenChange={(v) => !v && (deadlineStep = null)}
	title="Finish by"
	description={deadlineStep ? deadlineStep.title : ''}
>
	<div class="space-y-3">
		<DateField bind:value={deadlineDraft} aria-label="Finish by date" />
		<div class="flex justify-end gap-2">
			{#if deadlineStep?.targetDate}
				<Button variant="ghost" class="text-muted-foreground" onclick={() => saveDeadline(true)}>
					Clear it
				</Button>
			{/if}
			<Button onclick={() => saveDeadline(false)} disabled={!deadlineDraft}>Save</Button>
		</div>
	</div>
</ResponsiveModal>

<!-- The per-day minute pin editor: a tapped day cell on the timeline. -->
<ResponsiveModal
	open={budgetCell !== null}
	onOpenChange={(v) => !v && (budgetCell = null)}
	title={budgetCell ? `Minutes on ${fmtDate(budgetCell.date)}` : ''}
	description={budgetCell ? budgetCell.step.title : ''}
>
	<div class="space-y-3">
		<Input
			type="number"
			min="0"
			max="1440"
			step="5"
			bind:value={budgetDraft}
			aria-label="Minutes for this day"
			placeholder="minutes (0 = rest day)"
		/>
		{#if filled(budgetDraft) && !budgetMinutes.ok}
			<p class="text-xs text-destructive">{budgetMinutes.message}</p>
		{/if}
		<p class="text-xs text-muted-foreground">
			This date gets exactly these minutes; the rest of the step flows around it. Zero keeps the day
			clear of this step.
		</p>
		<div class="flex justify-end gap-2">
			{#if budgetCell && budgetCell.step.dayBudgets?.[budgetCell.date] != null}
				<Button variant="ghost" class="text-muted-foreground" onclick={() => saveDayBudget(true)}>
					Unpin it
				</Button>
			{/if}
			<Button onclick={() => saveDayBudget(false)} disabled={!budgetMinutes.ok}>Pin it</Button>
		</div>
	</div>
</ResponsiveModal>

<!-- Break periods: a declared pause — zero minutes land inside it, the plan
     flows around it and picks back up after. -->
<ResponsiveModal
	open={breakSteps.length > 0}
	onOpenChange={(v) => !v && (breakStepIds = [])}
	title="Take a break"
	description={breakStep ? breakStep.title : `${breakSteps.length} steps pause together`}
>
	<div class="space-y-4">
		{#if breakStep?.breaks?.length}
			<ul class="space-y-2">
				{#each breakStep.breaks as b, i (i)}
					<li class="flex items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-sm">
						<span class="flex-1 tabular-nums">
							{fmtDate(b.from)} – {fmtDate(b.to)}
						</span>
						<Button
							variant="ghost"
							size="sm"
							class="h-7 text-xs text-muted-foreground"
							onclick={() => endBreak(i)}
						>
							Back on it
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
		<div class="grid grid-cols-2 gap-2">
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">From</span>
				<DateField bind:value={breakFrom} aria-label="Break starts" clearable={false} />
			</div>
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Until</span>
				<DateField bind:value={breakTo} aria-label="Break ends" min={breakFrom} clearable={false} />
			</div>
		</div>
		<p class="text-xs text-muted-foreground">
			Zero minutes land on these days. The plan flows around the break and picks the step back up
			after, no guilt attached.
		</p>
		<div class="flex justify-end">
			<Button onclick={addBreak} disabled={!breakFrom || !breakTo}>Take the break</Button>
		</div>
	</div>
</ResponsiveModal>

<!-- Destructive confirm: the shared ConfirmDialog, which already frames the
     dismiss as "Keep it" — this page used to reproduce it by hand. -->
{#if confirmDelete}
	<ConfirmDialog
		bind:open={confirmDeleteOpen}
		destructive
		title={`Delete "${confirmDelete.title}"?`}
		description="The project, its steps, and its log go with it. This can't be undone."
		confirmLabel="Delete"
		cancelLabel="Keep it"
		onConfirm={removeProject}
	/>
{/if}
