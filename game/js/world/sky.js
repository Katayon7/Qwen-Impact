// ============================================================
// SKY & ATMOSPHERE — gradient dome whose horizon hue is shared with
// scene fog (Firewatch rule: horizon dissolves, no hard seam).
// Sun/moon disc + phase glow. Drives the day/night/weather director.
// ============================================================
class Sky {
  constructor(scene) {
    this.scene = scene;
    const geo = new THREE.SphereGeometry(900, 32, 16);
    this.uniforms = {
      uZenith: { value: new THREE.Color(PAL.bank.dayZenith) },
      uHorizon: { value: new THREE.Color(PAL.bank.dayHorizon) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
      uSunColor: { value: new THREE.Color(PAL.bank.dawnHorizon) },
      uNightMix: { value: 0 },
      uStorm: { value: 0 },
      uStars: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uZenith, uHorizon, uSunColor, uSunDir;
        uniform float uNightMix, uStorm, uStars;
        // cheap hash for star field
        float hash(vec3 p){ p = fract(p*vec3(443.897,441.423,437.345)); p += dot(p,p.yzx+19.19); return fract((p.x+p.y)*p.z); }
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 sky = mix(uHorizon, uZenith, pow(h, 0.55));
          // sun glow bloom around sun direction
          float sd = max(dot(d, normalize(uSunDir)), 0.0);
          sky += uSunColor * pow(sd, 220.0) * 2.2;              // disc
          sky += uSunColor * pow(sd, 12.0) * 0.35;              // halo
          sky += uSunColor * pow(sd, 3.0) * 0.10 * (1.0-uNightMix); // broad warm scatter
          // stars at night
          if (uStars > 0.01 && d.y > 0.02) {
            vec3 cell = floor(d * 260.0);
            float s = hash(cell);
            float star = smoothstep(0.9965, 1.0, s) * (0.6 + 0.4*sin(s*90.0));
            sky += vec3(0.9,0.95,1.0) * star * uStars * (0.35 + 0.65*h);
          }
          // storm: flatten to grey churn
          vec3 churn = mix(vec3(0.35,0.37,0.40), vec3(0.22,0.23,0.27), h);
          sky = mix(sky, churn, uStorm * 0.85);
          gl_FragColor = vec4(sky, 1.0);
        }`
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    // --- lights we own and animate ---
    this.sun = new THREE.DirectionalLight(0xffffff, 1.25);
    this.sun.castShadow = true;
    const sc = this.sun.shadow;
    sc.mapSize.set(2048, 2048);
    sc.camera.left = -90; sc.camera.right = 90; sc.camera.top = 90; sc.camera.bottom = -90;
    sc.camera.near = 1; sc.camera.far = 500;
    sc.bias = -0.0006; sc.normalBias = 0.9;
    scene.add(this.sun); scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x3a4432, 0.55);
    scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0x223044, 0.25);
    scene.add(this.ambient);

    // fog (scene-level; hue always matched to horizon)
    scene.fog = new THREE.FogExp2(PAL.bank.dayHorizon, 0.0022);
  }

  // Signature matches main.js call: sky.update(dt, game.time, weather, player.pos, renderer)
  update(dt, t, weather, focusPos, renderer) {
    const C = PAL.col;
    const mk = (a, b, f) => new THREE.Color(a).lerp(new THREE.Color(b), f);
    // keyframes: dawn .22, day .35-.65, dusk .78, night else
    const seg = (a, b) => MATH.smoothstep(a, b, t);
    let horizon, zenith, sunCol, sunI, hemiSky, hemiG, ambI, stars, sunAngle;
    // blend helper across 4 phases
    const phases = [
      { at: 0.00, hz: C.nightHorizon, zn: C.nightZenith, sun: mk(C.nightHorizon, C.dawnHorizon, 0.2), si: 0.05, hs: C.nightZenith, hg: 0x141a2c, ai: 0.30, st: 1 },
      { at: 0.22, hz: C.dawnHorizon, zn: C.dawnZenith, sun: mk(C.dawnHorizon, 0xffd9a8, 0.4), si: 0.85, hs: C.dawnZenith, hg: 0x4a4436, ai: 0.28, st: 0.15 },
      { at: 0.35, hz: C.dayHorizon, zn: C.dayZenith, sun: mk(0xfff2dc, 0xffffff, 0.3), si: 1.35, hs: C.dayZenith, hg: 0x3f4a32, ai: 0.22, st: 0 },
      { at: 0.65, hz: C.dayHorizon, zn: C.dayZenith, sun: mk(0xfff2dc, 0xffe6b8, 0.4), si: 1.25, hs: C.dayZenith, hg: 0x3f4a32, ai: 0.22, st: 0 },
      { at: 0.78, hz: C.duskHorizon, zn: C.duskZenith, sun: C.duskHorizon, si: 0.75, hs: C.duskZenith, hg: 0x4a3a30, ai: 0.26, st: 0.1 },
      { at: 0.92, hz: C.nightHorizon, zn: C.nightZenith, sun: mk(C.nightHorizon, C.dawnHorizon, 0.2), si: 0.05, hs: C.nightZenith, hg: 0x141a2c, ai: 0.30, st: 1 },
    ];
    let i = 0; while (i < phases.length - 1 && !(t >= phases[i].at && t <= phases[i + 1].at)) i++;
    const a = phases[i], b = phases[Math.min(i + 1, phases.length - 1)];
    const f = b.at === a.at ? 0 : (t - a.at) / (b.at - a.at);
    horizon = a.hz.clone().lerp(b.hz, f);
    zenith = a.zn.clone().lerp(b.zn, f);
    sunCol = a.sun.clone().lerp(b.sun, f);
    sunI = MATH.lerp(a.si, b.si, f);
    hemiSky = a.hs.clone().lerp(b.hs, f);
    hemiG = new THREE.Color(a.hg).lerp(new THREE.Color(b.hg), f);
    ambI = MATH.lerp(a.ai, b.ai, f);
    stars = MATH.lerp(a.st, b.st, f);

    // storm desaturation override
    const storm = weather.storm;
    if (storm > 0.01) {
      const g = C.stormGrey;
      horizon.lerp(g, storm * 0.8); zenith.lerp(g, storm * 0.8);
      sunI *= (1 - storm * 0.75); stars = 0;
    }

    // sun path: east->overhead->west over daylight, moon opposite
    const ang = (t - 0.25) * Math.PI * 2;
    const elev = Math.sin(ang), azim = Math.cos(ang);
    const dir = new THREE.Vector3(azim * 0.75, Math.max(elev, -0.2), -0.35).normalize();
    if (elev < 0) dir.negate().setY(Math.max(-elev, 0.25)).normalize(); // moon lighting at night

    this.uniforms.uZenith.value.copy(zenith);
    this.uniforms.uHorizon.value.copy(horizon);
    this.uniforms.uSunColor.value.copy(storm > 0.3 ? C.stormGrey : sunCol);
    this.uniforms.uSunDir.value.copy(dir);
    this.uniforms.uNightMix.value = 1 - MATH.smoothstep(-0.05, 0.15, elev);
    this.uniforms.uStars.value = stars;
    this.uniforms.uStorm.value = storm;

    this.sun.color.copy(storm > 0.3 ? C.stormGrey : sunCol);
    this.sun.intensity = sunI * (1 - storm * 0.5);
    this.sun.position.set(focusPos.x + dir.x * 160, focusPos.y + dir.y * 160 + 40, focusPos.z + dir.z * 160);
    this.sun.target.position.copy(focusPos);
    this.sun.target.updateMatrixWorld();
    this.hemi.color.copy(hemiSky); this.hemi.groundColor.copy(hemiG);
    this.hemi.intensity = MATH.lerp(0.28, 0.6, MATH.smoothstep(0, 0.3, elev)) * (1 - storm * 0.3);
    this.ambient.intensity = ambI + storm * 0.1;

    // fog hue-matched to horizon (the composition rule)
    this.scene.fog.color.copy(horizon).multiplyScalar(storm > 0.3 ? 0.7 : 1);
    const targetDensity = 0.0021 + storm * 0.004 + (1 - MATH.smoothstep(0, 0.25, elev)) * 0.0008;
    this.scene.fog.density = MATH.damp(this.scene.fog.density, targetDensity, 0.8, dt);
    renderer.setClearColor(this.scene.fog.color);
  }
}
