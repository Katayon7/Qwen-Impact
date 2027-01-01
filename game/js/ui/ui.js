// ============================================================
// UI — DOM "field-journal" HUD + procedural minimap.
// Research applied:
//  - BotW/Split Universe UI talk: diegetic-ish minimal HUD, info
//    chips live near screen corners so the center stays world.
//  - Dead Cells / Hades: toasts are short uppercase "discovery"
//    lines with a single accent hue; no boxes-within-boxes.
//  - Minecraft/BotW compass hybrid: we use a *strip* compass for
//    bearings + a small painterly minimap for topology (drawn once
//    from the terrain heightfield into an offscreen canvas — zero
//    asset pipeline, palette-locked colors).
// All elements come from PAL.bank — see color-bank doc §UI.
// ============================================================

class GameUI {
  constructor(emitter, game) {
    this.game = game;
    this.emitter = emitter;
    this.el = {};
    this._toasts = [];
    this._promptText = null;
    this._disturb = 0;
    this._mapDirty = true;
    this._build();
    this._wireEvents();
  }

  _build() {
    const root = document.createElement('div');
    root.className = 'hud';
    root.innerHTML = `
      <svg width="0" height="0" style="position:absolute"><defs>
        <linearGradient id="shardGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#e0b357"/><stop offset="1" stop-color="#c0453a"/>
        </linearGradient>
        <path id="heartPath" d="M8.5 15 C3 10.6 0.8 7.6 0.8 4.9 C0.8 2.4 2.7 0.8 4.7 0.8 C6.2 0.8 7.6 1.7 8.5 3.2 C9.4 1.7 10.8 0.8 12.3 0.8 C14.3 0.8 16.2 2.4 16.2 4.9 C16.2 7.6 14 10.6 8.5 15 Z"/>
      </defs></svg>

      <div id="vitals" class="chip">
        <div id="hearts"></div>
        <div id="staminaLabelRow"><span class="label">Stamina</span><span class="label" id="stamPct"></span></div>
        <div id="staminaWrap"><div id="staminaBar"></div></div>
      </div>

      <div id="objective" class="chip"><span class="rune">◈</span> <span id="objText">Find shelter before dark</span></div>
      <div id="compass"></div>

      <div id="navbox" class="chip">
        <canvas id="minimap" width="256" height="256"></canvas>
        <div id="clockRow"><span id="clockText">--:--</span><span id="weatherText">clear</span></div>
      </div>
      <div id="disturb" class="chip">
        <span class="label">Unrest</span>
        <span class="pip"></span><span class="pip"></span><span class="pip"></span><span class="pip"></span>
      </div>

      <div id="runes">
        <div class="runeChip chip" id="runeGlide">⟁<small>Glide</small></div>
        <div class="runeChip chip" id="runeUpdraft">≋<small>Updraft</small></div>
        <div class="runeChip chip" id="runeBond">♞<small>Bond</small></div>
      </div>

      <div id="prompt" class="chip"></div>
      <div id="toasts"></div>
      <div id="fps"></div>
      <div id="hurtFlash"></div>

      <div id="death"><div class="msg">YOU HAVE FALLEN</div></div>

      <div id="pause">
        <h2>PAUSED</h2>
        <div class="col">
          <div><b>W A S D</b> move · <b>Shift</b> sprint / updraft</div>
          <div><b>Space</b> jump · glide (airborne) · wall jump</div>
          <div><b>Left Mouse</b> attack chain · <b>Right Mouse</b> parry</div>
          <div><b>Tab</b> lock-on · <b>G</b> roll · <b>E</b> interact</div>
          <div><b>F</b> mount / dismount · <b>C</b> dive · <b>M</b> map</div>
          <div><b>Esc</b> pause · <b>F3</b> perf readout</div>
        </div>
        <div class="foot">click resume to return</div>
      </div>

      <div id="title">
        <h1>EMBERHOLLOW</h1>
        <div class="sub">a wind-worn isle</div>
        <div class="rule"></div>
        <button id="startBtn">Begin Expedition</button>
        <div class="hint">mouse & keyboard or gamepad</div>
        <div class="keys">
          <span><b>WASD</b> move</span><span><b>SPACE</b> jump/glide</span><span><b>LMB</b> strike</span><span><b>RMB</b> parry</span>
          <span><b>SHIFT</b> sprint</span><span><b>G</b> roll</span><span><b>E</b> interact</span><span><b>F</b> mount</span>
        </div>
      </div>`;
    document.body.appendChild(root);

    const $ = (id) => root.querySelector('#' + id);
    ['vitals','hearts','staminaBar','stamPct','objective','objText','compass','navbox','minimap',
     'clockText','weatherText','disturb','prompt','toasts','death','pause','title','startBtn',
     'runeGlide','runeUpdraft','runeBond','fps','hurtFlash'].forEach(id => this.el[id] = $(id));

    this.mapCtx = this.el.minimap.getContext('2d');
    this._baseMap = document.createElement('canvas');
    this._baseMap.width = this._baseMap.height = 256;

    // hearts pool
    this._heartEls = [];
    for (let i = 0; i < 12; i++) {
      const h = document.createElement('div');
      h.className = 'heart';
      h.innerHTML = `<svg viewBox="0 0 17 16"><use href="#heartPath" class="fill"/></svg>`;
      this.el.hearts.appendChild(h);
      this._heartEls.push(h);
    }
  }

