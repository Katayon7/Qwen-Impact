// ============================================================
// INPUT — keyboard + mouse with pointer-lock, gamepad polling,
// and an action-binding layer so rebinds are one table edit.
// Provides: down(name), justPressed(name), justReleased(name),
// moveVec {x,y,len}, look delta accumulation per frame, wheel.
// Frame-edge semantics: main loop calls endFrame() after update.
// ============================================================
class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = {}; this.pressed = {}; this.released = {};
    this.mouse = { dx: 0, dy: 0, wheel: 0 };
    this.moveVec = { x: 0, y: 0, len: 0 };
    this.locked = false;
    this.pointerInside = false;
    this.touchLook = null; // for mobile later
    this._bindings = {
      keyw: 'forward', keys: 'back', keya: 'left', keyd: 'right',
    };
    const kd = (e) => {
      const n = e.code.toLowerCase();
      if (!this.keys[n]) this.pressed[n] = true;
      this.keys[n] = true;
      if (['space', 'tab', 'f1', 'arrowup', 'arrowdown'].includes(n)) e.preventDefault();
      if (n === 'escape' && this.locked) this.requestUnlock();
    };
    const ku = (e) => { const n = e.code.toLowerCase(); if (this.keys[n]) this.released[n] = true; this.keys[n] = false; };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', () => { this.keys = {}; });

    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked && !e.button) { this.requestLock(); return; }
      const n = e.button === 0 ? 'mouse0' : e.button === 2 ? 'mouse2' : 'mouse' + e.button;
      this.keys[n] = true; this.pressed[n] = true;
    });
    window.addEventListener('mouseup', (e) => {
      const n = e.button === 0 ? 'mouse0' : e.button === 2 ? 'mouse2' : 'mouse' + e.button;
      if (this.keys[n]) this.released[n] = true; this.keys[n] = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (this.locked) { this.mouse.dx += e.movementX || 0; this.mouse.dy += e.movementY || 0; }
    });
    window.addEventListener('wheel', (e) => { this.mouse.wheel += e.deltaY; }, { passive: true });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.onLockChange) this.onLockChange(this.locked);
    });

    // ---- gamepad ----
    this.pad = null; this._padPrev = {};
    window.addEventListener('gamepadconnected', (e) => { this.pad = e.gamepad; });
  }

  requestLock() { this.canvas.requestPointerLock && this.canvas.requestPointerLock(); }
  requestUnlock() { document.exitPointerLock && document.exitPointerLock(); }

  pollGamepad(dt) {
    if (!this.pad) return;
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = gps[this.pad.index]; if (!gp) return;
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    const dz = (v) => Math.abs(v) < 0.18 ? 0 : v;
    if (Math.hypot(ax, ay) > Math.hypot(this.moveVec.x, this.moveVec.y)) {
      this.moveVec.x = dz(ax); this.moveVec.y = -dz(ay);
    }
    const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0;
    if (Math.abs(rx) > 0.15 || Math.abs(ry) > 0.15) { this.mouse.dx += rx * 900 * dt; this.mouse.dy += ry * 700 * dt; }
    const btnMap = { 0: 'space', 1: 'mouse2', 2: 'mouse0', 3: 'shift', 5: 'g', 4: 'e', 6: 'f', 7: 'c' };
    for (const b in btnMap) {
      const down = gp.buttons[b] && gp.buttons[b].pressed;
      const n = btnMap[b];
      if (down && !this._padPrev[n]) { this.keys[n] = true; this.pressed[n] = true; }
      if (!down && this._padPrev[n]) { this.keys[n] = false; this.released[n] = true; }
      this._padPrev[n] = down;
    }
    // LT/RT analog sprint / parry
    const lt = gp.buttons[6] && gp.buttons[6].value, rt = gp.buttons[7] && gp.buttons[7].value;
    if (lt > 0.5) { this.keys.shift = true; }
    if (rt > 0.5 && !this._padPrev.rt) { this.keys.mouse2 = true; this.pressed.mouse2 = true; }
    if (rt <= 0.5 && this._padPrev.rt) { this.keys.mouse2 = false; this.released.mouse2 = true; }
    this._padPrev.rt = rt > 0.5;
  }

  // normalized move vector from WASD/arrows combined w/ gamepad (pollGamepad called before)
  readMove() {
    let x = 0, y = 0;
    if (this.down('keyw') || this.down('arrowup')) y += 1;
    if (this.down('keys') || this.down('arrowdown')) y -= 1;
    if (this.down('keya') || this.down('arrowleft')) x -= 1;
    if (this.down('keyd') || this.down('arrowright')) x += 1;
    const l = Math.hypot(x, y);
    if (l > 0.01) { this.moveVec.x = x / l * Math.min(l, 1); this.moveVec.y = y / l * Math.min(l, 1); }
    else { this.moveVec.x = this.pad ? this.moveVec.x : 0; this.moveVec.y = this.pad ? this.moveVec.y : 0; if (!this.pad) { this.moveVec.x = 0; this.moveVec.y = 0; } }
    this.moveVec.len = Math.hypot(this.moveVec.x, this.moveVec.y);
    if (this.moveVec.len > 1) { this.moveVec.x /= this.moveVec.len; this.moveVec.y /= this.moveVec.len; this.moveVec.len = 1; }
  }

  down(n) { return !!this.keys[n]; }
  justPressed(n) { return !!this.pressed[n]; }
  justReleased(n) { return !!this.released[n]; }
  endFrame() {
    this.pressed = {}; this.released = {};
    this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.wheel = 0;
  }
}
