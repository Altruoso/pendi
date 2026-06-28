// A radial knob/dial control for the Tree Studio — dependency-free SVG with
// pointer-drag (rotate around it), wheel, and keyboard. Two modes:
//   'arc'   — a 270° sweep mapping [min,max] (the numeric parameters)
//   'angle' — a full 360° compass whose indicator is a direction (the light)
// The studio is a standalone vanilla page, so this is hand-rolled (no shadcn).

const NS = 'http://www.w3.org/2000/svg';
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface KnobOptions {
	label: string;
	min: number;
	max: number;
	step: number;
	value: number;
	mode?: 'arc' | 'angle';
	format?: (v: number) => string;
	/** Live, on every change during a drag/wheel/key. */
	onInput?: (v: number) => void;
	/** End of an interaction (pointerup, or debounced after wheel/key). */
	onCommit?: (v: number) => void;
}

const CX = 50;
const CY = 50;
const R = 33;
const ARC_START = -135; // degrees, clockwise from 12 o'clock
const ARC_SWEEP = 270;

// θ measured clockwise from the top → SVG coordinates.
function polar(theta: number): [number, number] {
	const a = (theta * Math.PI) / 180;
	return [CX + R * Math.sin(a), CY - R * Math.cos(a)];
}

function arc(t0: number, t1: number): string {
	const n = Math.max(1, Math.ceil(Math.abs(t1 - t0) / 3));
	let d = '';
	for (let i = 0; i <= n; i++) {
		const t = t0 + ((t1 - t0) * i) / n;
		const [x, y] = polar(t);
		d += (i === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2);
	}
	return d;
}

export class Knob {
	readonly el: HTMLDivElement;
	private _value: number;
	private readonly mode: 'arc' | 'angle';
	private readonly min: number;
	private max: number;
	private readonly step: number;
	private readonly format: (v: number) => string;
	private readonly onInput?: (v: number) => void;
	private readonly onCommit?: (v: number) => void;
	private svg!: SVGSVGElement;
	private fill!: SVGPathElement;
	private dot!: SVGCircleElement;
	private valueEl!: HTMLDivElement;
	private commitTimer = 0;

	constructor(o: KnobOptions) {
		this.mode = o.mode ?? 'arc';
		this.min = o.min;
		this.max = o.max;
		this.step = o.step;
		this.format = o.format ?? ((v) => String(v));
		this.onInput = o.onInput;
		this.onCommit = o.onCommit;
		this._value = o.value;

		this.el = document.createElement('div');
		this.el.className = 'knob';
		const label = document.createElement('div');
		label.className = 'knob-label';
		label.textContent = o.label;
		this.el.append(label, this.build(o.label));
		this.valueEl = document.createElement('div');
		this.valueEl.className = 'knob-value';
		this.el.append(this.valueEl);
		this.render();
		this.wire();
	}

	get value(): number {
		return this._value;
	}

	setValue(v: number, fire = false): void {
		const nv = this.quantize(v);
		const changed = nv !== this._value;
		this._value = nv;
		this.render();
		if (fire && changed) this.onInput?.(nv);
	}

	/** Change the upper bound (arc mode), re-clamping the value. Returns true if the
	 *  value had to move (e.g. the cap dropped below the current preview age). */
	setMax(max: number): boolean {
		this.max = Math.max(this.min, max);
		this.svg.setAttribute('aria-valuemax', String(this.max));
		if (this._value > this.max) {
			this.setValue(this.max);
			return true;
		}
		this.render();
		return false;
	}

	private quantize(v: number): number {
		if (this.mode === 'angle') {
			const a = Math.round(v / this.step) * this.step;
			return ((a % 360) + 360) % 360;
		}
		const snapped = Math.round((v - this.min) / this.step) * this.step + this.min;
		return clamp(Number(snapped.toFixed(6)), this.min, this.max);
	}

	private angleOf(v: number): number {
		if (this.mode === 'angle') return v;
		return ARC_START + ((v - this.min) / (this.max - this.min)) * ARC_SWEEP;
	}