  // ---------- static base map painted from the analytic heightfield ----------
  buildBaseMap(terrain) {
    const c = this._baseMap.getContext('2d');
    const N = 256, span = terrain.size; // world -span/2..span/2 -> 0..N px
    const img = c.createImageData(N, N);
    const B = PAL.bank;
    const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    const colSand = hex(B.sandPale), colGrass = hex(B.grassMid), colDeep = hex(B.grassDeep),
          colRock = hex(B.rockCool), colDry = hex(B.grassDry), colWater = hex(B.waterDeep),
          colShoal = hex(B.waterShallow), colSnow = hex(0xcfd6dd);
    for (let py = 0; py < N; py++) {
      for (let px = 0; px < N; px++) {
        const x = (px / N - 0.5) * span, z = (py / N - 0.5) * span;
        const h = terrain.height(x, z);
        let col;
        if (h < -1.5) col = colWater;
        else if (h < 0.35) col = colShoal;
        else if (h < 2.2) col = colSand;
        else {
          const slope = terrain.slopeAt(x, z);
          const biome = terrain.biome(x, z);
          if (slope > 0.55) col = colRock;
          else if (h > 40) col = colSnow;
          else if (biome === 'forest') col = colDeep;
          else if (biome === 'drymeadow') col = colDry;
          else col = colGrass;
          // cheap hillshade from gradient
          const hx = terrain.height(x + 2, z) - terrain.height(x - 2, z);
          const hz = terrain.height(x, z + 2) - terrain.height(x, z - 2);
          const shade = 1 + Math.max(-0.45, Math.min(0.4, (hx + hz) * 0.02));
          col = [col[0] * shade | 0, col[1] * shade | 0, col[2] * shade | 0];
        }
        const i = (py * N + px) * 4;
        img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    this._mapDirty = false;
  }

  _drawMap(player, pois, enemies, horse) {
    const ctx = this.mapCtx, N = 256, R = 64; // show ~R*2 world units around player... zoom out: whole island scale
    const span = (this.game.world && this.game.world.terrain.size) || 480;
    ctx.clearRect(0, 0, N, N);
    ctx.save();
    // circular clip
    ctx.beginPath(); ctx.arc(N / 2, N / 2, N / 2 - 2, 0, 7); ctx.clip();
    ctx.drawImage(this._baseMap, 0, 0);
    // POI pins
    const w2p = (x, z) => [(x / span + 0.5) * N, (z / span + 0.5) * N];
    for (const p of pois.points) {
      const [px, py] = w2p(p.pos.x, p.pos.z);
      const major = p.type === 'shrine-major';
      ctx.fillStyle = p.type === 'boss' ? '#c0453a' : p.type.startsWith('shrine') ? '#4fd8cf' : '#e0b357';
      ctx.beginPath();
      if (major) { ctx.moveTo(px, py - 6); ctx.lineTo(px + 5, py + 4); ctx.lineTo(px - 5, py + 4); }
      else { ctx.arc(px, py, 3, 0, 7); }
      ctx.fill();
    }
    // enemies (aggroed only — knowledge is a reward, ER rule: unseen = unmapped)
    ctx.fillStyle = 'rgba(192,69,58,.9)';
    for (const e of enemies) {
      if (e.dead || !e.aggro) continue;
      const [px, py] = w2p(e.pos.x, e.pos.z);
      ctx.beginPath(); ctx.arc(px, py, 2.4, 0, 7); ctx.fill();
    }
    if (horse && !horse.mounted) {
      const [px, py] = w2p(horse.pos.x, horse.pos.z);
      ctx.fillStyle = '#d4af6a'; ctx.beginPath(); ctx.arc(px, py, 3, 0, 7); ctx.fill();
    }
    // player arrow rotated by facing
    const [ppx, ppy] = w2p(player.pos.x, player.pos.z);
    ctx.translate(ppx, ppy); ctx.rotate(-player.facing + Math.PI);
    ctx.fillStyle = '#e9e2d0';
    ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(4.6, 6); ctx.lineTo(0, 3.4); ctx.lineTo(-4.6, 6); ctx.closePath(); ctx.fill();
    ctx.restore();
    // rim
    ctx.strokeStyle = 'rgba(212,175,106,.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(N / 2, N / 2, N / 2 - 2, 0, 7); ctx.stroke();
  }

  // ---------- per-frame ----------
  update(dt, t, game) {
    const p = game.player;
    // hearts
    for (let i = 0; i < this._heartEls.length; i++) {
      const el = this._heartEls[i];
      const show = i < p.maxHearts;
      el.style.display = show ? '' : 'none';
      if (!show) continue;
      const full = i < p.hearts;
      el.classList.toggle('empty', !full);
    }
    // stamina
    const st = MATH.clamp(p.stamina / p.maxStamina, 0, 1);
    this.el.staminaBar.style.width = (st * 100).toFixed(1) + '%';
    this.el.staminaBar.classList.toggle('low', st < 0.25);
    this.el.stamPct.textContent = st < 0.995 ? Math.round(st * 100) + '%' : '';

    // clock
    const hh = Math.floor(t * 24) % 24, mm = Math.floor(((t * 24) % 1) * 60);
    this.el.clockText.textContent = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    const ws = (game.weather && game.weather.label) || (game.weather && typeof game.weather.storm === "number" ? (game.weather.storm > 0.6 ? "Storm" : game.weather.storm > 0.25 ? "Overcast" : "Clear") : "Clear");
    this.el.weatherText.textContent = ws;

    // disturbance pips
    const dv = game.disturbance;
    this.el.disturb.classList.toggle('show', dv > 0.5);
    const pips = this.el.disturb.querySelectorAll('.pip');
    pips.forEach((el, i) => el.classList.toggle('on', dv >= i + 1));

    // ability runes
    this.el.runeGlide.classList.add('lit'); // glider innate
    this.el.runeUpdraft.classList.toggle('lit', !!p.abilities.updraft);
    this.el.runeBond.classList.toggle('lit', !!game.horse && game.horse.tamed);

    // objective text
    this.el.objText.textContent = game.objectiveText();

    // compass strip
    this._updateCompass(game);

    // minimap
    this._drawMap(p, game.world.pois, game.world.enemies, game.horse);

    // hurt flash decay
    this._hurt = Math.max(0, (this._hurt || 0) - dt * 2.5);
    this.el.hurtFlash.style.opacity = this._hurt;
  }

  _updateCompass(game) {
    const cam = game.cameraRig;
    const yawDeg = ((-cam.yaw * 180 / Math.PI) % 360 + 360) % 360; // bearing camera faces
    const el = this.el.compass;
    if (!this._compInit) {
      el.innerHTML = '';
      this._ticks = [];
      // cardinal + POI ticks repositioned each frame
      for (const c of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
        const d = document.createElement('span'); d.className = 'tick major'; d.textContent = c[0];
        el.appendChild(d); this._ticks.push({ el: d, bearing: c[1], kind: 'cardinal' });
      }
      for (const pt of game.world.pois.points) {
        const d = document.createElement('span');
        d.className = 'tick ' + (pt.type === 'boss' ? 'boss' : 'poi');
        d.textContent = pt.type.startsWith('shrine') ? '◈' : pt.type === 'village' ? '⌂' : pt.type === 'boss' ? '✖' : '▲';
        d.title = pt.name || '';
        el.appendChild(d);
        this._ticks.push({ el: d, pos: pt.pos, kind: 'poi' });
      }
      this._compInit = true;
    }
    const W = 340, FOVDEG = 120;
    for (const tk of this._ticks) {
      let bearing = tk.bearing;
      if (tk.kind === 'poi') {
        const dx = tk.pos.x - game.player.pos.x, dz = tk.pos.z - game.player.pos.z;
        bearing = ((Math.atan2(dx, -dz) * 180 / Math.PI) % 360 + 360) % 360;
      }
      let rel = ((bearing - yawDeg + 540) % 360) - 180; // -180..180
      if (rel < -FOVDEG / 2 || rel > FOVDEG / 2) { tk.el.style.display = 'none'; continue; }
      tk.el.style.display = '';
      tk.el.style.left = (0.5 + rel / FOVDEG) * W + 'px';
      tk.el.style.opacity = 1 - Math.abs(rel) / (FOVDEG * 0.62);
    }
  }

  // ---------- events ----------
  prompt(html) {
    if (html === this._promptText) return;
    this._promptText = html;
    if (html == null) { this.el.prompt.classList.remove('show'); return; }
    this.el.prompt.innerHTML = html;
    this.el.prompt.classList.add('show');
  }

  toast(text, cls = '') {
    const t = document.createElement('div');
    t.className = 'toast chip ' + cls;
    t.textContent = text;
    this.el.toasts.appendChild(t);
    setTimeout(() => t.remove(), 3300);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
  }

  heartBeat(i) { const el = this._heartEls[i]; if (el) { el.classList.remove('beat'); void el.offsetWidth; el.classList.add('beat'); } }

  showDeath(on) { this.el.death.classList.toggle('show', on); }
  showPause(on) { this.el.pause.classList.toggle('show', on); }
  hideTitle() { this.el.title.classList.add('hidden'); }
  hurtFlash(a) { this._hurt = Math.min(1, (this._hurt || 0) + a); }

  _wireEvents() {
    const E = this.emitter;
    E.on('playerHurt', ({ hearts }) => {
      this.hurtFlash(0.9);
      // shake the vitals chip slightly via transform pulse
      const v = this.el.vitals;
      v.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }], { duration: 220 });
      for (let i = hearts; i < this._heartEls.length; i++) this.heartBeat(i);
    });
    E.on('heartGained', () => this.toast('Heart container obtained', 'gold'));
    E.on('abilityGained', (d) => this.toast('Ability learned — ' + d.name, 'cyan'));
    E.on('discovered', (d) => this.toast('Discovered — ' + d.name));
    E.on('shrineActivated', (d) => this.toast(d.name + ' awakened', 'cyan'));
    E.on('puzzleSolved', (d) => this.toast(d.name + ' — seal broken', 'gold'));
    E.on('bossSlain', () => this.toast('The Hollow Sentinel falls', 'gold'));
    E.on('bossSpawned', () => this.toast('Something stirs in the ruins…', 'gold'));
    E.on('horseTamed', () => this.toast('The roan trusts you', 'gold'));
    E.on('weatherChanged', (d) => { if (d.state === 'storm') this.toast('A storm is coming'); });
    E.on('interactHint', (d) => this.prompt(d.html));
    E.on('respawn', () => this.showDeath(false));
  }
}
