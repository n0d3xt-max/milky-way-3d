import * as THREE from "../vendor/three.module.min.js";
import { getCachedTexture, getEarthTextures } from "./textures.js";

export function makeStarFieldMaterial(classMask) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uClassMask: { value: classMask },
      uWavelength: { value: 0 },
    },
    vertexShader: `
      attribute float aMag;
      attribute float aCls;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vMag;
      varying float vVis;
      varying float vDist;
      varying float vExtinction;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uClassMask[6];
      uniform float uWavelength;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        int cid = int(aCls + 0.5);
        vVis = 1.0;
        if (cid == 0) vVis = uClassMask[0];
        else if (cid == 1) vVis = uClassMask[1];
        else if (cid == 2) vVis = uClassMask[2];
        else if (cid == 3) vVis = uClassMask[3];
        else if (cid == 4) vVis = uClassMask[4];
        else if (cid == 5) vVis = uClassMask[5];

        // Midplane interstellar dust extinction A_V (strongest in Optical toward inner disk)
        float midplane = exp(-abs(position.y) / 110.0);
        float innerGal = smoothstep(14000.0, 1000.0, length(position.xz));
        vExtinction = (uWavelength < 0.5) ? (1.0 - 0.58 * midplane * innerGal) : 1.0;

        vColor = color;
        vMag = aMag;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.0001, -mv.z);
        vDist = dist;
        float base = (0.58 + aMag * 1.55) * uPixelRatio;
        gl_PointSize = vVis * clamp(base * (380.0 / pow(dist, 0.78)), 1.0, 11.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vMag;
      varying float vVis;
      varying float vDist;
      varying float vExtinction;
      uniform float uWavelength;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        if (vVis < 0.5) discard;
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;
        // Realistic Airy-disk core + soft exponential aureole glow (steady in space vacuum)
        float core = smoothstep(0.5, 0.0, d);
        float aureole = exp(-d * 7.5) * 0.65 + pow(core, 2.8) * 0.55;
        float flare = 0.0;
        if (vMag > 0.60) {
          float sx = exp(-abs(uv.y) * 30.0) * smoothstep(0.5, 0.02, abs(uv.x));
          float sy = exp(-abs(uv.x) * 30.0) * smoothstep(0.5, 0.02, abs(uv.y));
          flare = (sx + sy) * (vMag - 0.60) * 1.15;
        }
        float bandScale = (uWavelength >= 2.5) ? 0.14 : (uWavelength >= 1.5) ? 0.35 : (uWavelength >= 0.5) ? 1.15 : 1.0;
        float distFade = mix(1.0, 0.26, smoothstep(1200.0, 7500.0, vDist));
        float alpha = clamp((aureole + flare) * (0.18 + 0.56 * vMag) * distFade * vExtinction * bandScale, 0.0, 1.0);
        vec3 col = mix(vColor, vec3(1.0), pow(core, 3.6) * 0.72);
        if (uWavelength >= 0.5 && uWavelength < 1.5) col = mix(col, vec3(1.0, 0.76, 0.48), 0.35);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function makeExoplanetMarkerMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: `
      uniform float uPixelRatio;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.0001, -mv.z);
        // Fade out the galactic exoplanet marker once zoomed inside ~0.05 pc (10,000 AU)
        float fade = smoothstep(0.002, 0.08, dist);
        gl_PointSize = fade * clamp(2.4 * uPixelRatio * (340.0 / pow(dist, 0.68)), 2.2, 10.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float ring = smoothstep(0.48, 0.36, d) * smoothstep(0.18, 0.28, d);
        float center = smoothstep(0.18, 0.0, d);
        float alpha = clamp(ring * 0.55 + center * 0.42, 0.0, 1.0);
        gl_FragColor = vec4(0.22, 0.74, 0.97, alpha);
      }
    `,
  });
}

export function makeStarSurfaceMaterial(hexColor) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(hexColor) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;
      #include <logdepthbuf_pars_fragment>

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 6; i++) {
          v += a * noise(p);
          p = p * 2.06 + vec3(1.3, 4.7, 2.9);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // Multi-scale domain-warped boiling plasma + incandescent magnetic plages + dark convective lanes
        vec3 flow = vec3(uTime * 0.055, -uTime * 0.042, uTime * 0.048);
        vec3 wp = vPos * 10.5 + flow;
        float warp1 = fbm(wp * 0.55);
        float warp2 = fbm(wp * 1.15 - flow * 1.4 + vec3(warp1 * 2.1));
        float gran = fbm(wp * 1.8 + vec3(warp2 * 2.4));
        float fine = noise(vPos * 56.0 - flow * 3.2);

        // Bright incandescent magnetic filaments / active plages (ridged plasma)
        float ridge = 1.0 - abs(gran * 2.0 - 1.0);
        float plage = pow(clamp(ridge, 0.0, 1.0), 2.4) * smoothstep(0.35, 0.78, warp2);

        // Dark cooler convective pores / sunspot umbrae (kept luminous so star looks solid, never transparent)
        float spotField = fbm(vPos * 8.5 + vec3(uTime * 0.008));
        float spotMask = 0.48 + 0.52 * smoothstep(0.28, 0.52, spotField);

        float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 1e-4, 1.0);
        float limb = pow(ndotv, 0.48);

        vec3 deepCol = uColor * mix(uColor, vec3(0.75, 0.38, 0.22), 0.25) * 0.68;
        vec3 midCol = uColor * 1.18;
        vec3 hotCol = mix(uColor, vec3(1.0), 0.72) * 1.55;

        vec3 plasma = mix(deepCol, midCol, smoothstep(0.26, 0.68, gran * 0.78 + fine * 0.22));
        plasma = mix(plasma, hotCol, clamp(plage * 1.35, 0.0, 1.0));
        plasma *= spotMask;

        // Soft, blurred chromospheric rim blending seamlessly into the corona
        float rimBlend = pow(1.0 - ndotv, 2.2);
        vec3 rimCol = mix(uColor, vec3(1.0), 0.35) * 1.32;
        vec3 col = mix(plasma * (0.45 + 0.55 * limb), rimCol, rimBlend * 0.75);
        gl_FragColor = vec4(col, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
  });
}

export function makeStarCoronaShellMaterial(hexColor) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(hexColor) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      #include <logdepthbuf_pars_fragment>

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        float rim = clamp(dot(-normalize(vNormal), normalize(vViewDir)), 1e-4, 1.0);

        // Dense, flickering chromospheric spicules near the limb
        float spiculeNoise = noise3(vPos * 46.0 + vec3(uTime * 0.22, -uTime * 0.18, uTime * 0.15));
        float spiculeFine = noise3(vPos * 92.0 - vec3(uTime * 0.35));
        float spicules = pow(clamp(spiculeNoise * 0.65 + spiculeFine * 0.35, 0.0, 1.0), 3.0) * pow(rim, 11.0) * 3.2;

        // Soft, blurred outer coronal mist that fades smoothly to 0 well before the sphere edge
        float streamers = 0.55 + 0.55 * noise3(vPos * 5.5 + vec3(uTime * 0.045));
        float plumes = pow(noise3(vPos * 11.5 - vec3(uTime * 0.08, uTime * 0.05, 0.0)), 2.0);
        float mist = pow(rim, 5.8) * (0.55 * streamers + 0.45 * plumes) * 1.35;

        float glow = mist + spicules;
        vec3 outerCol = uColor * 0.75;
        vec3 innerCol = mix(uColor, vec3(1.0), 0.45);
        vec3 col = mix(outerCol, innerCol, clamp(rim * 0.85 + spicules * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(col, glow);
      }
    `,
  });
}

