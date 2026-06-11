// The sky that carries the whole page: one fullscreen shader plane whose
// uniforms are driven by scroll. uDay ∈ [0,1] sweeps 05:00 → 23:00 — palette,
// sun arc, stars and rain all derive from it. Deliberately maximalist; this
// site does not care about its bundle.
import * as THREE from 'three';

const VERT = /* glsl */ `
void main() {
	gl_Position = vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec2 uRes;
uniform float uDay;   // 0 dawn → 1 night
uniform float uRain;  // rain intensity for the storm beat
uniform float uTime;  // seconds, for twinkle + rainfall

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec3 skyAt(float t, float y) {
	vec3 dawnT  = vec3(0.16, 0.13, 0.24); vec3 dawnB  = vec3(0.99, 0.62, 0.42);
	vec3 mornT  = vec3(0.52, 0.71, 0.93); vec3 mornB  = vec3(0.99, 0.93, 0.82);
	vec3 noonT  = vec3(0.58, 0.78, 0.97); vec3 noonB  = vec3(1.00, 0.97, 0.90);
	vec3 goldT  = vec3(0.50, 0.38, 0.62); vec3 goldB  = vec3(1.00, 0.70, 0.38);
	vec3 duskT  = vec3(0.20, 0.14, 0.36); vec3 duskB  = vec3(0.82, 0.42, 0.50);
	vec3 nightT = vec3(0.045, 0.05, 0.11); vec3 nightB = vec3(0.10, 0.10, 0.20);
	vec3 top; vec3 bot;
	if (t < 0.18)      { float k = smoothstep(0.00, 0.18, t); top = mix(dawnT, mornT, k); bot = mix(dawnB, mornB, k); }
	else if (t < 0.45) { float k = smoothstep(0.18, 0.45, t); top = mix(mornT, noonT, k); bot = mix(mornB, noonB, k); }
	else if (t < 0.62) { float k = smoothstep(0.45, 0.62, t); top = mix(noonT, goldT, k); bot = mix(noonB, goldB, k); }
	else if (t < 0.80) { float k = smoothstep(0.62, 0.80, t); top = mix(goldT, duskT, k); bot = mix(goldB, duskB, k); }
	else               { float k = smoothstep(0.80, 1.00, t); top = mix(duskT, nightT, k); bot = mix(duskB, nightB, k); }
	return mix(bot, top, y);
}

void main() {
	vec2 uv = gl_FragCoord.xy / uRes;
	float aspect = uRes.x / uRes.y;
	vec3 col = skyAt(uDay, uv.y);

	// Sun: rises, arcs, melts into the horizon at dusk.
	float arc = clamp((uDay - 0.02) / 0.82, 0.0, 1.0);
	vec2 sun = vec2(mix(0.12, 0.88, arc), 0.16 + 0.6 * sin(3.14159 * arc));
	vec2 d = (uv - sun) * vec2(aspect, 1.0);
	float core = exp(-dot(d, d) * 90.0);
	float glow = exp(-dot(d, d) * 7.0);
	vec3 sunCol = mix(vec3(1.0, 0.72, 0.45), vec3(1.0, 0.95, 0.8), smoothstep(0.08, 0.45, uDay));
	float daylight = 1.0 - smoothstep(0.78, 0.93, uDay);
	col += (core * 0.95 + glow * 0.4) * sunCol * daylight * (1.0 - uRain * 0.6);

	// Rain dims the world and streaks it.
	col = mix(col, col * vec3(0.62, 0.68, 0.78), uRain * 0.55);
	if (uRain > 0.001) {
		float lane = floor(uv.x * aspect * 60.0);
		float speed = 1.6 + hash(vec2(lane, 1.0)) * 0.8;
		float phase = fract(uv.y * 1.4 + uTime * speed * 0.45 + hash(vec2(lane, 7.0)));
		float inLane = smoothstep(0.45, 0.0, abs(fract(uv.x * aspect * 60.0) - 0.5));
		float streak = inLane * smoothstep(0.0, 0.18, phase) * smoothstep(0.42, 0.18, phase);
		col = mix(col, vec3(0.62, 0.70, 0.84), streak * uRain * 0.5 * step(0.35, hash(vec2(lane, 3.0))));
	}

	// Stars wake up after dusk; they twinkle slowly.
	float night = smoothstep(0.80, 0.93, uDay);
	if (night > 0.0) {
		vec2 cell = floor(uv * uRes / 3.0);
		float star = step(0.998, hash(cell));
		float tw = 0.45 + 0.55 * sin(uTime * 1.6 + hash(cell.yx) * 6.2831);
		col += vec3(0.85, 0.88, 1.0) * star * tw * night * smoothstep(0.25, 0.9, uv.y);
	}

	// Vignette + film grain.
	float vig = smoothstep(1.3, 0.42, length(uv - 0.5));
	col *= mix(0.9, 1.0, vig);
	col += (hash(uv * uRes + fract(uTime) * 61.7) - 0.5) * 0.028;

	gl_FragColor = vec4(col, 1.0);
}`;

export interface DayScene {
	setDay(v: number): void;
	setRain(v: number): void;
	dispose(): void;
}

export function createScene(canvas: HTMLCanvasElement): DayScene {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));

	const scene = new THREE.Scene();
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	const uniforms = {
		uRes: { value: new THREE.Vector2(1, 1) },
		uDay: { value: 0 },
		uRain: { value: 0 },
		uTime: { value: 0 }
	};
	const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms });
	scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

	const resize = () => {
		const w = window.innerWidth;
		const h = window.innerHeight;
		renderer.setSize(w, h, false);
		uniforms.uRes.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
	};
	resize();
	window.addEventListener('resize', resize);

	const clock = new THREE.Clock();
	renderer.setAnimationLoop(() => {
		uniforms.uTime.value = clock.getElapsedTime();
		renderer.render(scene, camera);
	});

	return {
		setDay(v) {
			uniforms.uDay.value = v;
		},
		setRain(v) {
			uniforms.uRain.value = v;
		},
		dispose() {
			renderer.setAnimationLoop(null);
			window.removeEventListener('resize', resize);
			mat.dispose();
			renderer.dispose();
		}
	};
}
