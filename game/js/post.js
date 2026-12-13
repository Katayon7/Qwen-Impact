// ============================================================
// POST — full-screen quad pipeline: procedural clouds drawn over
// the sky dome, storm lightning flash, damage vignette + chromatic
// edge tint, low-HP desaturation, night blue grade, subtle film
// grain. Single pass (no render targets) => cheap & robust.
// Research: Breath of the Wild grades whole frame toward horizon
// hue at distance; we keep grade LUT-ish constants in PAL.col.
// ============================================================
class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene; this.camera = camera;
    this.uniforms = {
      uTime: FX.sharedUniforms.uTime,
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uHorizon: { value: new THREE.Color(PAL.bank.dayHorizon) },
      uCloudCol: { value: new THREE.Color(0xffffff) },
      uStorm: { value: 0 },
      uFlash: { value: 0 },
      uVignette: { value: 0 },        // damage pulse
      uLowHp: { value: 0 },          // red edge grade
      uNight: { value: 0 },
      uWind: { value: new THREE.Vector2(1, 0) },
      uRes: { value: new THREE.Vector2(1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, depthTest: false, depthWrite: false, transparent: true, fog: false,
      vertexShader: `varying vec2 vUv; varying vec3 vDir;
        void main(){
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv;
          vDir = normalize((modelMatrix * vec4(position,1.0)).xyz - cameraPosition);
        }`,
      fragmentShader: `
        varying vec2 vUv; varying vec3 vDir;
        uniform float uTime, uStorm, uFlash, uVignette, uLowHp, uNight;
        uniform vec3 uSunDir, uHorizon, uCloudCol;
        uniform vec2 uWind, uRes;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float noise(vec2 p){
          vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
        }
        float fbm(vec2 p){ float v=0.0,a=0.5; for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.1; a*=0.5;} return v; }
        void main(){
          vec3 col = vec3(0.0); float alpha = 0.0;
          vec3 d = normalize(vDir);
          // ---------- clouds (only above horizon) ----------
          if (d.y > 0.005) {
            vec2 cuv = d.xz / (d.y + 0.12) * 0.9 + uWind * uTime * 0.012;
            float c = fbm(cuv * 1.3);
            float cover = mix(0.32, 0.85, uStorm);
            float cl = smoothstep(cover - 0.28, cover + 0.12, c);
            float hfade = smoothstep(0.005, 0.16, d.y);       // thin near horizon
            vec3 cloudC = mix(uCloudCol, uHorizon * 1.05, 0.35) * mix(1.0, 0.45, uStorm);
            // sun-lit rim on cloud edges
            float sd = max(dot(d, normalize(uSunDir)), 0.0);
            cloudC += vec3(1.0,0.85,0.6) * pow(sd, 8.0) * 0.5 * (1.0-uStorm);
            col = cloudC; alpha = cl * hfade * mix(0.85, 1.0, uStorm);
          }
          // ---------- lightning flash overlay ----------
          col += vec3(0.85,0.9,1.0) * uFlash;
          alpha = max(alpha, uFlash * 0.9);
          // ---------- vignette / damage / low-hp grade ----------
          vec2 q = vUv - 0.5;
          float vr = dot(q,q);
          float vig = smoothstep(0.18, 0.62, vr) * (uVignette * 0.9 + 0.12);
          col = mix(col, vec3(0.02,0.015,0.03), clamp(vig,0.0,1.0));
          alpha = max(alpha, clamp(vig,0.0,1.0));
          float redge = smoothstep(0.1, 0.55, vr) * uLowHp;
          col = mix(col, vec3(0.55,0.05,0.08), redge);
          alpha = max(alpha, redge * 0.8);
          // ---------- night cool grade + grain ----------
          col = mix(col, col * vec3(0.5,0.6,0.95), uNight * 0.16);
          alpha = max(alpha, uNight * 0.10);
          float g = hash(vUv * uRes + fract(uTime) * 137.0) - 0.5;
          col += g * 0.035;
          alpha = max(alpha, abs(g) * 0.05);
          gl_FragColor = vec4(col, alpha);
        }`
    });
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    this.flash = 0;
    this.vignette = 0;
    this.lowHp = 0;

    // ---- shared wind uniform bridge (scenery expects FX.windUniforms too) ----
    this._windBridge = [];
  }

  syncWorldUniforms(sky, water, scenery) {
    // terrain material reads FX.sharedUniforms.uTime (already wired).
    // water needs sun/fog mirrors each frame — done in update().
    this.sky = sky; this.water = water;
  }

  light() { this.flash = 1; }
  hurtPulse(amount) { this.vignette = Math.min(1, this.vignette + amount); }

  update(dt, weather, player, nightMix) {
    const U = this.uniforms;
    // player model: hearts/maxHearts (Player class), tolerate hp/dead aliases
    const hp = player.hearts !== undefined ? player.hearts : player.hp;
    const maxHp = player.maxHearts !== undefined ? player.maxHearts : (player.maxHp || 3);
    const alive = player.state !== 'dead' && !player.dead;
    U.uStorm.value = weather.storm;
    U.uWind.value.copy(FX.windUniforms.uWind.value);
    U.uSunDir.value.copy(this.sky.uniforms.uSunDir.value);
    U.uHorizon.value.copy(this.scene.fog.color);
    U.uCloudCol.value.setHex(weather.storm > 0.5 ? 0x5a606c : 0xf2ede4);
    this.flash = Math.max(0, this.flash - dt * 6);
    // double-blink feels more like real lightning
    U.uFlash.value = this.flash > 0.6 ? this.flash : this.flash * (Math.sin(this.flash * 40) > 0 ? 1 : 0.2);
    this.vignette = Math.max(0, this.vignette - dt * 2.2);
    U.uVignette.value = this.vignette;
    const targetLow = (alive && hp <= Math.max(1, maxHp * 0.34)) ? 0.5 + Math.sin(performance.now() * 0.004) * 0.15 : 0;
    this.lowHp = MATH.damp(this.lowHp, targetLow, 3, dt);
    U.uLowHp.value = this.lowHp;
    U.uNight.value = nightMix;
    // mirror to water every frame
    this.water.update(this.camera, this.sky, weather);
  }

  render() {
    const size = this.renderer.getSize(new THREE.Vector2());
    this.uniforms.uRes.value.set(size.x, size.y);
    this.renderer.autoClear = false;
    this.renderer.render(this.quadScene, this.quadCam);
    this.renderer.autoClear = true;
  }
}