export function makeFlareLoopMaterial(hexColor, phaseOffset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: phaseOffset },
      uColor: { value: new THREE.Color(hexColor) },
    },
    vertexShader: `
      varying vec2 vUv;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uPhase;
      uniform vec3 uColor;
      varying vec2 vUv;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        // Fade cleanly to 0 at both surface footpoints (vUv.x = 0 and 1) and tube edges
        float archFade = pow(max(1e-4, sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265)), 0.85);
        float tubeFade = pow(max(1e-4, sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265)), 1.8);
        float plasma = 0.45 + 0.55 * sin(vUv.x * 22.0 - uTime * 1.1 + uPhase) * cos(vUv.y * 6.283 + uTime * 0.4);
        float alpha = archFade * tubeFade * clamp(plasma, 0.22, 1.0) * 0.72;
        vec3 col = mix(uColor * 0.82, mix(uColor, vec3(1.0), 0.45), archFade * 0.5) * 1.35;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function getPlanetArchetype(p) {
  if (p.host === "Sol") {
    const map = { Mercury: 0, Venus: 1, Earth: 2, Mars: 3, Jupiter: 4, Saturn: 5, Uranus: 6, Neptune: 7 };
    return map[p.name] ?? 0;
  }
  const r = p.rade || 1.5;
  const per = p.orbper || 30;
  if (r > 6.0) return per < 10 ? 8 : 4; // 8 = Hot Jupiter, 4 = Gas Giant
  if (r > 2.2) return 7; // Ice / Mini-Neptune
  if (per < 4.5) return 9; // Lava world
  if (r >= 0.85 && r <= 2.2 && per >= 15 && per <= 500) return 2; // Temperate Ocean/Earth-like
  return 3; // Rocky / Mars-like
}

export function makeTexturedPlanetMaterial(texPath, atmoHex, atmoStrength) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: getCachedTexture(texPath, true) },
      uAtmoColor: { value: new THREE.Color(atmoHex) },
      uAtmoStrength: { value: atmoStrength },
      uStarPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * wp;
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uAtmoColor;
      uniform float uAtmoStrength;
      uniform vec3 uStarPos;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(vViewDir);
        float ndotl = dot(N, L);
        float diffuse = smoothstep(-0.12, 0.25, ndotl) * max(0.05, ndotl * 0.95 + 0.05);
        float twilight = exp(-pow(ndotl * 5.2, 2.0)) * uAtmoStrength * 0.32;
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4) * uAtmoStrength * smoothstep(-0.22, 0.42, ndotl);
        vec3 albedo = texture2D(uMap, vUv).rgb;
        vec3 col = albedo * (0.03 + 1.08 * diffuse) + uAtmoColor * (twilight + fresnel);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function makeRealEarthMaterial() {
  const tex = getEarthTextures();
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex.map },
      uSpec: { value: tex.spec },
      uClouds: { value: tex.clouds },
      uStarPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * wp;
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform sampler2D uSpec;
      uniform sampler2D uClouds;
      uniform vec3 uStarPos;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_fragment>

      void main() {
        #include <logdepthbuf_fragment>
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(vViewDir);

        float ndotl = dot(N, L);
        float diffuse = smoothstep(-0.12, 0.25, ndotl) * max(0.06, ndotl * 0.94 + 0.06);

        vec3 albedo = texture2D(uMap, vUv).rgb;
        float specMask = texture2D(uSpec, vUv).r;
        float cloud = texture2D(uClouds, vUv).a;
        albedo = mix(albedo, vec3(0.98, 0.99, 1.0), cloud * 0.78);

        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 42.0) * specMask * (1.0 - cloud * 0.8) * smoothstep(0.0, 0.25, ndotl);
        float twilight = exp(-pow(ndotl * 5.2, 2.0)) * 0.32;
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4) * 0.85 * smoothstep(-0.22, 0.42, ndotl);

        vec3 col = albedo * (0.03 + 1.08 * diffuse) + vec3(spec * 0.85) + vec3(0.22, 0.65, 1.0) * (twilight + fresnel);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function makePlanetShaderMaterial(p) {
  const arch = getPlanetArchetype(p);
  let seed = 1.0;
  for (let i = 0; i < (p.name || "").length; i++) {
    seed = ((seed * 31 + p.name.charCodeAt(i)) % 9973) + 1;
  }
  const atmoColors = [
    0x64748b, // 0 Mercury
    0xfde68a, // 1 Venus
    0x38bdf8, // 2 Earth / Temperate
    0xfb923c, // 3 Mars / Rocky
    0xfdba74, // 4 Jupiter / Gas Giant
    0xfde68a, // 5 Saturn
    0x67e8f9, // 6 Uranus
    0x3b82f6, // 7 Neptune / Ice
    0xf43f5e, // 8 Hot Jupiter
    0xf97316, // 9 Lava
  ];
  const atmoStrengths = [0.05, 0.82, 0.85, 0.35, 0.55, 0.55, 0.65, 0.72, 0.85, 0.65];

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uArch: { value: arch },
      uSeed: { value: seed * 0.137 },
      uAtmoColor: { value: new THREE.Color(atmoColors[arch]) },
      uAtmoStrength: { value: atmoStrengths[arch] },
      uStarPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * wp;
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform int uArch;
      uniform float uSeed;
      uniform vec3 uAtmoColor;
      uniform float uAtmoStrength;
      uniform vec3 uStarPos;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_fragment>

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 6; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec3(1.7, 9.2, 4.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = normalize(vLocalPos) + vec3(uSeed);
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(vViewDir);
        float ndotl = dot(N, L);
        float lat = abs(vLocalPos.y);

        vec3 albedo = vec3(0.5);
        float specMask = 0.0;
        vec3 emissive = vec3(0.0);

        if (uArch == 2) {
          float h = fbm(p * 2.6 + vec3(0.4 * fbm(p * 1.4)));
          float detail = fbm(p * 12.0);
          float isLand = smoothstep(0.49, 0.52, h);
          vec3 ocean = mix(vec3(0.02, 0.10, 0.28), vec3(0.04, 0.24, 0.48), smoothstep(0.25, 0.50, h));
          vec3 land = mix(vec3(0.10, 0.32, 0.14), vec3(0.42, 0.36, 0.22), smoothstep(0.52, 0.72, h));
          land = mix(land, vec3(0.58, 0.56, 0.52), smoothstep(0.68, 0.82, h + detail * 0.12));
          albedo = mix(ocean, land, isLand);
          specMask = (1.0 - isLand) * 0.75;

          float ice = smoothstep(0.76, 0.88, lat + (h - 0.5) * 0.18);
          albedo = mix(albedo, vec3(0.92, 0.96, 1.0), ice);
          specMask *= (1.0 - ice);

          vec3 cp = normalize(vLocalPos) + vec3(uTime * 0.008, 0.0, uTime * 0.004);
          float clouds = smoothstep(0.52, 0.74, fbm(cp * 3.8 + vec3(0.6 * fbm(cp * 2.0))));
          albedo = mix(albedo, vec3(0.96, 0.98, 1.0), clouds * 0.82);
          specMask *= (1.0 - clouds);

          float cities = smoothstep(0.66, 0.82, detail) * isLand * (1.0 - ice) * (1.0 - clouds);
          emissive += vec3(1.0, 0.78, 0.42) * cities * smoothstep(0.05, -0.25, ndotl) * 0.45;
        } else if (uArch == 3) {
          float h = fbm(p * 3.2);
          float d = fbm(p * 14.0);
          albedo = mix(vec3(0.38, 0.16, 0.09), vec3(0.76, 0.36, 0.18), smoothstep(0.35, 0.68, h));
          albedo = mix(albedo, vec3(0.86, 0.56, 0.34), smoothstep(0.65, 0.85, d) * 0.4);
          float ice = smoothstep(0.84, 0.92, lat + (h - 0.5) * 0.1);
          albedo = mix(albedo, vec3(0.94, 0.94, 0.96), ice);
        } else if (uArch == 4 || uArch == 5 || uArch == 8) {
          float warp = fbm(p * 4.5 + vec3(uTime * 0.004, 0.0, 0.0));
          float bands = sin((vLocalPos.y * (uArch == 5 ? 24.0 : 18.0)) + warp * 4.2);
          vec3 c1 = uArch == 5 ? vec3(0.82, 0.72, 0.52) : (uArch == 8 ? vec3(0.32, 0.08, 0.12) : vec3(0.78, 0.54, 0.36));
          vec3 c2 = uArch == 5 ? vec3(0.66, 0.56, 0.38) : (uArch == 8 ? vec3(0.88, 0.28, 0.16) : vec3(0.92, 0.84, 0.72));
          vec3 c3 = uArch == 5 ? vec3(0.88, 0.82, 0.66) : (uArch == 8 ? vec3(1.0, 0.55, 0.22) : vec3(0.55, 0.32, 0.20));
          albedo = mix(c1, c2, 0.5 + 0.5 * bands);
          albedo = mix(albedo, c3, smoothstep(0.55, 0.85, warp) * 0.55);
          if (uArch == 4) {
            float spotD = length(vLocalPos - normalize(vec3(0.65, -0.35, 0.66)));
            albedo = mix(albedo, vec3(0.78, 0.28, 0.16), smoothstep(0.22, 0.06, spotD) * 0.85);
          }
          if (uArch == 8) emissive += vec3(1.0, 0.25, 0.08) * smoothstep(0.55, 0.85, warp) * 0.45;
        } else if (uArch == 6 || uArch == 7) {
          float warp = fbm(p * 3.5);
          float bands = 0.5 + 0.5 * sin(vLocalPos.y * 12.0 + warp * 2.5);
          vec3 c1 = uArch == 6 ? vec3(0.45, 0.82, 0.88) : vec3(0.08, 0.26, 0.68);
          vec3 c2 = uArch == 6 ? vec3(0.62, 0.90, 0.94) : vec3(0.20, 0.52, 0.92);
          albedo = mix(c1, c2, bands);
          specMask = 0.25;
        } else if (uArch == 1) {
          float c = fbm(p * 3.2 + vec3(uTime * 0.01, 0.0, 0.0) + vec3(0.7 * fbm(p * 2.0)));
          albedo = mix(vec3(0.72, 0.58, 0.34), vec3(0.95, 0.86, 0.62), smoothstep(0.3, 0.75, c));
        } else if (uArch == 9) {
          float f = fbm(p * 5.0);
          float crack = smoothstep(0.52, 0.46, abs(f - 0.5) * 2.0);
          albedo = mix(vec3(0.12, 0.10, 0.11), vec3(0.95, 0.32, 0.05), crack);
          emissive += vec3(1.0, 0.38, 0.05) * crack * 1.1;
        } else {
          float h = fbm(p * 6.0);
          float d = fbm(p * 18.0);
          albedo = mix(vec3(0.26, 0.26, 0.28), vec3(0.56, 0.55, 0.54), smoothstep(0.35, 0.72, h * 0.7 + d * 0.3));
        }

        float diffuse = smoothstep(-0.14, 0.25, ndotl) * max(0.06, ndotl * 0.94 + 0.06);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 48.0) * specMask * smoothstep(0.0, 0.25, ndotl);
        float twilight = exp(-pow(ndotl * 5.2, 2.0)) * uAtmoStrength * 0.42;
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4) * uAtmoStrength * smoothstep(-0.22, 0.42, ndotl);

        vec3 col = albedo * (0.03 + 1.08 * diffuse) + vec3(spec * 0.85) + uAtmoColor * (twilight + fresnel) + emissive;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function makeMoonShaderMaterial(m) {
  const name = (m.name || "").toLowerCase();
  let moonType = 0; // cratered regolith
  let atmoCol = new THREE.Color(0x000000);
  let atmoStr = 0.0;
  if (name.includes("io")) moonType = 1;
  else if (name.includes("europa") || name.includes("enceladus")) moonType = 2;
  else if (name.includes("titan")) { moonType = 3; atmoCol.setHex(0xfb923c); atmoStr = 0.92; }
  else if (name.includes("iapetus")) moonType = 4;
  else if (name.includes("triton")) { moonType = 5; atmoCol.setHex(0xe2e8f0); atmoStr = 0.18; }

  let seed = 0;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) % 1000;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMoonType: { value: moonType },
      uIsLuna: { value: name.includes("luna") || name.includes("moon") ? 1.0 : 0.0 },
      uIsCharon: { value: name.includes("charon") ? 1.0 : 0.0 },
      uIsEnceladus: { value: name.includes("enceladus") ? 1.0 : 0.0 },
      uSeed: { value: seed * 0.137 },
      uBaseColor: { value: new THREE.Color(m.color || "#cbd5e1") },
      uAtmoColor: { value: atmoCol },
      uAtmoStrength: { value: atmoStr },
      uStarPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform int uMoonType;
      uniform float uIsLuna;
      uniform float uIsCharon;
      uniform float uIsEnceladus;
      uniform float uSeed;
      uniform vec3 uBaseColor;
      uniform vec3 uAtmoColor;
      uniform float uAtmoStrength;
      uniform vec3 uStarPos;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_fragment>

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = p * 2.06 + vec3(1.7, 9.2, 4.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = normalize(vLocalPos) + vec3(uSeed);
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(vViewDir);
        float ndotl = dot(N, L);

        vec3 albedo = uBaseColor;
        float specMask = 0.0;
        vec3 emissive = vec3(0.0);

        if (uMoonType == 1) {
          // Io: sulfur-yellow/orange plains & dark volcanic calderas
          float h = fbm(p * 4.2);
          float cald = smoothstep(0.66, 0.74, fbm(p * 11.0));
          albedo = mix(vec3(0.92, 0.80, 0.24), vec3(0.82, 0.42, 0.12), smoothstep(0.32, 0.68, h));
          albedo = mix(albedo, vec3(0.12, 0.08, 0.06), cald);
          emissive = vec3(1.0, 0.35, 0.05) * cald * 0.55;
        } else if (uMoonType == 2) {
          // Europa / Enceladus: high-albedo water ice + tectonic lineae cracks
          float h = fbm(p * 4.5);
          float ridge1 = 1.0 - abs(fbm(p * 8.5 + vec3(h * 1.4)) * 2.0 - 1.0);
          float ridge2 = 1.0 - abs(fbm(p * 14.0 - vec3(h * 1.1)) * 2.0 - 1.0);
          float lineae = smoothstep(0.80, 0.96, max(ridge1, ridge2));
          vec3 iceCol = uIsEnceladus > 0.5 ? vec3(0.92, 0.96, 1.0) : vec3(0.86, 0.84, 0.78);
          vec3 crackCol = uIsEnceladus > 0.5 ? vec3(0.45, 0.74, 0.95) : vec3(0.54, 0.32, 0.22);
          albedo = mix(iceCol, crackCol, lineae * 0.75);
          specMask = 0.28 * (1.0 - lineae);
        } else if (uMoonType == 3) {
          // Titan: dense golden-orange nitrogen/methane haze
          float band = 0.5 + 0.5 * sin(vLocalPos.y * 8.0 + fbm(p * 3.0) * 2.5);
          albedo = mix(vec3(0.76, 0.48, 0.18), vec3(0.88, 0.62, 0.26), band);
        } else if (uMoonType == 4) {
          // Iapetus: two-tone Cassini Regio vs bright icy hemisphere
          float hemi = smoothstep(-0.22, 0.22, normalize(vLocalPos).x + (fbm(p * 4.0) - 0.5) * 0.35);
          albedo = mix(vec3(0.08, 0.06, 0.05), vec3(0.84, 0.84, 0.86), hemi);
        } else if (uMoonType == 5) {
          // Triton: pinkish nitrogen-ice cantaloupe terrain
          float h = fbm(p * 6.5);
          float d = fbm(p * 18.0);
          albedo = mix(vec3(0.72, 0.62, 0.60), vec3(0.90, 0.86, 0.84), smoothstep(0.35, 0.72, h * 0.6 + d * 0.4));
        } else {
          // Cratered regolith (Luna Maria + highlands, Callisto, Rhea, Charon Mordor Macula)
          float basin = fbm(p * 2.8);
          float micro = fbm(p * 16.0);
          float craters = smoothstep(0.68, 0.82, fbm(p * 24.0));
          vec3 hi = uBaseColor * (0.85 + 0.35 * micro);
          vec3 lo = uBaseColor * 0.42;
          float mariaMask = uIsLuna > 0.5 ? smoothstep(0.46, 0.58, basin) : smoothstep(0.55, 0.72, basin) * 0.5;
          albedo = mix(hi, lo, mariaMask);
          albedo += vec3(0.14) * craters;
          if (uIsCharon > 0.5) {
            float pole = smoothstep(0.55, 0.85, normalize(vLocalPos).y + (basin - 0.5) * 0.25);
            albedo = mix(albedo, vec3(0.46, 0.24, 0.18), pole * 0.75);
          }
        }

        // Lommel-Seeliger / rough regolith diffuse
        float ndotv = max(0.08, dot(N, V));
        float ls = max(0.0, ndotl) / (max(0.05, ndotl) + ndotv + 0.15);
        float diffuse = mix(max(0.0, ndotl), ls * 1.65, 0.45);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 36.0) * specMask * smoothstep(0.0, 0.25, ndotl);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0) * uAtmoStrength * smoothstep(-0.25, 0.45, ndotl);

        vec3 col = albedo * (0.04 + 1.15 * diffuse) + vec3(spec * 0.6) + uAtmoColor * fresnel + emissive;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function makeAsteroidShaderMaterial(p) {
  const name = (p.name || "").toLowerCase();
  let astType = 0; // S-type stony
  if (p.isMetallic || name.includes("psyche") || name.includes("kleopatra")) astType = 2;
  else if (name.includes("bennu") || name.includes("ryugu") || name.includes("hygiea") || name.includes("phobos") || name.includes("deimos")) astType = 1;
  else if (name.includes("haumea")) astType = 3;

  let seed = 0;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) % 1000;

  return new THREE.ShaderMaterial({
    uniforms: {
      uAstType: { value: astType },
      uSeed: { value: seed * 0.173 },
      uBaseColor: { value: new THREE.Color(p.color || "#a8a29e") },
      uStarPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform int uAstType;
      uniform float uSeed;
      uniform vec3 uBaseColor;
      uniform vec3 uStarPos;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_fragment>

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = p * 2.1 + vec3(2.3, 5.1, 8.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = normalize(vLocalPos) + vec3(uSeed);
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(vViewDir);
        float ndotl = dot(N, L);

        float rock = fbm(p * 5.5);
        float grain = fbm(p * 22.0);
        float craters = smoothstep(0.66, 0.82, fbm(p * 16.0));
        vec3 albedo = uBaseColor;
        float specMask = 0.0;

        if (uAstType == 1) {
          // C-type carbonaceous dark regolith
          albedo = mix(vec3(0.08, 0.075, 0.07), vec3(0.20, 0.19, 0.18), rock * 0.6 + grain * 0.4);
        } else if (uAstType == 2) {
          // M-type iron-nickel metallic
          albedo = mix(vec3(0.42, 0.44, 0.48), vec3(0.76, 0.78, 0.82), rock * 0.55 + grain * 0.45);
          specMask = 0.68;
        } else if (uAstType == 3) {
          // Haumea crystalline water ice + dark red spot
          albedo = mix(vec3(0.84, 0.86, 0.90), vec3(0.95, 0.96, 0.98), rock);
          float spot = smoothstep(0.38, 0.14, length(normalize(vLocalPos) - normalize(vec3(0.7, 0.2, 0.6))));
          albedo = mix(albedo, vec3(0.55, 0.24, 0.18), spot * 0.75);
          specMask = 0.22;
        } else {
          // S-type / V-type stony silicate regolith
          albedo = mix(uBaseColor * 0.58, uBaseColor * 1.18, rock * 0.65 + grain * 0.35);
          albedo += vec3(0.10) * craters;
        }

        float ndotv = max(0.08, dot(N, V));
        float ls = max(0.0, ndotl) / (max(0.05, ndotl) + ndotv + 0.18);
        float diffuse = mix(max(0.0, ndotl), ls * 1.65, 0.42);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 28.0) * specMask * smoothstep(0.0, 0.25, ndotl);

        vec3 col = albedo * (0.04 + 1.18 * diffuse) + vec3(spec * 0.75);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function makeBeltInstancedRockMaterial(starColor = "#fff5e0", refFluxPc = 4.8481368e-6, realismMode = 0.0) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffffff), 0.55);
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStarTint: { value: tint },
      uRealismMode: { value: realismMode },
      uRefFluxPc: { value: refFluxPc },
    },
    vertexShader: `
      attribute vec3 aRockColor;
      attribute vec4 aRockProps; // x: sizeWeight, y: beltScalePc, z: spinSpeed, w: seed

      uniform float uTime;
      uniform float uRealismMode;
      uniform float uRefFluxPc;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vLightDir;
      varying vec3 vViewDir;
      varying vec3 vBaseColor;
      varying float vSeed;
      varying float vFlux;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = normalize(position);
        vBaseColor = aRockColor;
        vSeed = aRockProps.w;

        float sizeWeight = aRockProps.x;
        float beltScalePc = aRockProps.y;
        float spinSpeed = aRockProps.z;
        float seed = aRockProps.w;

        vec3 spinAxis = normalize(vec3(
          sin(seed * 12.73 + 0.4),
          cos(seed * 7.39 + 1.1),
          sin(seed * 19.17 + 2.3)
        ));
        float ang = uTime * spinSpeed;
        float ca = cos(ang), sa = sin(ang);
        vec3 spunPos = position * ca + cross(spinAxis, position) * sa + spinAxis * dot(spinAxis, position) * (1.0 - ca);
        vec3 spunNorm = normal * ca + cross(spinAxis, normal) * sa + spinAxis * dot(spinAxis, normal) * (1.0 - ca);

        vec3 centerLocal = vec3(0.0);
        mat3 im = mat3(1.0);
        #ifdef USE_INSTANCING
          centerLocal = instanceMatrix[3].xyz;
          im = mat3(instanceMatrix);
        #endif

        vec3 shapedPos = im * spunPos;
        vec3 invScale2 = vec3(
          1.0 / max(1e-6, dot(im[0], im[0])),
          1.0 / max(1e-6, dot(im[1], im[1])),
          1.0 / max(1e-6, dot(im[2], im[2]))
        );
        vec3 shapedNorm = normalize(im * (spunNorm * invScale2));

        vec3 centerWorld = (modelMatrix * vec4(centerLocal, 1.0)).xyz;
        float camDist = max(1e-11, length(cameraPosition - centerWorld));

        float rPhys = 3.6e-11 * (0.22 + sizeWeight * 2.5);
        float farFade = smoothstep(beltScalePc * 2600.0, beltScalePc * 420.0, camDist);
        float scaleRealism = mix(1.0, 0.085, uRealismMode);
        float rAdaptive = min(beltScalePc * 0.125, camDist * 0.0042) * sizeWeight * scaleRealism * (0.26 + 0.74 * farFade);
        float rockRadius = max(rPhys, rAdaptive);

        float starDistPc = max(uRefFluxPc * 0.15, length(centerLocal));
        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDistPc * starDistPc), 0.0012, 2.8);
        vFlux = mix(1.0, invSq, uRealismMode);

        vec3 finalLocal = centerLocal + shapedPos * rockRadius;
        vec4 wp = modelMatrix * vec4(finalLocal, 1.0);
        vec3 starWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;

        vWorldNormal = normalize(mat3(modelMatrix) * shapedNorm);
        vLightDir = normalize(starWorld - wp.xyz);
        vViewDir = normalize(cameraPosition - wp.xyz);

        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uStarTint;
      uniform float uRealismMode;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vLightDir;
      varying vec3 vViewDir;
      varying vec3 vBaseColor;
      varying float vSeed;
      varying float vFlux;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm3(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise3(p);
          p = p * 2.13 + vec3(1.9, 4.7, 7.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = normalize(vLocalPos) + vec3(fract(vSeed * 0.137) * 19.0, fract(vSeed * 0.293) * 13.0, fract(vSeed * 0.419) * 23.0);
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(vLightDir);
        vec3 V = normalize(vViewDir);

        float strata = fbm3(p * 4.6);
        float grain = fbm3(p * 17.5);
        float craterField = noise3(p * 10.5);
        float craterBowl = smoothstep(0.64, 0.84, craterField);
        float craterRim = smoothstep(0.54, 0.64, craterField) * (1.0 - craterBowl);

        // Perturb surface normal slightly with micro-crater & rocky fracture relief
        vec3 eps = vec3(0.06, 0.0, 0.0);
        vec3 grad = vec3(
          noise3(p * 11.0 + eps.xyy) - noise3(p * 11.0 - eps.xyy),
          noise3(p * 11.0 + eps.yxy) - noise3(p * 11.0 - eps.yxy),
          noise3(p * 11.0 + eps.yyx) - noise3(p * 11.0 - eps.yyx)
        );
        N = normalize(N - grad * 0.45);

        float ndotl = dot(N, L);
        float ndotv = max(0.08, dot(N, V));
        float wrapLight = smoothstep(-0.14, 0.92, ndotl);
        float ls = max(0.0, ndotl) / (max(0.06, ndotl) + ndotv + 0.18);
        float diffuse = mix(wrapLight * 0.85, ls * 1.62, 0.52);

        // Subtle opposition surge + Cassini-style backlit sunlit crescent rim on foreground boulders
        float cosPhase = clamp(dot(L, V), -1.0, 1.0);
        float opposition = 1.0 + 0.22 * pow(max(0.0, cosPhase), 6.0);
        float crescentRim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.3)
          * smoothstep(-0.35, 0.35, ndotl + 0.22)
          * smoothstep(0.15, -0.75, cosPhase) * 0.42;

        vec3 albedo = vBaseColor * (0.68 + 0.62 * (strata * 0.62 + grain * 0.38));
        albedo *= (1.0 - 0.28 * craterBowl);
        albedo += vBaseColor * 0.24 * craterRim;

        float isMetalOrIce = step(0.84, fract(vSeed * 3.71));
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 26.0) * (0.04 + 0.30 * isMetalOrIce) * smoothstep(0.0, 0.25, ndotl);

        float ambient = mix(0.065, 0.006, uRealismMode);
        vec3 lit = (albedo * (ambient + (1.14 * diffuse * opposition + crescentRim) * vFlux) + spec * vFlux) * uStarTint;
        // Strictly clamp below HDR bloom threshold (0.85) so asteroids never glow like stars
        lit = min(lit, vec3(0.68));
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

