<script lang="ts">
	import '$lib/app.css';
	import WelcomeSplash from '$lib/components/welcome-splash.svelte';
	import retroWarm from '$lib/components/illustration/retro-warm/index.js';
	import pendulum from '$lib/components/illustration/pendulum/index.js';
	import { SPOT_KEYS, SPOT_LABELS, type Daypart } from '$lib/components/illustration/kit.js';

	// Preview harness. Both illustration directions run side by side on the same
	// timeline so they can be judged against each other rather than from memory,
	// in every theme and accent they will actually ship in.
	let runId = $state(0);
	let theme = $state('dawn');
	let accent = $state('clementine');
	let loading = $state(true);
	let daypart = $state<Daypart | 'auto'>('auto');

	const THEMES = ['dawn', 'dusk', 'light', 'dark', 'contrast', 'sand', 'umber'];
	const ACCENTS = ['clementine', 'sage', 'terracotta', 'sky', 'lavender', 'honey', 'slate'];
	const DAYPARTS = ['auto', 'dawn', 'day', 'dusk', 'night'] as const;
	const KITS = [
		{ kit: retroWarm, title: 'Retro-warm', note: 'Mark B direction — what the brief recommends' },
		{ kit: pendulum, title: 'Pendulum', note: 'Mark A direction — extends the icon shipping today' }
	];

	$effect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		root.dataset.accent = accent;
		root.classList.toggle('dark', theme === 'dusk' || theme === 'dark' || theme === 'umber');
	});

	function replay() {
		runId += 1;
		loading = true;
		setTimeout(() => (loading = false), 700);
	}

	$effect(() => {
		setTimeout(() => (loading = false), 700);
	});
</script>

<div class="page">
	<header class="controls">
		<button onclick={replay}>Replay both</button>
		<label>
			Theme
			<select bind:value={theme}>
				{#each THEMES as t (t)}<option value={t}>{t}</option>{/each}
			</select>
		</label>
		<label>
			Accent
			<select bind:value={accent}>
				{#each ACCENTS as a (a)}<option value={a}>{a}</option>{/each}
			</select>
		</label>
		<label>
			Time of day
			<select bind:value={daypart}>
				{#each DAYPARTS as d (d)}<option value={d}>{d}</option>{/each}
			</select>
		</label>
		<a href="#kits">Jump to kit sheet</a>
	</header>

	<div class="row">
		{#each KITS as entry (entry.title)}
			<figure class="col">
				<figcaption>
					<strong>{entry.title}</strong>
					<span>{entry.note}</span>
				</figcaption>
				<div class="phone">
					{#key runId}
						<WelcomeSplash
							{loading}
							kit={entry.kit}
							daypart={daypart === 'auto' ? undefined : daypart}
						>
							{#snippet cta()}
								<button class="cta">Get started</button>
								<button class="cta cta--ghost">I already have an account</button>
							{/snippet}
						</WelcomeSplash>
					{/key}
				</div>
			</figure>
		{/each}
	</div>

	<!-- Every spot at three sizes, so the small-size legibility the brand brief
	     treats as a hard constraint can be checked directly rather than assumed. -->
	<section id="kits" class="sheet">
		{#each KITS as entry (entry.title)}
			<div class="sheet__block">
				<h2>{entry.title}</h2>
				<div class="sheet__row">
					{#each SPOT_KEYS as key (key)}
						{@const Spot = entry.kit.spots[key]}
						<div class="sheet__cell">
							<Spot size={80} />
							<Spot size={48} />
							<Spot size={24} />
							<span>{SPOT_LABELS[key]}</span>
						</div>
					{/each}
					{#each ['dawn', 'day', 'dusk', 'night'] as const as d (d)}
						{@const Back = entry.kit.backdrop}
						<div class="sheet__cell">
							<Back size={110} daypart={d} />
							<span>{d}</span>
						</div>
					{/each}
				</div>
			</div>
		{/each}
	</section>
</div>

<style>
	.page {
		min-height: 100dvh;
		padding: 1.5rem 1rem 4rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1.5rem;
		background: color-mix(in oklch, var(--foreground) 6%, var(--background));
		font-family: var(--font-sans);
		color: var(--foreground);
	}

	.controls {
		position: sticky;
		top: 0;
		z-index: 5;
		display: flex;
		gap: 1rem;
		align-items: center;
		flex-wrap: wrap;
		justify-content: center;
		padding: 0.75rem 1rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: color-mix(in oklch, var(--card) 88%, transparent);
		backdrop-filter: blur(8px);
		font-size: 0.8125rem;
		color: var(--muted-foreground);
	}
	.controls label {
		display: flex;
		gap: 0.375rem;
		align-items: center;
	}
	.controls button,
	.controls select {
		font: inherit;
		padding: 0.3rem 0.6rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		background: var(--card);
		color: var(--foreground);
	}
	.controls a {
		color: var(--primary);
	}

	.row {
		display: flex;
		gap: 2rem;
		flex-wrap: wrap;
		justify-content: center;
	}

	.col {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
		align-items: center;
	}
	.col figcaption {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.125rem;
		font-size: 0.8125rem;
	}
	.col figcaption span {
		color: var(--muted-foreground);
		font-size: 0.75rem;
	}

	.phone {
		width: 390px;
		height: 800px;
		display: grid;
		place-items: center;
		padding: 2rem 1.5rem;
		border-radius: 2.5rem;
		border: 1px solid var(--border);
		background: var(--background);
		box-shadow: 0 24px 60px color-mix(in oklch, var(--foreground) 14%, transparent);
		overflow: hidden;
	}

	.sheet {
		width: 100%;
		max-width: 1100px;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}
	.sheet__block {
		padding: 1.25rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--card);
	}
	.sheet__block h2 {
		font-family: var(--font-display);
		font-size: 1.05rem;
		margin-bottom: 0.75rem;
	}
	.sheet__row {
		display: flex;
		gap: 1.25rem;
		flex-wrap: wrap;
	}
	.sheet__cell {
		display: flex;
		align-items: flex-end;
		gap: 0.5rem;
		padding: 0.625rem 0.75rem;
		border-radius: var(--radius-sm);
		background: var(--background);
		border: 1px solid var(--border);
	}
	.sheet__cell span {
		font-size: 0.6875rem;
		color: var(--muted-foreground);
	}

	.cta {
		display: block;
		width: 100%;
		padding: 0.75rem 1rem;
		border-radius: var(--radius);
		border: none;
		background: var(--primary);
		color: var(--primary-foreground);
		font: inherit;
		font-weight: 600;
	}
	.cta--ghost {
		margin-top: 0.5rem;
		background: transparent;
		color: var(--muted-foreground);
		font-weight: 500;
	}
</style>
