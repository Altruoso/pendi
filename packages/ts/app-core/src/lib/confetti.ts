/**
 * A dependency-free confetti burst for celebratory moments (Pendi AI unlocked).
 * Paints a transient full-screen canvas, rains warm brand-colored pieces, then
 * removes itself. No-op on the server and under prefers-reduced-motion, and it
 * never blocks input (pointer-events: none). Deliberately self-contained so no
 * new package lands in the offline dev store.
 */
export function celebrate(opts: { particles?: number; durationMs?: number } = {}): void {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;
	// Respect the user's motion preference (matches view-transition.ts).
	if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
		return;

	const count = Math.max(1, opts.particles ?? 150);
	const duration = Math.max(300, opts.durationMs ?? 2600);

	const canvas = document.createElement('canvas');
	canvas.setAttribute('aria-hidden', 'true');
	canvas.style.cssText =
		'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000';
	document.body.appendChild(canvas);

	const ctx = canvas.getContext('2d');
	if (!ctx) {
		canvas.remove();
		return;
	}

	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const sizeCanvas = () => {
		canvas.width = Math.floor(window.innerWidth * dpr);
		canvas.height = Math.floor(window.innerHeight * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	};
	sizeCanvas();

	const w = () => window.innerWidth;
	const h = () => window.innerHeight;
	const rand = (a: number, b: number) => a + Math.random() * (b - a);
	// Warm, on-brand palette (clementine-forward, with a couple of energy hues).
	const colors = ['#f97316', '#fb923c', '#fbbf24', '#f43f5e', '#34d399', '#60a5fa'];

	type Piece = {
		x: number;
		y: number;
		vx: number;
		vy: number;
		rot: number;
		vr: number;
		size: number;
		color: string;
		round: boolean;
	};
	const pieces: Piece[] = Array.from({ length: count }, () => ({
		x: rand(0, w()),
		y: rand(-h() * 0.25, 0),
		vx: rand(-1.4, 1.4),
		vy: rand(2, 5.2),
		rot: rand(0, Math.PI * 2),
		vr: rand(-0.22, 0.22),
		size: rand(6, 12),
		color: colors[(Math.random() * colors.length) | 0],
		round: Math.random() < 0.35
	}));

	let start: number | null = null;
	let raf = 0;
	let done = false;
	const cleanup = () => {
		if (done) return;
		done = true;
		cancelAnimationFrame(raf);
		window.removeEventListener('resize', sizeCanvas);
		canvas.remove();
	};
	window.addEventListener('resize', sizeCanvas);

	const frame = (t: number) => {
		if (start === null) start = t;
		const elapsed = t - start;
		ctx.clearRect(0, 0, w(), h());
		// Ease the whole burst out over its last third.
		ctx.globalAlpha = Math.max(0, Math.min(1, (duration - elapsed) / (duration / 3)));
		for (const p of pieces) {
			p.x += p.vx;
			p.y += p.vy;
			p.vy += 0.045; // gravity
			p.vx *= 0.995;
			p.rot += p.vr;
			ctx.save();
			ctx.translate(p.x, p.y);
			ctx.rotate(p.rot);
			ctx.fillStyle = p.color;
			if (p.round) {
				ctx.beginPath();
				ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
				ctx.fill();
			} else {
				ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
			}
			ctx.restore();
		}
		if (elapsed < duration) raf = requestAnimationFrame(frame);
		else cleanup();
	};
	raf = requestAnimationFrame(frame);
	// Backstop in case rAF is throttled (e.g. tab blurred mid-flight).
	window.setTimeout(cleanup, duration + 800);
}
