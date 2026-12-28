import * as THREE from "../../../vendor/three.module.min.js";
import {
  buildTileable3DNoiseTexture,
  buildHybridNebulaFromImage,
} from "../HybridNebulaEngine.js";

/**
 * Crab Nebula (M1 / SN 1054) — Hybrid 4K Hubble 3D Curl-Noise Filament Cage +
 * Physically-Based 3D Volumetric Raymarched Synchrotron Pulsar Core.
 */

const CORE_CX = 0.080;
const CORE_CY = 0.048;
const EARTH_DIST_MULT = 3.05;

function createCrabSynchrotronCoreVolume(radiusPc, seed, coreCenterLocal) {
  const noiseTex = buildTileable3DNoiseTexture(48);

  // Align PWN prolate cavity with Hubble's +36 deg (SE-to-NW) major axis
  const rollCage = 36.0 * (Math.PI / 180.0);
  const pitchCage = -16.0 * (Math.PI / 180.0);
  const cr = Math.cos(rollCage), sr = Math.sin(rollCage);
  const cp = Math.cos(pitchCage), sp = Math.sin(pitchCage);
  const triU = new THREE.Vector3(cr * cp, sr * cp, sp).normalize();
  const triV = new THREE.Vector3(-sr, cr, 0.0).normalize();
  const triW = new THREE.Vector3().crossVectors(triU, triV).normalize();

  // Crab Pulsar 3D spin / polar-jet axis (PA ~ 124 deg, tilted ~30 deg)
  const jetPA = -36.0 * (Math.PI / 180.0);
  const jetInc = 30.0 * (Math.PI / 180.0);
  const jetZ = new THREE.Vector3(
    Math.cos(jetPA) * Math.cos(jetInc),
    Math.sin(jetPA) * Math.cos(jetInc),
    Math.sin(jetInc)
  ).normalize();
  const jetX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), jetZ).normalize();
  const jetY = new THREE.Vector3().crossVectors(jetZ, jetX).normalize();

  const halfExt = 0.74;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uNoise3D: { value: noiseTex },
      uRadiusPc: { value: radiusPc },
      uHalfExtent: { value: halfExt },
      uCoreCenter: { value: coreCenterLocal.clone() },
      uLocalCamPos: { value: new THREE.Vector3(0, 0, 3.0) },
      uTime: { value: 0.0 },
      uOpacity: { value: 1.0 },
      uTriU: { value: triU },
      uTriV: { value: triV },
      uTriW: { value: triW },
      uJetX: { value: jetX },
      uJetY: { value: jetY },
      uJetZ: { value: jetZ },
    },
    vertexShader: /* glsl */ `
      varying vec3 vBoxPos;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vBoxPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      precision highp sampler3D;

      varying vec3 vBoxPos;

      uniform sampler3D uNoise3D;
      uniform float uRadiusPc;
      uniform float uHalfExtent;
      uniform vec3 uCoreCenter;
      uniform vec3 uLocalCamPos;
      uniform float uTime;
      uniform float uOpacity;

      uniform vec3 uTriU;
      uniform vec3 uTriV;
      uniform vec3 uTriW;
      uniform vec3 uJetX;
      uniform vec3 uJetY;
      uniform vec3 uJetZ;

      #include <logdepthbuf_pars_fragment>

      vec2 intersectEllipsoid(vec3 ro, vec3 rd) {
        vec3 invR = 1.0 / vec3(0.72, 0.52, 0.49);
        vec3 o = vec3(dot(ro, uTriU), dot(ro, uTriV), dot(ro, uTriW)) * invR;
        vec3 d = vec3(dot(rd, uTriU), dot(rd, uTriV), dot(rd, uTriW)) * invR;
        float a = dot(d, d);
        float b = dot(o, d);
        float c = dot(o, o) - 1.0;
        float disc = b * b - a * c;
        if (disc <= 0.0) return vec2(1.0, -1.0);
        float s = sqrt(disc);
        return vec2((-b - s) / a, (-b + s) / a);
      }

      vec2 intersectBox(vec3 ro, vec3 rd, float ext) {
        vec3 invD = 1.0 / (sign(rd) * max(abs(rd), vec3(1e-6)));
        vec3 t0 = (-vec3(ext) - ro) * invD;
        vec3 t1 = (vec3(ext) - ro) * invD;
        vec3 tmin = min(t0, t1);
        vec3 tmax = max(t0, t1);
        return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
      }

      void main() {
        #include <logdepthbuf_fragment>
        if (uOpacity <= 0.002) discard;

        vec3 ro = (uLocalCamPos - uCoreCenter) / uRadiusPc;
        vec3 pExit = vBoxPos / uRadiusPc;
        vec3 rayVec = pExit - ro;
        float len = length(rayVec);
        if (len < 1e-5) discard;
        vec3 rd = rayVec / len;

        vec2 tBox = intersectBox(ro, rd, uHalfExtent);
        vec2 tEll = intersectEllipsoid(ro, rd);
        float tNear = max(0.0, max(tBox.x, tEll.x));
        float tFar = min(tBox.y, tEll.y);
        if (tFar <= tNear + 1e-4) discard;

        float ign = fract(52.9829189 * fract(0.06711056 * gl_FragCoord.x + 0.00583715 * gl_FragCoord.y));
        const int STEPS = 40;
        float dt = (tFar - tNear) / float(STEPS);
        float tPulsar = clamp(-dot(ro, rd), tNear, tFar);

        const vec3 COL_SYNCH_OUTER = vec3(0.035, 0.360, 0.720);
        const vec3 COL_SYNCH_CORE  = vec3(0.145, 0.620, 0.980);
        const vec3 COL_SYNCH_WISP  = vec3(0.380, 0.760, 1.120);
        const vec3 COL_SYNCH_LAV   = vec3(0.360, 0.520, 1.020);

        vec3 accum = vec3(0.0);
        float trans = 1.0;
        bool pulsarDone = false;
        float t = tNear + (ign * 0.6 + 0.2) * dt;

        for (int i = 0; i < STEPS; i++) {
          if (t >= tFar || trans < 0.02) break;

          if (!pulsarDone && t >= tPulsar) {
            pulsarDone = true;
            vec3 pc = ro + rd * tPulsar;
            float b2 = dot(pc, pc);
            float core = exp(-b2 / (0.0046 * 0.0046)) * 4.4;
            float inner = exp(-b2 / (0.015 * 0.015)) * 0.65;
            float aura = 0.00009 / (b2 + 0.00042);
            float pulse = 0.96 + 0.04 * sin(uTime * 11.0);
            accum += trans * (
              vec3(1.30, 1.38, 1.58) * core +
              vec3(0.45, 0.84, 1.20) * inner +
              vec3(0.14, 0.58, 0.96) * aura
            ) * pulse;
          }

          vec3 p = ro + rd * t;
          vec3 pTri = vec3(dot(p, uTriU), dot(p, uTriV), dot(p, uTriW));
          float bayPinch = 1.0 - 0.14 * exp(-(pTri.x * pTri.x) / 0.08);
          float rSynch = length(vec3(pTri.x / 0.74, pTri.y / (0.50 * bayPinch), pTri.z / (0.47 * bayPinch)));

          if (rSynch < 1.05) {
            vec3 pJet = vec3(dot(p, uJetX), dot(p, uJetY), dot(p, uJetZ));
            float eqRad = length(pJet.xy);

            vec3 nTex = texture(uNoise3D, pJet * 0.85 + vec3(0.23, 0.41, -uTime * 0.0025)).rgb;
            float fibrous = 0.62 + 0.48 * nTex.r + 0.30 * nTex.b;

            float windCavity = 0.60 + 0.40 * smoothstep(0.025, 0.16, rSynch);
            float body = exp(-rSynch * rSynch * 2.45) * windCavity * (1.0 - smoothstep(0.76, 1.05, rSynch));
            vec3 cBase = mix(COL_SYNCH_OUTER, COL_SYNCH_CORE, smoothstep(0.85, 0.12, rSynch));
            cBase = mix(cBase, COL_SYNCH_LAV, exp(-rSynch * rSynch * 7.0) * 0.32);

            float dens = body * fibrous;
            vec3 emiss = cBase * (dens * 1.16);
            float sigma = dens * 0.30;

            if (eqRad < 0.34 && abs(pJet.z) < 0.095) {
              float torus = exp(-pow((eqRad - 0.155) / 0.054, 2.0)) * exp(-pow(pJet.z / 0.022, 2.0));
              float shock = exp(-pow((eqRad - 0.064) / 0.019, 2.0)) * exp(-pow(pJet.z / 0.011, 2.0));
              float ripple = 0.58 + 0.42 * sin(eqRad * 64.0 - uTime * 1.2 + nTex.g * 6.5);
              float wispBreak = smoothstep(0.18, 0.82, nTex.r * 0.65 + nTex.g * 0.55);
              vec3 eqOut = normalize(uJetX * pJet.x + uJetY * pJet.y + vec3(1e-6));
              float doppler = clamp(1.0 + 0.46 * dot(eqOut, -rd), 0.55, 1.52);

              float tVal = (torus * 0.72 * ripple + shock * 0.95) * doppler * (0.45 + 0.85 * wispBreak);
              emiss += COL_SYNCH_WISP * (tVal * 1.32);
              sigma += tVal * 0.18;
            }

            float absZ = abs(pJet.z);
            if (absZ > 0.018 && absZ < 0.54) {
              float kink = 0.024 * smoothstep(0.05, 0.42, absZ);
              vec2 kOff = vec2(sin(pJet.z * 9.0 + 0.35) * kink, cos(pJet.z * 7.5 - 0.25) * kink * 0.7);
              float jR = length(pJet.xy - kOff);
              float jW = 0.011 + 0.044 * pow(absZ, 1.10);
              if (jR < jW * 2.6) {
                float colim = exp(-(jR * jR) / (jW * jW));
                float axEnv = smoothstep(0.018, 0.075, absZ) * (1.0 - smoothstep(0.28, 0.53, absZ));
                float jWisp = smoothstep(0.15, 0.85, nTex.g * 0.7 + nTex.b * 0.5);
                float jDop = clamp(1.0 + 0.25 * dot(uJetZ * sign(pJet.z), -rd), 0.76, 1.26);
                float jVal = colim * axEnv * (0.40 + 0.85 * jWisp) * jDop;
                emiss += COL_SYNCH_WISP * (jVal * 0.72);
                sigma += jVal * 0.09;
              }
            }

            float stepT = exp(-sigma * dt);
            float integ = sigma > 1e-4 ? (1.0 - stepT) / sigma : dt;
            accum += trans * emiss * integ;
            trans *= stepT;
          }

          t += dt;
        }

        float alpha = clamp((1.0 - trans) * uOpacity, 0.0, 1.0);
        vec3 col = (accum * uOpacity) / (1.0 + accum * 0.14);
        if (alpha < 0.001 && dot(col, col) < 1e-7) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const extPc = radiusPc * halfExt;
  const geo = new THREE.BoxGeometry(extPc * 2.0, extPc * 2.0, extPc * 2.0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(coreCenterLocal);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return { mesh, material, geo, noiseTex };
}

export default {
  id: "M1",
  isolateInBlackSpace: true,
  cameraPresets: {
    earth: { distMult: EARTH_DIST_MULT, fov: 37.5 },
    side90: { distMult: 2.55, fov: 45.0 },
    flythrough: { distMult: 1.05, offset: [-0.48, 0.24, 0.72], fov: 54.0 },
  },
  buildHybrid(entry) {
    return buildHybridNebulaFromImage(entry, {
      imageRes: 1280,
      coreCx: CORE_CX,
      coreCy: CORE_CY,
      morphology: "hollow_cage",
      zAspect: 0.68,
      totalParticles: entry.particleCount || 195000,
      subtractCoreBlue: true,
      lateralPalette: ["#fef3c7", "#2dd47a", "#d99b1c", "#e0561b", "#b91c1c"],
      createCoreVolume: createCrabSynchrotronCoreVolume,
    });
  },
};