	private build(labelText: string): SVGSVGElement {
		const svg = document.createElementNS(NS, 'svg');
		svg.setAttribute('viewBox', '0 0 100 100');
		svg.setAttribute('role', 'slider');
		svg.setAttribute('tabindex', '0');
		svg.setAttribute('aria-label', labelText);
		svg.setAttribute('aria-valuemin', String(this.mode === 'angle' ? 0 : this.min));
		svg.setAttribute('aria-valuemax', String(this.mode === 'angle' ? 360 : this.max));

		if (this.mode === 'angle') {
			const ring = document.createElementNS(NS, 'circle');
			ring.setAttribute('class', 'knob-ring');
			ring.setAttribute('cx', String(CX));
			ring.setAttribute('cy', String(CY));
			ring.setAttribute('r', String(R));
			svg.append(ring);
		} else {
			const track = document.createElementNS(NS, 'path');
			track.setAttribute('class', 'knob-ring');
			track.setAttribute('d', arc(ARC_START, ARC_START + ARC_SWEEP));
			svg.append(track);
		}

		this.fill = document.createElementNS(NS, 'path');
		this.fill.setAttribute('class', this.mode === 'angle' ? 'knob-fill knob-ray' : 'knob-fill');
		this.dot = document.createElementNS(NS, 'circle');
		this.dot.setAttribute('class', 'knob-dot');
		this.dot.setAttribute('r', '7');
		svg.append(this.fill, this.dot);
		this.svg = svg;
		return svg;
	}

	private render(): void {
		const theta = this.angleOf(this._value);
		const [dx, dy] = polar(theta);
		this.dot.setAttribute('cx', dx.toFixed(2));
		this.dot.setAttribute('cy', dy.toFixed(2));
		this.fill.setAttribute(
			'd',
			this.mode === 'angle'
				? `M${CX} ${CY}L${dx.toFixed(2)} ${dy.toFixed(2)}`
				: arc(ARC_START, theta)
		);
		const text = this.format(this._value);
		this.valueEl.textContent = text;
		this.svg.setAttribute('aria-valuenow', String(this._value));
		this.svg.setAttribute('aria-valuetext', text);
	}

	private pointerValue(e: PointerEvent): number {
		const r = this.svg.getBoundingClientRect();
		const cx = r.left + r.width / 2;
		const cy = r.top + r.height / 2;
		// θ clockwise from top, in [-180, 180].
		const theta = (Math.atan2(e.clientX - cx, -(e.clientY - cy)) * 180) / Math.PI;
		if (this.mode === 'angle') return ((theta % 360) + 360) % 360;
		const f = clamp((theta - ARC_START) / ARC_SWEEP, 0, 1);
		return this.min + f * (this.max - this.min);
	}

	private commitSoon(): void {
		clearTimeout(this.commitTimer);
		this.commitTimer = window.setTimeout(() => this.onCommit?.(this._value), 220);
	}

	private wire(): void {
		const svg = this.svg;
		let dragging = false;
		const onMove = (e: PointerEvent) => {
			if (dragging) this.setValue(this.pointerValue(e), true);
		};
		const onUp = () => {
			if (!dragging) return;
			dragging = false;
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			this.onCommit?.(this._value);
		};
		svg.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			svg.focus();
			dragging = true;
			this.setValue(this.pointerValue(e), true);
			window.addEventListener('pointermove', onMove);
			window.addEventListener('pointerup', onUp);
		});
		svg.addEventListener(
			'wheel',
			(e) => {
				e.preventDefault();
				this.setValue(this._value + (e.deltaY < 0 ? 1 : -1) * this.step, true);
				this.commitSoon();
			},
			{ passive: false }
		);
		svg.addEventListener('keydown', (e) => {
			let d: number;
			if (e.key === 'ArrowUp' || e.key === 'ArrowRight') d = 1;
			else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') d = -1;
			else if (e.key === 'Home') {
				e.preventDefault();
				this.setValue(this.mode === 'angle' ? 0 : this.min, true);
				this.onCommit?.(this._value);
				return;
			} else if (e.key === 'End') {
				e.preventDefault();
				this.setValue(this.mode === 'angle' ? 359 : this.max, true);
				this.onCommit?.(this._value);
				return;
			} else return;
			e.preventDefault();
			this.setValue(this._value + d * this.step, true);
			this.commitSoon();
		});
	}
}
