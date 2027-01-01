// ============================================================
// AUDIO — fully procedural WebAudio: no samples, everything is
// synthesis + noise buffers (browser-asset-free constraint turned
// into a technique note #T4).
// Research applied:
//  - BotW sound design interviews (Yokota): sparse musical cues,
//    silence is the default; piano/guitar plinks on discovery.
//  - For Honor / fighting games: combat SFX layered impact =
//    transient click + body tone + noise tail; parry gets a bright
//    inharmonic bell so it reads instantly vs normal hit.
//  - RDR2 ambience: bed loops (wind, birds day / crickets night)
//    gated by weather & time-of-day, ducked under music stingers.
// Architecture: one AudioContext, master -> comp -> destination.
// Buses: sfx, amb, music. All nodes pooled/recreated cheaply.
// ============================================================

class Sound {
  constructor(emitter) {
    this.emitter = emitter;
    this.ctx = null;
    this.enabled = true;
    this._ambStarted = false;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    this.ctx = new AC();
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.9;
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -14; this.comp.ratio.value = 5; this.comp.attack.value = 0.003; this.comp.release.value = 0.18;
    this.master.connect(this.comp); this.comp.connect(c.destination);
    this.busSfx = c.createGain(); this.busSfx.gain.value = 0.85; this.busSfx.connect(this.master);
    this.busAmb = c.createGain(); this.busAmb.gain.value = 0.5; this.busAmb.connect(this.master);
    this.busMusic = c.createGain(); this.busMusic.gain.value = 0.6; this.busMusic.connect(this.master);

    // pink-ish noise buffer reused everywhere
    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.0555179; b1 = 0.985 * b1 + w * 0.0750759; b2 = 0.95 * b2 + w * 0.153852;
      d[i] = (b0 + b1 + b2) * 0.5;
    }
    this._startAmbientBeds();
    this._wireEvents();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  _noise(dur, { gain = 0.5, freq = 1000, q = 1, type = 'lowpass', attack = 0.002, curve = 'exp' } = {}) {
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    else g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(f); f.connect(g); g.connect(this.busSfx);
    src.start(t); src.stop(t + dur + 0.05);
    return { g, f };
  }