export function makeBeltRockImpostorMaterial({
  opaqueCutout = false,
  starColor = "#fff5e0",
  refFluxPc = 4.8481368e-6,
  realismMode = 0.0,
} = {}) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffffff), 0.55);
  return new THREE.ShaderMaterial({
    transparent: !opaqueCutout,
    depthWrite: opaqueCutout,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uStarTint: { value: tint },
      uOpaqueCutout: { value: opaqueCutout ? 1.0 : 0.0 },
      uRealismMode: { value: realismMode },
      uRefFluxPc: { value: refFluxPc },
    },
    vertexShader: `
      attribute vec3 color;
      attribute vec4 aRockMeta; // x: baseSizePx, y: refDistPc, z: seed, w: specWeight

      uniform float uPixelRatio;
      uniform float uOpaqueCutout;
      uniform float uRealismMode;
      uniform float uRefFluxPc;

      varying vec3 vColor;
      varying vec3 vLightView;
      varying float vSeed;
      varying float vSpec;
      varying float vAlpha;
      varying float vPointPx;
      varying float vFlux;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vColor = color;
        vSeed = aRockMeta.z;
        vSpec = aRockMeta.w;

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-10, -mv.z);
        float persp = clamp(aRockMeta.y / dist, 0.24, 10.5);
        float sizeScale = mix(1.0, 0.22, uRealismMode);
        float desiredPx = aRockMeta.x * persp * sizeScale * uPixelRatio;

        float starDistPc = max(uRefFluxPc * 0.15, length(position));
        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDistPc * starDistPc), 0.0012, 2.8);
        vFlux = mix(1.0, invSq, uRealismMode);

        if (uOpaqueCutout > 0.5) {
          if (uRealismMode > 0.5 && desiredPx < 0.55) {
            vAlpha = 0.0;
            vPointPx = 0.0;
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vAlpha = 1.0;
          vPointPx = clamp(desiredPx, 1.1, 52.0 * uPixelRatio);
        } else {
          vAlpha = pow(clamp(desiredPx * 1.12, mix(0.08, 0.012, uRealismMode), 1.0), 1.25);
          vPointPx = clamp(desiredPx, 1.0, 30.0 * uPixelRatio);
        }

        // Exact 3D direction from this asteroid toward host star at orrery origin (0,0,0), in camera view space
        vec3 starLocalDir = normalize(-position);
        vLightView = normalize((modelViewMatrix * vec4(starLocalDir, 0.0)).xyz);

        gl_PointSize = vPointPx;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uStarTint;
      uniform float uOpaqueCutout;
      uniform float uRealismMode;

      varying vec3 vColor;
      varying vec3 vLightView;
      varying float vSeed;
      varying float vSpec;
      varying float vAlpha;
      varying float vPointPx;
      varying float vFlux;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      float h21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        // View-aligned sprite coordinates: +x right, +y up
        vec2 p = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y) * 2.0;

        float spinDir = fract(vSeed * 3.7) > 0.5 ? 1.0 : -1.0;
        float spin = vSeed * 6.283185 + uTime * (0.06 + fract(vSeed * 11.3) * 0.20) * spinDir;
        float ca = cos(spin), sa = sin(spin);
        vec2 rp = mat2(ca, -sa, sa, ca) * p;

        // Irregular elongated triaxial aspect + multi-harmonic craggy asteroid boundary
        float detailBlend = smoothstep(1.35, 3.4, vPointPx);
        rp.y *= mix(1.0, 1.06 + 0.42 * fract(vSeed * 7.91), detailBlend);

        float ang = atan(rp.y, rp.x);
        float craggyR = 0.70
          + 0.14 * cos(ang * 2.0 + vSeed * 13.1)
          + 0.09 * sin(ang * 3.0 - vSeed * 27.4)
          + 0.055 * cos(ang * 5.0 + vSeed * 41.9)
          + 0.035 * sin(ang * 7.0 - vSeed * 19.3);
        float rMax = mix(0.94, craggyR, detailBlend);
        float rr = length(rp);
        if (rr > rMax) discard;

        float u = rr / max(0.08, rMax);
        float hz = sqrt(max(0.02, 1.0 - u * u));
        vec3 nBody = vec3(rp / max(0.08, rMax), hz);

        // Add rocky facets & crater bowls when resolved (> 2px)
        float texGrain = 0.5;
        float craterDark = 0.0;
        if (detailBlend > 0.02) {
          vec2 seedOff = vec2(fract(vSeed * 5.13) * 31.0, fract(vSeed * 9.77) * 47.0);
          float nA = n2(rp * 3.6 + seedOff);
          float nB = n2(rp * 8.5 + seedOff * 1.7);
          texGrain = nA * 0.62 + nB * 0.38;
          craterDark = smoothstep(0.65, 0.85, nB) * detailBlend;

          float dnx = n2(rp * 4.4 + vec2(0.09, 0.0) + seedOff) - n2(rp * 4.4 - vec2(0.09, 0.0) + seedOff);
          float dny = n2(rp * 4.4 + vec2(0.0, 0.09) + seedOff) - n2(rp * 4.4 - vec2(0.0, 0.09) + seedOff);
          nBody.xy -= vec2(dnx, dny) * (0.65 * detailBlend);
        }
        nBody = normalize(nBody);

        // Rotate surface normal XY back from spun body space into camera view space
        vec2 nViewXY = mat2(ca, sa, -sa, ca) * nBody.xy;
        vec3 N = normalize(vec3(nViewXY, nBody.z));
        vec3 L = normalize(vLightView);

        float ndotl = dot(N, L);
        float ndotv = max(0.10, N.z);
        float ls = max(0.0, ndotl) / (max(0.06, ndotl) + ndotv + 0.16);
        float diffuse = mix(max(0.0, ndotl), ls * 1.60, 0.48);

        // Integrated solar phase darkening + backlit sunlit crescent rim on foreground rocks
        float phaseFactor = smoothstep(-0.85, 0.65, L.z);
        float opposition = 1.0 + 0.24 * pow(max(0.0, L.z), 5.0);
        float rimCrescent = pow(clamp(u, 0.0, 1.0), 2.1)
          * smoothstep(-0.30, 0.38, ndotl + 0.24)
          * smoothstep(0.15, -0.75, L.z) * 0.46 * detailBlend;
        float amb = mix(0.068, 0.006, uRealismMode);
        float farAmb = mix(0.18, 0.015, uRealismMode);
        float effectiveLight = mix(
          farAmb + 0.70 * phaseFactor * vFlux,
          amb + (1.14 * diffuse * opposition + rimCrescent) * vFlux,
          max(0.42, detailBlend)
        );

        vec3 albedo = vColor * mix(1.0, 0.66 + 0.64 * texGrain, detailBlend) * (1.0 - 0.28 * craterDark);
        vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(N, H), 0.0), 22.0) * vSpec * smoothstep(0.0, 0.25, ndotl) * detailBlend * vFlux;

        vec3 col = (albedo * effectiveLight + vec3(spec * 0.32)) * uStarTint;
        col = min(col, vec3(0.64));

        float edgeAA = uOpaqueCutout > 0.5 ? 1.0 : smoothstep(1.0, mix(0.55, 0.86, detailBlend), u);
        gl_FragColor = vec4(col, vAlpha * edgeAA);
      }
    `,
  });
}

