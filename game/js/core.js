// ============ Core utilities: seeded RNG, math, easing, events ============
const MATH = {
  clamp: (v, a, b) => v < a ? a : v > b ? b : v,
  lerp: (a, b, t) => a + (b - a) * t,
  // frame-rate independent exponential smoothing
  damp: (a, b, lambda, dt) => MATH.lerp(a, b, 1 - Math.exp(-lambda * dt)),
  smoothstep: (e0, e1, x) => { const t = MATH.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); },
  // shortest-angle interpolation
  angLerp(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; },
  angDiff(a, b) { let d = ((b - a + Math.PI) % (Math.PI * 2)); if (d < 0) d += Math.PI * 2; return d - Math.PI; },
  rand: Math.random,
};

// Mulberry32 seeded RNG — deterministic world gen across sessions
function makeRNG(seed) {
  let s = seed >>> 0;
  const f = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (a, b) => a + f() * (b - a);
  f.int = (a, b) => Math.floor(f.range(a, b + 1));
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.chance = (p) => f() < p;
  return f;
}

// ---- global sim clocks ----
// `hitStop` is declared in fx.js; these are read/written by the main loop.
// Using window props avoids temporal-dead-zone issues across classic scripts.
window.SIM = { scale: 1, rawDt: 1 / 60 };

// Classic Perlin noise (seeded permutation)
class Perlin {
  constructor(seed = 1337) {
    const rng = makeRNG(seed);
    this.p = new Uint8Array(512);
    const perm = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
  }
  fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  grad(h, x, y) {
    switch (h & 7) {
      case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
      case 4: return x; case 5: return -x; case 6: return y; default: return -y;
    }
  }
  noise2(x, y) {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
    x -= Math.floor(x); y -= Math.floor(y);
    const u = this.fade(x), v = this.fade(y), p = this.p;
    const A = p[X] + Y, B = p[X + 1] + Y;
    return MATH.lerp(
      MATH.lerp(this.grad(p[A], x, y), this.grad(p[B], x - 1, y), u),
      MATH.lerp(this.grad(p[A + 1], x, y - 1), this.grad(p[B + 1], x - 1, y - 1), u), v);
  }
  fbm(x, y, oct = 4, lac = 2, gain = 0.5) {
    let a = 1, f = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) { sum += a * this.noise2(x * f, y * f); norm += a; a *= gain; f *= lac; }
    return sum / norm;
  }
}

// Simple event emitter for decoupled systems (gameplay -> ui/fx/audio)
class Emitter {
  constructor() { this.map = {}; }
  on(ev, fn) { (this.map[ev] ||= []).push(fn); return () => this.off(ev, fn); }
  off(ev, fn) { const l = this.map[ev]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
  emit(ev, data) { const l = this.map[ev]; if (l) for (const fn of l.slice()) fn(data); }
}

// Spring damper (RDR2-style secondary motion driver)
class Spring {
  constructor(stiffness = 90, damping = 12) { this.k = stiffness; this.d = damping; this.value = 0; this.vel = 0; }
  update(target, dt) {
    const a = (target - this.value) * this.k - this.vel * this.d;
    this.vel += a * dt; this.value += this.vel * dt;
    return this.value;
  }
  impulse(v) { this.vel += v; }
}