  _tone(freq, dur, { type = 'sine', gain = 0.3, glide = 0, attack = 0.001, bus = null, detune = 0 } = {}) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus || this.busSfx);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  // ---------- named SFX ----------
  footstep(surface) {
    if (!this.ctx) return;
    if (surface === 'water') { this._noise(0.18, { gain: 0.16, freq: 900, type: 'bandpass', q: 0.8 }); this._tone(180, 0.12, { type: 'sine', gain: 0.06, glide: 0.6 }); return; }
    const soft = surface === 'forest' || surface === 'meadow';
    this._noise(soft ? 0.09 : 0.07, { gain: soft ? 0.10 : 0.13, freq: soft ? 2400 : 1200, q: soft ? 0.7 : 1.4, type: 'bandpass' });
    if (!soft) this._tone(95, 0.06, { type: 'triangle', gain: 0.09 });
  }
  jump() { this._noise(0.12, { gain: 0.12, freq: 700 }); this._tone(240, 0.14, { type: 'sine', gain: 0.10, glide: 1.6 }); }
  land(power) {
    this._noise(0.16 + power * 0.2, { gain: 0.12 + power * 0.3, freq: 320 });
    this._tone(70, 0.16, { type: 'sine', gain: 0.25 + power * 0.3, glide: 0.55 });
  }
  roll() { this._noise(0.4, { gain: 0.10, freq: 500, type: 'bandpass', q: 0.5 }); }
  swing(chain) {
    const base = [1500, 1750, 1250][chain - 1] || 1500;
    this._noise(0.14, { gain: 0.16, freq: base, type: 'bandpass', q: 1.2 });
    this._tone(base * 0.5, 0.1, { type: 'triangle', gain: 0.05, glide: 0.7 });
  }
  hit() { // blade on flesh/bone
    this._noise(0.1, { gain: 0.3, freq: 2600, type: 'highpass' });
    this._tone(190, 0.12, { type: 'square', gain: 0.12, glide: 0.5 });
    this._tone(76, 0.16, { type: 'sine', gain: 0.3, glide: 0.6 });
  }
  parry() { // bright inharmonic bell — must read instantly (For Honor lesson)
    const c = this.ctx; if (!c) return;
    [1860, 2790, 4180].forEach((f, i) => this._tone(f, 0.5 - i * 0.1, { type: 'sine', gain: 0.16 - i * 0.04 }));
    this._noise(0.06, { gain: 0.25, freq: 5200, type: 'highpass' });
    this._tone(620, 0.2, { type: 'triangle', gain: 0.1, glide: 0.8 });
  }
  enemyDie() {
    this._tone(300, 0.5, { type: 'sawtooth', gain: 0.10, glide: 0.25 });
    this._noise(0.5, { gain: 0.12, freq: 800, type: 'lowpass' });
  }
  windup(archer) {
    if (archer) { this._tone(500, 0.3, { type: 'sine', gain: 0.05, glide: 1.4 }); this._noise(0.3, { gain: 0.05, freq: 1800, type: 'bandpass', q: 2 }); }
    else this._tone(140, 0.35, { type: 'sawtooth', gain: 0.07, glide: 1.5 });
  }
  bowShot() { this._noise(0.12, { gain: 0.18, freq: 3000, type: 'bandpass', q: 1.5 }); this._tone(900, 0.08, { type: 'triangle', gain: 0.05, glide: 0.5 }); }
  arrowHit() { this._tone(220, 0.1, { type: 'square', gain: 0.1, glide: 0.4 }); this._noise(0.08, { gain: 0.15, freq: 1500 }); }
  hurtPlayer() {
    this._tone(150, 0.3, { type: 'sawtooth', gain: 0.2, glide: 0.4 });
    this._noise(0.2, { gain: 0.2, freq: 600 });
  }
  shrineChime() { // pentatonic rising arpeggio (BotW discovery motif, our own tuning)
    if (!this.ctx) return;
    const scale = [392, 494, 587, 784]; // G4 B4 D5 G5
    scale.forEach((f, i) => setTimeout(() => {
      this._tone(f, 1.4, { type: 'sine', gain: 0.12, bus: this.busMusic });
      this._tone(f * 2, 0.9, { type: 'sine', gain: 0.03, bus: this.busMusic });
    }, i * 130));
  }
  puzzlePop() { this._tone(660, 0.25, { type: 'triangle', gain: 0.14, glide: 1.5 }); this._noise(0.1, { gain: 0.08, freq: 2500, type: 'bandpass', q: 2 }); }
  ability() { [523, 659, 880, 1047].forEach((f, i) => setTimeout(() => this._tone(f, 1.6, { type: 'sine', gain: 0.10, bus: this.busMusic }), i * 110)); }
  mountWhicker() {
    this._tone(420, 0.5, { type: 'sawtooth', gain: 0.08, glide: 1.5 });
    setTimeout(() => this._tone(360, 0.35, { type: 'sawtooth', gain: 0.06, glide: 0.7 }), 180);
  }
  hoof(hard) { this._tone(hard ? 62 : 74, 0.07, { type: 'triangle', gain: hard ? 0.16 : 0.08 }); this._noise(0.05, { gain: hard ? 0.08 : 0.04, freq: 900 }); }
  splash(big) { this._noise(big ? 0.5 : 0.25, { gain: big ? 0.35 : 0.16, freq: big ? 900 : 1400, type: 'lowpass' }); if (big) this._tone(90, 0.3, { type: 'sine', gain: 0.2, glide: 0.5 }); }
  shockwave() { this._tone(48, 0.7, { type: 'sine', gain: 0.5, glide: 0.4 }); this._noise(0.5, { gain: 0.3, freq: 250 }); }
  colossusGroan() { this._tone(55, 1.6, { type: 'sawtooth', gain: 0.12, glide: 1.3 }); this._noise(1.4, { gain: 0.10, freq: 200 }); }
  thunder(near) {
    const g = this._noise(2.2 + Math.random(), { gain: near ? 0.5 : 0.22, freq: near ? 400 : 180 });
    g.f.frequency.exponentialRampToValueAtTime(60, this.ctx.currentTime + 2);
  }
  uiClick() { this._tone(880, 0.08, { type: 'sine', gain: 0.08 }); }
  death() { this._tone(220, 1.8, { type: 'sine', gain: 0.15, glide: 0.25 }); this._noise(1.2, { gain: 0.12, freq: 300 }); }

  // ---------- ambient beds (always-on, param-driven) ----------
  _startAmbientBeds() {
    if (this._ambStarted) return; this._ambStarted = true;
    const c = this.ctx, t = c.currentTime;
    // WIND: looping noise through swept lowpass+bandpass
    const wsrc = c.createBufferSource(); wsrc.buffer = this.noiseBuf; wsrc.loop = true;
    const wlp = c.createBiquadFilter(); wlp.type = 'lowpass'; wlp.frequency.value = 400;
    const wbp = c.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 700; wbp.Q.value = 0.4;
    const wg = c.createGain(); wg.gain.value = 0.05;
    wsrc.connect(wlp); wlp.connect(wbp); wbp.connect(wg); wg.connect(this.busAmb);
    wsrc.start(t);
    this._wind = { lp: wlp, bp: wbp, g: wg };
    // slow LFO on wind band
    const lfo = c.createOscillator(); lfo.frequency.value = 0.09;
    const lfoG = c.createGain(); lfoG.gain.value = 260;
    lfo.connect(lfoG); lfoG.connect(wbp.frequency); lfo.start(t);
    // RAIN bed (gain-gated)
    const rsrc = c.createBufferSource(); rsrc.buffer = this.noiseBuf; rsrc.loop = true;
    const rhp = c.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 1200;
    const rg = c.createGain(); rg.gain.value = 0;
    rsrc.connect(rhp); rhp.connect(rg); rg.connect(this.busAmb); rsrc.start(t);
    this._rain = { g: rg };
    // BIRDS (day) / CRICKETS (night): scheduled chirps via timer, cheap
    this._birdTimer = 0; this._cricketGain = 0;
  }

  _chirp() {
    const f0 = 2200 + Math.random() * 1800;
    this._tone(f0, 0.09, { type: 'sine', gain: 0.05, glide: 1.3 + Math.random() * 0.6, bus: this.busAmb });
    setTimeout(() => this._tone(f0 * 1.2, 0.07, { type: 'sine', gain: 0.035, glide: 0.8, bus: this.busAmb }), 110);
  }
  _cricket() {
    const f = 4300 + Math.random() * 400;
    const c = this.ctx, t = c.currentTime;
    for (let i = 0; i < 4; i++) {
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f;
      const g = c.createGain(); const st = t + i * 0.05;
      g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(this._cricketGain * 0.02, st + 0.01);
      g.gain.linearRampToValueAtTime(0, st + 0.03);
      o.connect(g); g.connect(this.busAmb); o.start(st); o.stop(st + 0.05);
    }
  }

  // per-frame parameter update from game state
  update(dt, player, weather, nightMix, stormDist) {
    if (!this.ctx || !this.enabled) return;
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const w = this._wind;
    if (w) {
      const target = 0.03 + weather.storm * 0.16 + Math.min(speed, 8) * 0.004;
      w.g.gain.value += (target - w.g.gain.value) * Math.min(1, dt * 3);
      w.lp.frequency.value = 300 + weather.storm * 900 + speed * 30;
    }
    this._rain.g.gain.value += ((weather.storm > 0.4 ? (weather.storm - 0.4) * 0.5 : 0) - this._rain.g.gain.value) * Math.min(1, dt * 2);
    // wildlife ambience
    this._ambT = (this._ambT || 0) + dt;
    if (nightMix < 0.4 && this._ambT > 2.5 + Math.random() * 4) { this._ambT = 0; this._chirp(); }
    this._cricketGain = nightMix;
    if (nightMix > 0.5 && Math.random() < dt * 1.4) this._cricket();
  }

  _wireEvents() {
    const E = this.emitter;
    E.on('footstep', (d) => this.footstep(d.surface));
    E.on('jumped', () => this.jump());
    E.on('rolled', () => this.roll());
    E.on('swing', (d) => this.swing(d.chain));
    E.on('hitConfirm', () => this.hit());
    E.on('perfectParry', () => this.parry());
    E.on('enemyKilled', () => this.enemyDie());
    E.on('enemyWindup', (d) => this.windup(d.archer));
    E.on('arrowLoosed', () => this.bowShot());
    E.on('arrowHitPlayer', () => this.arrowHit());
    E.on('playerHurt', () => this.hurtPlayer());
    E.on('shrineActivated', () => this.shrineChime());
    E.on('puzzleSolved', () => this.puzzlePop());
    E.on('abilityGained', () => this.ability());
    E.on('heartGained', () => this.shrineChime());
    E.on('horseTamed', () => this.mountWhicker());
    E.on('horseMounted', () => this.mountWhicker());
    E.on('hoofbeat', (d) => this.hoof(d.hard));
    E.on('splash', (d) => this.splash(d.big));
    E.on('landed', (d) => this.land(d.strength));
    E.on('shockwave', () => this.shockwave());
    E.on('colossusWoke', () => this.colossusGroan());
    E.on('playerDied', () => this.death());
    E.on('lightning', (d) => this.thunder(d.near));
  }
}