export function makeBeltVolumetricDustMaterial(
  starColor = "#fff5e0",
  { refFluxPc = 4.8481368e-6, realismMode = 0.0, isZodiacal = false } = {}
) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffe8c8), 0.38);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uViewportH: { value: window.innerHeight },
      uStarTint: { value: tint },
      uRealismMode: { value: realismMode },
      uRefFluxPc: { value: refFluxPc },
      uIsZodiacal: { value: isZodiacal ? 1.0 : 0.0 },
    },
    vertexShader: `
      attribute vec3 color;
      attribute vec4 aDustMeta; // x: worldRadiusPc, y: baseAlpha, z: seed, w: anisotropy

      uniform float uPixelRatio;
      uniform float uViewportH;
      uniform float uRealismMode;
      uniform float uRefFluxPc;
      uniform float uIsZodiacal;

      varying vec3 vColor;
      varying vec2 vTan2D;
      varying float vStretch;
      varying float vSeed;
      varying float vAlpha;
      varying float vPhaseScatter;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vColor = color;
        vSeed = aDustMeta.z;

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-10, -mv.z);

        float projFactor = projectionMatrix[1][1] * uViewportH * 0.5 * uPixelRatio;
        float rawPx = (aDustMeta.x * 2.0 * projFactor) / dist;
        float maxPx = 82.0 * uPixelRatio;
        gl_PointSize = clamp(rawPx, 2.2, maxPx);

        float starDistPc = max(uRefFluxPc * 0.06, length(position));
        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDistPc * starDistPc), 0.001, 4.5);
        float tauScale = uIsZodiacal > 0.5 ? mix(1.0, 0.52, uRealismMode) : mix(1.0, 0.075, uRealismMode);
        float fluxScale = uIsZodiacal > 0.5
          ? mix(1.0, clamp(pow(invSq, 0.65), 0.25, 2.2), uRealismMode)
          : mix(1.0, clamp(invSq * 1.4, 0.002, 1.4), uRealismMode);

        // Smooth lens fade when camera flies directly through a dust puff + far sub-pixel energy scaling
        float nearFade = smoothstep(aDustMeta.x * 0.25, aDustMeta.x * 2.1, dist);
        float farCoverage = clamp(rawPx / 2.6, 0.22, 1.0);
        float overClamp = clamp(rawPx / maxPx, 1.0, 4.5);
        vAlpha = aDustMeta.y * tauScale * nearFade * farCoverage / pow(overClamp, 0.42);

        // Project orbital tangent into screen space so dust wisps shear naturally along curved Keplerian orbits
        vec3 localTan = normalize(vec3(-position.z, 0.0, position.x) + vec3(1e-12, 0.0, 0.0));
        vec3 mvTan = (modelViewMatrix * vec4(localTan, 0.0)).xyz;
        float foreshorten = length(mvTan.xy) / max(1e-6, length(mvTan));
        vTan2D = normalize(vec2(mvTan.x, -mvTan.y) + vec2(1e-5, 0.0));
        vStretch = mix(1.0, aDustMeta.w, foreshorten);

        // Henyey-Greenstein forward + Gegenschein back-scatter solar dust phase function
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 starWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 photonDir = normalize(wp - starWorld);
        vec3 toCamDir = normalize(cameraPosition - wp);
        float cosTheta = clamp(dot(photonDir, toCamDir), -1.0, 1.0);
        float g = uIsZodiacal > 0.5 ? 0.58 : 0.48;
        float hgFwd = (1.0 - g * g) / pow(max(0.08, 1.0 + g * g - 2.0 * g * cosTheta), 1.5);
        float gegenschein = uIsZodiacal > 0.5 ? 0.22 * pow(max(0.0, -cosTheta), 8.0) : 0.0;
        vPhaseScatter = clamp(0.62 + 0.34 * hgFwd + gegenschein, 0.55, 2.05) * fluxScale;

        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uStarTint;

      varying vec3 vColor;
      varying vec2 vTan2D;
      varying float vStretch;
      varying float vSeed;
      varying float vAlpha;
      varying float vPhaseScatter;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      float h21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        if (vAlpha < 0.002) discard;

        vec2 uv = (gl_PointCoord - vec2(0.5)) * 2.0;
        vec2 perp2D = vec2(-vTan2D.y, vTan2D.x);
        float uMajor = dot(uv, vTan2D);
        float uMinor = dot(uv, perp2D) * vStretch;
        float rEllip = length(vec2(uMajor, uMinor));
        if (rEllip > 1.0) discard;

        vec2 seedOff = vec2(vSeed * 23.7, vSeed * 11.3);
        vec2 flowUv = vec2(uMajor * 2.1, uMinor * 3.4) + seedOff;
        float w1 = n2(flowUv);
        float w2 = n2(flowUv * 2.35 + vec2(w1 * 0.85, -w1 * 0.65));
        float w3 = n2(flowUv * 4.8 + vec2(3.1, 7.4));
        float wisp = w1 * 0.50 + w2 * 0.34 + w3 * 0.16;

        float radial = pow(1.0 - rEllip, 1.85);
        float alpha = radial * smoothstep(0.20, 0.84, wisp) * vAlpha;
        if (alpha < 0.0015) discard;

        vec3 dustCol = vColor * uStarTint * vPhaseScatter * (0.78 + 0.38 * wisp);
        dustCol = min(dustCol, vec3(0.58));
        gl_FragColor = vec4(dustCol, alpha);
      }
    `,
  });
}

