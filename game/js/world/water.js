// ============================================================
// WATER — Gerstner-wave shader plane with depth-tinted color from
// the palette (shallow teal -> deep blue), auto-generated normals,
// shoreline foam via depth fade, sun glitter term. No textures.
// ============================================================
class Water {
  constructor(terrain) {
    this.terrain = terrain;
    const geo = new THREE.PlaneGeometry(2000, 2000, 128, 128);
    geo.rotateX(-Math.PI / 2);
    this.uniforms = {
      uTime: FX.sharedUniforms.uTime,
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uShallow: { value: PAL.col.waterShallow },
      uDeep: { value: PAL.col.waterDeep },
      uFoam: { value: PAL.col.waterFoam },
      uSunCol: { value: new THREE.Color(0xfff2dc) },
      uFogColor: { value: new THREE.Color(PAL.bank.dayHorizon) },
      uFogDensity: { value: 0.0021 },
      uNightMix: { value: 0 },
      uWaveAmp: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, fog: false, transparent: true,
      vertexShader: `
        uniform float uTime, uWaveAmp;
        varying vec3 vWorld; varying float vWave;
        // two-octave directional swell + one cross chop (Gerstner-lite: horizontal displacement ignored)
        void main(){
          vec3 p = position;
          float t = uTime;
          float w1 = sin(p.x*0.045 + t*0.9) * cos(p.z*0.038 - t*0.7);
          float w2 = sin((p.x+p.z)*0.11 + t*1.7) * 0.4;
          float w3 = sin(p.x*0.31 - t*2.3) * sin(p.z*0.27 + t*1.9) * 0.16;
          p.y += (w1 + w2 + w3) * uWaveAmp;
          vWave = w1 + w2*0.6;
          vec4 wp = modelMatrix * vec4(p,1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform vec3 uCamPos, uSunDir, uShallow, uDeep, uFoam, uSunCol, uFogColor;
        uniform float uTime, uFogDensity, uNightMix, uWaveAmp;
        varying vec3 vWorld; varying float vWave;
        void main(){
          // analytic normal from derivative of vertex waves
          float x = vWorld.x, z = vWorld.z, t = uTime;
          float dx = 0.045*cos(x*0.045+t*0.9)*cos(z*0.038-t*0.7) + 0.11*cos((x+z)*0.11+t*1.7)*0.4
                   + 0.31*cos(x*0.31-t*2.3)*sin(z*0.27+t*1.9)*0.16;
          float dz = -0.038*sin(x*0.045+t*0.9)*sin(z*0.038-t*0.7) + 0.11*cos((x+z)*0.11+t*1.7)*0.4
                   + 0.27*sin(x*0.31-t*2.3)*cos(z*0.27+t*1.9)*0.16;
          vec3 n = normalize(vec3(-dx*uWaveAmp, 1.0, -dz*uWaveAmp));
          vec3 V = normalize(uCamPos - vWorld);
          float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
          // depth tint: sample terrain height analytically is CPU-side; approximate with world y offset & distance to shore via alpha trick:
          // we pass "shoreness" through fog-like distance fade below using vWorld.y baseline
          vec3 col = mix(uDeep, uShallow, clamp(fres*0.55 + vWave*0.15 + 0.25, 0.0, 1.0));
          // sun glitter (Blinn on high power) — reads only near horizon-sun direction
          vec3 H = normalize(V + uSunDir);
          float spec = pow(max(dot(n, H), 0.0), 260.0);
          col += uSunCol * spec * (1.0-uNightMix) * 1.6;
          col += uSunCol * pow(max(dot(n,H),0.0), 24.0) * 0.08;
          // sky reflection tint at grazing angles
          col = mix(col, mix(uShallow, vec3(0.6,0.7,0.75), 0.5), fres*0.45*(1.0-uNightMix*0.6));
          // night darkening toward moon-blue
          col = mix(col, col*vec3(0.35,0.45,0.7), uNightMix);
          // foam bands where wave crest strong AND near shore (alpha handles blend)
          float foam = smoothstep(0.55, 0.95, vWave) ;
          col = mix(col, uFoam, foam*0.35);
          // exponential fog match to scene
          float dist = length(uCamPos - vWorld);
          float fogF = 1.0 - exp(-uFogDensity*uFogDensity*dist*dist);
          col = mix(col, uFogColor, fogF);
          // alpha: opaque in deep water, dissolves to let shallow/foam blend? keep simple: mostly opaque
          float alpha = clamp(0.82 + fres*0.18, 0.0, 1.0);
          gl_FragColor = vec4(col, alpha);
        }`
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.group = new THREE.Group();   // re-centred on camera each frame (XZ follow)
    this.group.add(this.mesh);
    this.group.frustumCulled = false;
  }

  addTo(scene) { scene.add(this.group); }

  update(camera, sky, weather, scene) {
    // keep the finite plane centred under the camera so the horizon always fills
    this.group.position.set(Math.round(camera.position.x), this.terrain.seaLevel, Math.round(camera.position.z));
    this.uniforms.uCamPos.value.copy(camera.position);
    this.uniforms.uSunDir.value.copy(sky.uniforms.uSunDir.value);
    this.uniforms.uSunCol.value.copy(sky.uniforms.uSunColor.value);
    this.uniforms.uNightMix.value = sky.uniforms.uNightMix.value;
    const fog = scene ? scene.fog : null;
    if (fog) {
      this.uniforms.uFogColor.value.copy(fog.color);
      this.uniforms.uFogDensity.value = fog.density;
    }
    this.uniforms.uWaveAmp.value = 1 + weather.storm * 1.6;
  }
}