export function makeBeltDustVeilMaterial({
  innerAu,
  outerAu,
  beltKind = 0,
  auToPc,
  refFluxPc = 4.8481368e-6,
  realismMode = 0.0,
  starColor = "#fff5e0",
  innerColor = "#9a7b5c",
  outerColor = "#57534e",
  opacity = 0.16,
}) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffe8c8), 0.35);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uInnerAu: { value: innerAu },
      uOuterAu: { value: outerAu },
      uBeltKind: { value: beltKind },
      uAuToPc: { value: auToPc },
      uRefFluxPc: { value: refFluxPc },
      uRealismMode: { value: realismMode },
      uStarTint: { value: tint },
      uInnerCol: { value: new THREE.Color(innerColor) },
      uOuterCol: { value: new THREE.Color(outerColor) },
      uOpacity: { value: opacity },
    },
    vertexShader: `
      attribute float aLayerWeight;

      varying vec3 vBeltLocal;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vStarWorld;
      varying float vLayerWeight;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLayerWeight = aLayerWeight;
        vBeltLocal = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vStarWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uInnerAu;
      uniform float uOuterAu;
      uniform float uBeltKind;
      uniform float uAuToPc;
      uniform float uRefFluxPc;
      uniform float uRealismMode;
      uniform vec3 uStarTint;
      uniform vec3 uInnerCol;
      uniform vec3 uOuterCol;
      uniform float uOpacity;

      varying vec3 vBeltLocal;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vStarWorld;
      varying float vLayerWeight;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      float h21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      // Periodic azimuthal noise so there is never a seam at +-PI
      float beltStreamNoise(float rNorm, float ang) {
        vec2 c1 = vec2(cos(ang * 2.0), sin(ang * 2.0)) * 1.4 + vec2(rNorm * 9.5, rNorm * 4.2);
        vec2 c2 = vec2(cos(ang * 5.0 + rNorm * 3.5), sin(ang * 5.0 + rNorm * 3.5)) * 1.8 + vec2(rNorm * 22.0, 3.7);
        return 0.58 * n2(c1) + 0.42 * n2(c2);
      }

      float gapNotch(float r, float center, float halfW, float depth) {
        float x = (r - center) / halfW;
        return 1.0 - depth * exp(-x * x);
      }

      void main() {
        #include <logdepthbuf_fragment>
        float rAu = length(vBeltLocal.xz) / uAuToPc;
        if (rAu <= uInnerAu || rAu >= uOuterAu) discard;

        float span = max(0.01, uOuterAu - uInnerAu);
        float t = clamp((rAu - uInnerAu) / span, 0.0, 1.0);
        float ang = atan(vBeltLocal.z, vBeltLocal.x);

        float profile = 1.0;
        if (uBeltKind < 0.5) {
          // Sol Main Asteroid Belt: Hungaria taper, Zones I-III, Kirkwood resonance gaps & IRAS family dust bands
          profile = smoothstep(1.86, 2.18, rAu) * (1.0 - smoothstep(3.18, 3.68, rAu));
          profile *= gapNotch(rAu, 2.065, 0.030, 0.72); // 4:1
          profile *= gapNotch(rAu, 2.502, 0.036, 0.86); // 3:1 Alinda
          profile *= gapNotch(rAu, 2.825, 0.032, 0.82); // 5:2
          profile *= gapNotch(rAu, 2.958, 0.024, 0.65); // 7:3
          profile *= gapNotch(rAu, 3.278, 0.045, 0.80); // 2:1 Hecuba
          // Collisional family dust band enhancements (Vesta/Flora, Eunomia, Koronis, Eos, Themis)
          float bands = 1.0
            + 0.28 * exp(-pow((rAu - 2.36) / 0.11, 2.0))
            + 0.32 * exp(-pow((rAu - 2.66) / 0.12, 2.0))
            + 0.35 * exp(-pow((rAu - 3.01) / 0.09, 2.0))
            + 0.30 * exp(-pow((rAu - 3.14) / 0.10, 2.0));
          profile *= bands * 0.76;
        } else if (uBeltKind < 1.5) {
          // Sol Kuiper Belt & Scattered Disk: Neptune clearing, Plutinos, Cold Classical core, 47.8 AU Kuiper Cliff + scattered halo
          float classical = smoothstep(29.8, 37.5, rAu) * (1.0 - smoothstep(46.8, 49.0, rAu));
          float coldCore = 0.55 * exp(-pow((rAu - 44.5) / 2.6, 2.0));
          float scattered = 0.34 * smoothstep(44.0, 50.0, rAu) * (1.0 - smoothstep(56.0, 82.0, rAu));
          profile = classical * 0.75 + coldCore + scattered;
          profile *= gapNotch(rAu, 36.5, 0.75, 0.38);
          profile *= gapNotch(rAu, 40.6, 0.70, 0.42);
        } else if (uBeltKind < 2.5) {
          // Circumstellar debris / exoplanetary asteroid belt: sculpted inner edge + blown-out outer dust tail + resonance sub-gap
          profile = smoothstep(0.0, 0.20, t) * pow(1.0 - smoothstep(0.38, 1.0, t), 1.35);
          profile *= gapNotch(t, 0.44, 0.038, 0.62);
          profile *= gapNotch(t, 0.68, 0.030, 0.48);
        } else {
          // BeltKind 3: Poynting-Robertson inward Zodiacal Light dust cone (Helios/COBE DIRBE r^-1.35 law + F-corona sublimation inner boundary + 1 AU Earth resonant ring)
          float subFade = smoothstep(uInnerAu, uInnerAu * 2.4 + 0.03, rAu);
          float outerMerge = 1.0 - smoothstep(uOuterAu * 0.72, uOuterAu, rAu);
          float rRefAu = max(0.03, uRefFluxPc / uAuToPc);
          float powerLaw = pow(clamp(rRefAu / max(0.05, rAu), 0.12, 5.2), 1.15) * 0.42;
          float earthResRing = 0.14 * exp(-pow((rAu - rRefAu) / (0.08 * rRefAu), 2.0));
          profile = subFade * outerMerge * (powerLaw + earthResRing);
        }

        float streams = beltStreamNoise(t, ang);
        float ringlets = uBeltKind > 2.5 ? (0.92 + 0.08 * sin(t * 24.0 + streams * 1.5)) : (0.80 + 0.20 * sin(t * 46.0 + streams * 2.6));
        float density = profile * ringlets * (uBeltKind > 2.5 ? (0.78 + 0.34 * streams) : (0.62 + 0.58 * streams));
        if (density < 0.003) discard;

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max(1e-10, length(toCam));
        vec3 V = toCam / camDist;
        // Dissolve flat slice smoothly at grazing edge-on angles so 3D volumetric dust puffs provide edge-on thickness
        float tiltFade = smoothstep(0.025, 0.20, abs(dot(normalize(vWorldNormal), V)));
        // Dissolve slice when camera dives very close to midplane so 3D particles surround the camera cleanly
        float beltWidthPc = span * uAuToPc;
        float closeFade = smoothstep(beltWidthPc * 0.035, beltWidthPc * 0.26, camDist);

        vec3 photonDir = normalize(vWorldPos - vStarWorld);
        float cosTheta = clamp(dot(photonDir, V), -1.0, 1.0);
        float g = uBeltKind > 2.5 ? 0.58 : 0.46;
        float hg = (1.0 - g * g) / pow(max(0.10, 1.0 + g * g - 2.0 * g * cosTheta), 1.5);
        float gegenschein = uBeltKind > 2.5 ? 0.20 * pow(max(0.0, -cosTheta), 8.0) : 0.0;
        float phase = clamp(0.65 + 0.32 * hg + gegenschein, 0.58, 1.95);

        float starDistPc = max(uRefFluxPc * 0.08, length(vBeltLocal));
        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDistPc * starDistPc), 0.001, 3.8);
        float tauScale = uBeltKind > 2.5 ? mix(1.0, 0.55, uRealismMode) : mix(1.0, 0.07, uRealismMode);
        float fluxScale = uBeltKind > 2.5
          ? mix(1.0, clamp(pow(invSq, 0.55), 0.25, 2.0), uRealismMode)
          : mix(1.0, clamp(invSq * 1.4, 0.002, 1.4), uRealismMode);

        vec3 baseCol = mix(uInnerCol, uOuterCol, smoothstep(0.12, 0.85, t));
        vec3 col = min(baseCol * uStarTint * phase * fluxScale * (0.84 + 0.30 * streams), vec3(0.58));
        float alpha = density * uOpacity * tauScale * vLayerWeight * tiltFade * closeFade;
        if (alpha < 0.0012) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function makePlanetaryRingMaterial({
  profileId = 0,
  planetRadius,
  starRadius,
  refFluxPc = 4.8481368e-6,
  realismMode = 0.0,
  ringTex = null,
  starColor = "#fff5e0",
  seed = 1.0,
}) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffffff), 0.52);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uProfile: { value: profileId },
      uPlanetRadius: { value: planetRadius },
      uPlanetPos: { value: new THREE.Vector3() },
      uStarPos: { value: new THREE.Vector3() },
      uStarRadius: { value: starRadius },
      uRefFluxPc: { value: refFluxPc },
      uRealismMode: { value: realismMode },
      uStarTint: { value: tint },
      uRingTex: { value: ringTex },
      uHasTex: { value: ringTex ? 1.0 : 0.0 },
      uSeed: { value: seed },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uProfile;
      uniform float uPlanetRadius;
      uniform vec3 uPlanetPos;
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform float uRefFluxPc;
      uniform float uRealismMode;
      uniform vec3 uStarTint;
      uniform sampler2D uRingTex;
      uniform float uHasTex;
      uniform float uSeed;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      float bandBox(float r, float rIn, float rOut, float feather) {
        return smoothstep(rIn - feather, rIn + feather, r) * (1.0 - smoothstep(rOut - feather, rOut + feather, r));
      }
      float narrowRing(float r, float center, float halfW) {
        float x = (r - center) / max(1e-4, halfW);
        return exp(-x * x * 1.45);
      }
      float angWrap(float a, float center) {
        float d = mod(a - center + 3.14159265, 6.2831853) - 3.14159265;
        return abs(d);
      }

      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vLocalPos.xz) / max(1e-13, uPlanetRadius);
        float ang = atan(-vLocalPos.z, vLocalPos.x);

        vec3 albedo = vec3(0.75);
        float alpha = 0.0;
        float dustFrac = 0.25; // 0 = cm-m ice/carbon boulders (back-scattering), 1 = micron dust (Mie forward-scattering)
        float lowTauDust = 0.0; // 1 = extremely tenuous tau<<0.01 dust ring that dims strongly in Strict Optical

        if (uProfile < 0.5) {
          // 0: SATURN — 95-99% pure crystalline water-ice boulders (D, C, B, Cassini Div, A, F) + G & blue Enceladus E-ring ice mist
          if (r >= 1.18 && r <= 2.35 && uHasTex > 0.5) {
            float u = clamp((r - 1.18) / (2.35 - 1.18), 0.0, 1.0);
            vec4 tex = texture2D(uRingTex, vec2(u, 0.5));
            float waves = 0.90 + 0.10 * sin(r * 210.0) * cos(r * 73.0);
            // Warm cream crystalline ice in B/A, dirtier carbonaceous-ice tint in C ring
            float cRingMask = 1.0 - smoothstep(1.48, 1.56, r);
            vec3 iceTone = mix(vec3(0.92, 0.86, 0.75), vec3(0.58, 0.54, 0.49), cRingMask * 0.65);
            albedo = mix(tex.rgb * 1.18, iceTone, 0.48) * waves;
            alpha = tex.a * 0.94;
            // Carve crisp Encke (2.215 R_S) & Keeler (2.263 R_S) gaps in outer A ring
            alpha *= 1.0 - 0.82 * exp(-pow((r - 2.215) / 0.0045, 2.0));
            alpha *= 1.0 - 0.75 * exp(-pow((r - 2.263) / 0.0025, 2.0));
            dustFrac = 0.10;
          }
          // Inner dusty D Ring (1.11 - 1.23 R_S)
          float dRing = bandBox(r, 1.11, 1.23, 0.025) * (0.5 + 0.5 * sin(r * 160.0));
          if (dRing > 0.001) {
            albedo = mix(albedo, vec3(0.62, 0.58, 0.52), 1.0 - clamp(alpha * 4.0, 0.0, 1.0));
            alpha = max(alpha, dRing * 0.055);
            dustFrac = max(dustFrac, 0.75 * (1.0 - clamp(alpha * 3.0, 0.0, 1.0)));
          }
          // Braided narrow F Ring (2.322 R_S, shepherded by Prometheus & Pandora)
          float fBraid = narrowRing(r, 2.322 + 0.0025 * sin(ang * 5.0), 0.0055);
          if (fBraid > 0.01) {
            albedo = mix(albedo, vec3(0.88, 0.86, 0.82), fBraid * 0.7);
            alpha = max(alpha, fBraid * 0.34);
            dustFrac = mix(dustFrac, 0.72, fBraid);
          }
          // Faint G Ring (2.75 - 2.86 R_S) & Enceladus blue sub-micron water-ice E Ring (3.0 - 4.6 R_S, peaking at 3.95 R_S)
          float gRing = narrowRing(r, 2.79, 0.045) * 0.045;
          float eRing = exp(-pow((r - 3.95) / 0.52, 2.0)) * bandBox(r, 2.95, 4.65, 0.25) * 0.075;
          if (gRing + eRing > 0.001 && alpha < 0.05) {
            albedo = mix(vec3(0.72, 0.76, 0.82), vec3(0.56, 0.76, 0.96), clamp(eRing / max(1e-4, gRing + eRing), 0.0, 1.0));
            alpha = max(alpha, gRing + eRing);
            dustFrac = 0.92;
            lowTauDust = 0.85;
          }
        } else if (uProfile < 1.5) {
          // 1: JUPITER — Microscopic dark reddish-brown silicate rock dust (Halo, Main, Amalthea & Thebe Gossamer; zero ice)
          float halo = bandBox(r, 1.25, 1.72, 0.045) * 0.085;
          float mainR = bandBox(r, 1.718, 1.806, 0.010) * (0.24 + 0.05 * sin(r * 240.0));
          // Metis notch at 1.792 R_J
          mainR *= 1.0 - 0.35 * exp(-pow((r - 1.792) / 0.005, 2.0));
          float amalthea = bandBox(r, 1.806, 2.54, 0.04) * 0.052;
          float thebe = bandBox(r, 2.54, 3.10, 0.06) * 0.024;

          albedo = vec3(0.49, 0.35, 0.27);
          alpha = halo + mainR + amalthea + thebe;
          dustFrac = 0.95;
          lowTauDust = 0.92;
        } else if (uProfile < 2.5) {
          // 2: URANUS — 13 rings: JWST Zeta dust, 9 razor-sharp radiation-blackened carbon/tholin boulder rings + dusty Nu & blue water-ice Mu
          float zeta = bandBox(r, 1.39, 1.61, 0.035) * (0.075 + 0.02 * sin(r * 130.0));

          // Narrow dark boulder rings: 6, 5, 4, alpha, beta, eta, gamma, delta, and eccentric asymmetric epsilon
          float r6 = narrowRing(r, 1.637, 0.0045) * 0.36;
          float r5 = narrowRing(r, 1.652, 0.0045) * 0.38;
          float r4 = narrowRing(r, 1.666, 0.0045) * 0.38;
          float rAlpha = narrowRing(r, 1.750, 0.0065) * 0.54;
          float rBeta = narrowRing(r, 1.787, 0.0065) * 0.50;
          float rEta = narrowRing(r, 1.846, 0.0050) * 0.36;
          float rGamma = narrowRing(r, 1.863, 0.0050) * 0.52;
          float rDelta = narrowRing(r, 1.890, 0.0060) * 0.54;
          float rLambda = narrowRing(r, 1.957, 0.0055) * 0.16;

          // Asymmetric Epsilon ring: wider & denser at apoapsis than periapsis!
          float epsCenter = 2.001 + 0.015 * cos(ang - 0.6);
          float epsHalfW = 0.008 + 0.013 * (0.5 + 0.5 * cos(ang - 0.6));
          float rEps = narrowRing(r, epsCenter, epsHalfW) * 0.82;

          float darkBoulders = clamp(r6 + r5 + r4 + rAlpha + rBeta + rEta + rGamma + rDelta + rEps, 0.0, 0.88);
          float nuDust = exp(-pow((r - 2.68) / 0.085, 2.0)) * 0.065;
          float muBlueIce = exp(-pow((r - 3.76) / 0.22, 2.0)) * bandBox(r, 3.30, 4.10, 0.16) * 0.085;

          if (muBlueIce > darkBoulders && muBlueIce > nuDust && r > 3.1) {
            // Outer Mu ring: pure sub-micron blue water ice fed by moon Mab (JWST/Hubble)
            albedo = vec3(0.48, 0.72, 0.96);
            alpha = muBlueIce;
            dustFrac = 0.92;
            lowTauDust = 0.82;
          } else if (nuDust > darkBoulders && r > 2.3) {
            // Nu ring: reddish dusty organics & rock
            albedo = vec3(0.46, 0.32, 0.28);
            alpha = nuDust;
            dustFrac = 0.88;
            lowTauDust = 0.82;
          } else if (darkBoulders > zeta + rLambda) {
            // Radiation-blackened amorphous carbon / organic-coated boulders (charcoal-graphite)
            albedo = vec3(0.28, 0.29, 0.32);
            alpha = darkBoulders;
            dustFrac = 0.14;
            lowTauDust = 0.0;
          } else {
            // Zeta & Lambda warm charcoal-reddish dust
            albedo = vec3(0.42, 0.33, 0.31);
            alpha = zeta + rLambda;
            dustFrac = 0.90;
            lowTauDust = 0.78;
          }
        } else if (uProfile < 3.5) {
          // 3: NEPTUNE — Dark reddish irradiated organic tholin dust & 5 clumpy Adams Ring Arcs
          float galle = exp(-pow((r - 1.69) / 0.055, 2.0)) * 0.065;
          float leVerrier = narrowRing(r, 2.148, 0.0085) * 0.24;
          float lassell = bandBox(r, 2.155, 2.315, 0.018) * 0.055;
          float arago = narrowRing(r, 2.312, 0.007) * 0.11;

          // Adams Ring (2.541 R_N) + 5 Galatea-trapped clumpy arcs (Courage, Liberte, Egalite 1&2, Fraternite)
          float adamsBase = narrowRing(r, 2.541, 0.0085);
          float arcs = exp(-pow(angWrap(ang, 0.42) / 0.055, 2.0)) * 0.65   // Courage
                     + exp(-pow(angWrap(ang, 0.58) / 0.075, 2.0)) * 0.90   // Liberte
                     + exp(-pow(angWrap(ang, 0.76) / 0.065, 2.0)) * 0.85   // Egalite 1
                     + exp(-pow(angWrap(ang, 0.88) / 0.065, 2.0)) * 0.85   // Egalite 2
                     + exp(-pow(angWrap(ang, 1.08) / 0.115, 2.0)) * 1.00;  // Fraternite (longest/brightest)
          float adams = adamsBase * (0.11 + 0.62 * clamp(arcs, 0.0, 1.1));

          albedo = mix(vec3(0.42, 0.30, 0.27), vec3(0.56, 0.40, 0.35), clamp(arcs, 0.0, 1.0));
          alpha = clamp(galle + leVerrier + lassell + arago + adams, 0.0, 0.78);
          dustFrac = mix(0.88, 0.55, clamp(arcs, 0.0, 1.0));
          lowTauDust = mix(0.82, 0.30, clamp(arcs, 0.0, 1.0));
        } else if (uProfile < 4.5) {
          // 4: HAUMEA — 3:1 Spin-Orbit Resonance Ring (~2.80 R_H), crystalline water ice + silicate/organics
          float hRing = bandBox(r, 2.71, 2.89, 0.022) * (0.58 + 0.12 * sin(r * 190.0));
          albedo = vec3(0.76, 0.80, 0.86);
          alpha = hRing;
          dustFrac = 0.18;
        } else if (uProfile < 5.5) {
          // 5: 50000 QUAOAR — Beyond-Roche twin crystalline water-ice & methane-tholin clumpy rings Q2R (4.52 R_Q) & Q1R (7.36 R_Q)
          float q2Var = 0.55 + 0.45 * cos(ang - 1.1);
          float q2r = narrowRing(r, 4.52, 0.045) * 0.28 * q2Var;

          float q1Arc = 0.16 + 0.84 * exp(-pow(angWrap(ang, -0.75) / 0.32, 2.0));
          float q1r = narrowRing(r, 7.36, 0.055) * 0.68 * q1Arc;

          albedo = mix(vec3(0.62, 0.58, 0.56), vec3(0.82, 0.86, 0.92), clamp(q1Arc, 0.0, 1.0));
          alpha = clamp(q2r + q1r, 0.0, 0.76);
          dustFrac = 0.32;
          lowTauDust = mix(0.55, 0.15, clamp(q1Arc, 0.0, 1.0));
        } else if (uProfile < 6.5) {
          // 6: 10199 CHARIKLO — Twin razor-sharp rings Oiapoque (C1R, 3.09 R_C) & Chui (C2R, 3.22 R_C), 20% crystalline water ice + 80% dark silicates
          float c1r = bandBox(r, 3.05, 3.135, 0.012) * 0.62;
          float c2r = narrowRing(r, 3.22, 0.018) * 0.26;
          albedo = vec3(0.52, 0.53, 0.56);
          alpha = clamp(c1r + c2r, 0.0, 0.68);
          dustFrac = 0.16;
        } else if (uProfile < 7.5) {
          // 7: COLD EXOPLANET CRYSTALLINE WATER-ICE RING SYSTEM
          float mainBands = bandBox(r, 1.32, 2.36, 0.04);
          float waves = 0.72 + 0.28 * sin(r * 145.0 + uSeed * 9.0) * cos(r * 53.0 - uSeed * 4.0);
          float gapA = 1.0 - 0.88 * exp(-pow((r - (1.74 + 0.12 * fract(uSeed * 3.1))) / 0.032, 2.0));
          float gapB = 1.0 - 0.72 * exp(-pow((r - 2.14) / 0.016, 2.0));
          float outerF = narrowRing(r, 2.45, 0.014) * 0.32;
          albedo = mix(vec3(0.76, 0.80, 0.86), vec3(0.92, 0.88, 0.80), 0.5 + 0.5 * sin(r * 38.0 + uSeed));
          alpha = clamp(mainBands * waves * gapA * gapB * 0.78 + outerF, 0.0, 0.86);
          dustFrac = 0.16;
        } else {
          // 8: DUSTY / CIRCUMPLANETARY SILICATE-ORGANIC EXOPLANET RING SYSTEM (PDS 70 c / temperate giant)
          float disk = bandBox(r, 1.38, 2.85, 0.08) * pow(max(0.05, 1.0 - (r - 1.38) / 1.6), 0.65);
          float ringlets = 0.68 + 0.32 * sin(r * 95.0 + uSeed * 13.0);
          float gap = 1.0 - 0.75 * exp(-pow((r - 2.05) / 0.045, 2.0));
          albedo = mix(vec3(0.52, 0.39, 0.31), vec3(0.38, 0.33, 0.31), clamp((r - 1.38) / 1.47, 0.0, 1.0));
          alpha = clamp(disk * ringlets * gap * 0.42, 0.0, 0.65);
          dustFrac = 0.78;
          lowTauDust = 0.45;
        }

        if (alpha < 0.0015) discard;

        // Exact analytical 3D planet-sphere occlusion (immune to Three.js logdepthbuf 1.0+w Float32 underflow at 1e-9 pcplanet scale!)
        vec3 camToFrag = vWorldPos - cameraPosition;
        float fragDist = max(1e-13, length(camToFrag));
        vec3 rayDir = camToFrag / fragDist;
        vec3 camToPlanet = uPlanetPos - cameraPosition;
        float tCam = dot(camToPlanet, rayDir);
        if (tCam > 0.0) {
          float d2Cam = max(0.0, dot(camToPlanet, camToPlanet) - tCam * tCam);
          float r2 = uPlanetRadius * uPlanetRadius;
          if (d2Cam < r2) {
            float tHit = tCam - sqrt(r2 - d2Cam);
            if (fragDist > tHit) {
              float limbAA = smoothstep(uPlanetRadius * 0.992, uPlanetRadius * 1.001, sqrt(d2Cam));
              alpha *= limbAA;
              if (alpha < 0.0015) discard;
            }
          }
        }

        // Strict Optical realism: 1/r^2 solar distance flux + tenuous optical depth attenuation on low-tau dust rings
        vec3 toStar = uStarPos - vWorldPos;
        float starDist = max(1e-10, length(toStar));
        vec3 L = toStar / starDist;
        vec3 V = normalize(cameraPosition - vWorldPos);

        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDist * starDist), 0.002, 2.8);
        float fluxScale = mix(1.0, invSq, uRealismMode);
        float tauRealism = mix(1.0, mix(1.0, 0.12, lowTauDust), uRealismMode);
        alpha *= tauRealism;
        if (alpha < 0.001) discard;

        // Exact 3D Planet-Cast Night Shadow with finite solar angular penumbra
        vec3 toPlanet = uPlanetPos - vWorldPos;
        float tProj = dot(toPlanet, L);
        float planetShadow = 1.0;
        if (tProj > 0.0) {
          float perp2 = max(0.0, dot(toPlanet, toPlanet) - tProj * tProj);
          float perpDist = sqrt(perp2);
          float penumbra = max(uPlanetRadius * 0.025, uStarRadius * (tProj / starDist));
          planetShadow = smoothstep(uPlanetRadius - penumbra, uPlanetRadius + penumbra, perpDist);
        }

        // Phase function: boulders peak in back-scatter (opposition), micron dust flares in forward Mie scatter
        vec3 photonDir = -L;
        float cosTheta = clamp(dot(photonDir, V), -1.0, 1.0);
        float gFwd = 0.64;
        float mieFwd = (1.0 - gFwd * gFwd) / pow(max(0.08, 1.0 + gFwd * gFwd - 2.0 * gFwd * cosTheta), 1.5);
        float dustPhase = clamp(0.42 + 0.36 * mieFwd, 0.38, 2.45);
        float boulderBack = 0.72 + 0.42 * smoothstep(-0.3, 1.0, -cosTheta) + 0.22 * pow(max(0.0, -cosTheta), 6.0);
        float phase = mix(boulderBack, dustPhase, dustFrac);

        // Oblique sun-elevation illumination on ring sheet + translucent multiple-scattering floor
        float sinSunElev = abs(dot(normalize(vWorldNormal), L));
        float sheetIllum = mix(0.44 + 0.72 * pow(sinSunElev, 0.48), 0.78 + 0.35 * sinSunElev, dustFrac);

        float planetShine = mix(0.028, 0.004, uRealismMode);
        vec3 lit = albedo * uStarTint * phase * sheetIllum * fluxScale * mix(planetShine, 1.0, planetShadow);
        lit = min(lit, vec3(0.80));

        gl_FragColor = vec4(lit, alpha);
      }
    `,
  });
}

export function makePlanetaryRingParticleMaterial({
  planetRadius,
  starRadius,
  refFluxPc = 4.8481368e-6,
  realismMode = 0.0,
  starColor = "#fff5e0",
}) {
  const tint = new THREE.Color(starColor).lerp(new THREE.Color(0xffffff), 0.52);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uPlanetRadius: { value: planetRadius },
      uPlanetPos: { value: new THREE.Vector3() },
      uStarPos: { value: new THREE.Vector3() },
      uStarRadius: { value: starRadius },
      uRefFluxPc: { value: refFluxPc },
      uRealismMode: { value: realismMode },
      uStarTint: { value: tint },
    },
    vertexShader: `
      attribute vec3 color;
      attribute vec4 aRingMeta; // x: basePx, y: baseAlpha, z: seed, w: dustFrac (0=boulder, 1=micron dust)

      uniform float uPixelRatio;
      uniform float uPlanetRadius;
      uniform vec3 uPlanetPos;
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform float uRefFluxPc;
      uniform float uRealismMode;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vSeed;
      varying float vDustFrac;
      varying float vLightFactor;
      varying float vPointPx;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vColor = color;
        vSeed = aRingMeta.z;
        vDustFrac = aRingMeta.w;

        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        float dist = max(1e-12, -mv.z);

        // Fade in smoothly as camera approaches within ~350 planet radii so planet-scale views resolve millions-looking ring particles
        float nearSystemFade = 1.0 - smoothstep(uPlanetRadius * 140.0, uPlanetRadius * 360.0, dist);
        float persp = clamp((uPlanetRadius * 5.2) / dist, 0.25, 11.0);
        float desiredPx = aRingMeta.x * persp * uPixelRatio;
        vPointPx = clamp(desiredPx, 1.0, 26.0 * uPixelRatio);

        // Exact analytical 3D planet-sphere occlusion at sub-parsec close-up scale
        vec3 camToFrag = wp.xyz - cameraPosition;
        float fragDist = max(1e-13, length(camToFrag));
        vec3 rayDir = camToFrag / fragDist;
        vec3 camToPlanet = uPlanetPos - cameraPosition;
        float tCam = dot(camToPlanet, rayDir);
        float planetVis = 1.0;
        if (tCam > 0.0) {
          float d2Cam = max(0.0, dot(camToPlanet, camToPlanet) - tCam * tCam);
          float r2 = uPlanetRadius * uPlanetRadius;
          if (d2Cam < r2 && fragDist > tCam - sqrt(r2 - d2Cam)) {
            planetVis = 0.0;
          }
        }

        vec3 toStar = uStarPos - wp.xyz;
        float starDist = max(1e-10, length(toStar));
        vec3 L = toStar / starDist;
        vec3 V = normalize(cameraPosition - wp.xyz);

        // Exact 3D Planet-Cast Night Shadow on every 3D ring particle
        vec3 toPlanet = uPlanetPos - wp.xyz;
        float tProj = dot(toPlanet, L);
        float planetShadow = 1.0;
        if (tProj > 0.0) {
          float perp2 = max(0.0, dot(toPlanet, toPlanet) - tProj * tProj);
          float perpDist = sqrt(perp2);
          float penumbra = max(uPlanetRadius * 0.025, uStarRadius * (tProj / starDist));
          planetShadow = smoothstep(uPlanetRadius - penumbra, uPlanetRadius + penumbra, perpDist);
        }

        float cosTheta = clamp(dot(-L, V), -1.0, 1.0);
        float gFwd = 0.62;
        float mieFwd = (1.0 - gFwd * gFwd) / pow(max(0.08, 1.0 + gFwd * gFwd - 2.0 * gFwd * cosTheta), 1.5);
        float dustPhase = clamp(0.40 + 0.36 * mieFwd, 0.35, 2.40);
        float boulderPhase = 0.45 + 0.72 * smoothstep(-0.6, 0.9, -cosTheta) + 0.25 * pow(max(0.0, -cosTheta), 5.0);
        float phase = mix(boulderPhase, dustPhase, vDustFrac);

        float invSq = clamp((uRefFluxPc * uRefFluxPc) / (starDist * starDist), 0.002, 2.8);
        float fluxScale = mix(1.0, invSq, uRealismMode);
        float tauScale = mix(1.0, mix(0.85, 0.14, vDustFrac), uRealismMode);

        float subPxCoverage = pow(clamp(desiredPx, 0.10, 1.0), 1.2);
        vAlpha = aRingMeta.y * nearSystemFade * subPxCoverage * tauScale * planetVis;
        vLightFactor = phase * fluxScale * mix(mix(0.025, 0.004, uRealismMode), 1.0, planetShadow);

        gl_PointSize = (nearSystemFade > 0.005 && planetVis > 0.5) ? vPointPx : 0.0;
        gl_Position = (nearSystemFade > 0.005 && planetVis > 0.5) ? (projectionMatrix * mv) : vec4(2.0, 2.0, 2.0, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uStarTint;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vSeed;
      varying float vDustFrac;
      varying float vLightFactor;
      varying float vPointPx;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      void main() {
        #include <logdepthbuf_fragment>
        if (vAlpha < 0.002) discard;

        vec2 p = (gl_PointCoord - vec2(0.5)) * 2.0;
        float r = length(p);
        if (vDustFrac > 0.55) {
          // Soft micron-dust mote / ice-plume puff
          if (r > 1.0) discard;
          float puff = pow(1.0 - r, 1.75);
          vec3 col = min(vColor * uStarTint * vLightFactor, vec3(0.76));
          gl_FragColor = vec4(col, vAlpha * puff);
        } else {
          // Crisp irregular water-ice snowball / carbon-coated ring boulder
          float ang = atan(p.y, p.x);
          float detail = smoothstep(1.4, 3.2, vPointPx);
          float rMax = mix(0.95, 0.74 + 0.15 * cos(ang * 2.0 + vSeed * 13.0) + 0.10 * sin(ang * 3.0 - vSeed * 21.0), detail);
          if (r > rMax) discard;
          float edge = smoothstep(rMax, rMax * 0.65, r);
          float facet = 0.85 + 0.30 * (1.0 - (r / max(0.1, rMax)));
          vec3 col = min(vColor * uStarTint * vLightFactor * facet, vec3(0.80));
          gl_FragColor = vec4(col, vAlpha * mix(0.85, 1.0, detail) * edge);
        }
      }
    `,
  });
}
