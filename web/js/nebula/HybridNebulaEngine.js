import * as THREE from "../../vendor/three.module.min.js";
import { mulberry32 } from "../constants.js";
import {
  noise3D,
  fbm3D,
  sampleCDF,
  shuffleParticlesInPlace,
  buildUnifiedParticleGeometry,
} from "./NebulaUtils.js";

/**
 * Reusable Hybrid 4K Image-Tomography + 3D Curl-Noise Micro-Particle + Volumetric Core Engine.
 *
 * Supports 5 astrophysical 3D morphology priors out of the box:
 *  - "hollow_cage":    Expanding SNR / shell cage (e.g., Crab M1, Cas A, SN 1006)
 *  - "barrel_torus":   Open-ended prolate barrel / hourglass planetary shell (e.g., Ring M57, Helix NGC 7293)
 *  - "blister_cavity": Concave H II ionized bowl illuminated from within (e.g., Orion M42, Carina, Lagoon)
 *  - "pillars_cavity": Concave H II bowl + foreground 3D extruded dark dust pillars (e.g., Eagle M16, Horsehead B33)
 *  - "bipolar_lobes":  Twin opposing hourglass lobes + pinched equatorial dust waist (e.g., Butterfly NGC 6302)
 */

export function sstep(e0, e1, x) {
  const t = x <= e0 ? 0.0 : x >= e1 ? 1.0 : (x - e0) / (e1 - e0);
  return t * t * (3.0 - 2.0 * t);
}

export function clamp(x, lo, hi) {
  return x <= lo ? lo : x >= hi ? hi : x;
}

export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function evalCurl3D(x, y, z, out) {
  const e = 0.065;
  const n1y1 = fbm3D(x + 11.3, y + e, z + 3.7, 2);
  const n1y0 = fbm3D(x + 11.3, y - e, z + 3.7, 2);
  const n1z1 = fbm3D(x + 11.3, y, z + 3.7 + e, 2);
  const n1z0 = fbm3D(x + 11.3, y, z + 3.7 - e, 2);

  const n2x1 = fbm3D(x + 27.1 + e, y + 7.9, z + 19.3, 2);
  const n2x0 = fbm3D(x + 27.1 - e, y + 7.9, z + 19.3, 2);
  const n2z1 = fbm3D(x + 27.1, y + 7.9, z + 19.3 + e, 2);
  const n2z0 = fbm3D(x + 27.1, y + 7.9, z + 19.3 - e, 2);

  const n3x1 = fbm3D(x + 5.7 + e, y + 31.4, z + 43.1, 2);
  const n3x0 = fbm3D(x + 5.7 - e, y + 31.4, z + 43.1, 2);
  const n3y1 = fbm3D(x + 5.7, y + 31.4 + e, z + 43.1, 2);
  const n3y0 = fbm3D(x + 5.7, y + 31.4 - e, z + 43.1, 2);

  const inv2e = 0.5 / e;
  out[0] = (n3y1 - n3y0 - (n2z1 - n2z0)) * inv2e;
  out[1] = (n1z1 - n1z0 - (n3x1 - n3x0)) * inv2e;
  out[2] = (n2x1 - n2x0 - (n1y1 - n1y0)) * inv2e;
}

export function boxBlurRGBL(srcRGB, srcL, w, h, radius) {
  const n = w * h;
  const tmpR = new Float32Array(n);
  const tmpG = new Float32Array(n);
  const tmpB = new Float32Array(n);
  const tmpL = new Float32Array(n);

  const outR = new Float32Array(n);
  const outG = new Float32Array(n);
  const outB = new Float32Array(n);
  const outL = new Float32Array(n);

  const win = 2 * radius + 1;
  const invWin = 1.0 / win;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sr = 0, sg = 0, sb = 0, sl = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = row + clamp(k, 0, w - 1);
      sr += srcRGB[idx * 3];
      sg += srcRGB[idx * 3 + 1];
      sb += srcRGB[idx * 3 + 2];
      sl += srcL[idx];
    }
    for (let x = 0; x < w; x++) {
      const outIdx = row + x;
      tmpR[outIdx] = sr * invWin;
      tmpG[outIdx] = sg * invWin;
      tmpB[outIdx] = sb * invWin;
      tmpL[outIdx] = sl * invWin;

      const xRem = row + Math.max(0, x - radius);
      const xAdd = row + Math.min(w - 1, x + radius + 1);
      sr += srcRGB[xAdd * 3] - srcRGB[xRem * 3];
      sg += srcRGB[xAdd * 3 + 1] - srcRGB[xRem * 3 + 1];
      sb += srcRGB[xAdd * 3 + 2] - srcRGB[xRem * 3 + 2];
      sl += srcL[xAdd] - srcL[xRem];
    }
  }

  for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0, sl = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = clamp(k, 0, h - 1) * w + x;
      sr += tmpR[idx];
      sg += tmpG[idx];
      sb += tmpB[idx];
      sl += tmpL[idx];
    }
    for (let y = 0; y < h; y++) {
      const outIdx = y * w + x;
      outR[outIdx] = sr * invWin;
      outG[outIdx] = sg * invWin;
      outB[outIdx] = sb * invWin;
      outL[outIdx] = sl * invWin;

      const yRem = Math.max(0, y - radius) * w + x;
      const yAdd = Math.min(h - 1, y + radius + 1) * w + x;
      sr += tmpR[yAdd] - tmpR[yRem];
      sg += tmpG[yAdd] - tmpG[yRem];
      sb += tmpB[yAdd] - tmpB[yRem];
      sl += tmpL[yAdd] - tmpL[yRem];
    }
  }

  return { outR, outG, outB, outL };
}

export function inpaintFieldStars(rgb, lum, w, h) {
  const makeRing = (rad) => {
    const arr = [];
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6.0;
      arr.push([Math.round(rad * Math.cos(a)), Math.round(rad * Math.sin(a))]);
    }
    return arr;
  };

  const r5 = makeRing(6);
  const r11 = makeRing(12);
  const r18 = makeRing(19);
  const sBuf = new Float32Array(12);

  const sampleSortedRing = (x, y, ring) => {
    for (let k = 0; k < 12; k++) {
      sBuf[k] = lum[(y + ring[k][1]) * w + (x + ring[k][0])];
    }
    sBuf.sort();
  };

  const stars = [];
  const margin = 21;
  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const idx = row + x;
      const c = lum[idx];
      if (c < 0.16) continue;
      if (c < lum[idx - 1] || c < lum[idx + 1] || c < lum[idx - w] || c < lum[idx + w]) continue;

      const minC = Math.min(rgb[idx * 3], rgb[idx * 3 + 1], rgb[idx * 3 + 2]);

      sampleSortedRing(x, y, r5);
      const p5_10 = sBuf[10];

      sampleSortedRing(x, y, r11);
      const p11_10 = sBuf[10];
      const p11_3 = sBuf[3];

      sampleSortedRing(x, y, r18);
      const p18_10 = sBuf[10];
      const p18_3 = sBuf[3];

      const outerSkyStar = p11_3 < 0.035 && (c - p5_10 > 0.09 || c - p11_10 > 0.11);
      const smallStar = minC > 0.22 && c - p5_10 > 0.21;
      const medStar = c > 0.54 && minC > 0.38 && c - p11_10 > 0.27;
      const bigStar = c > 0.76 && minC > 0.56 && c - p18_10 > 0.34;

      if (outerSkyStar || smallStar || medStar || bigStar) {
        const rad = bigStar ? 20 : medStar ? 13 : outerSkyStar && c > 0.45 ? 12 : 7;
        const refRing = bigStar ? r18 : r11;
        let bestK = 0;
        let bestDiff = 1e9;
        const targetL = bigStar ? p18_3 : p11_3;
        for (let k = 0; k < 12; k++) {
          const nl = lum[(y + refRing[k][1]) * w + (x + refRing[k][0])];
          const df = Math.abs(nl - targetL);
          if (df < bestDiff) {
            bestDiff = df;
            bestK = k;
          }
        }
        const bIdx = (y + refRing[bestK][1]) * w + (x + refRing[bestK][0]);
        stars.push({
          x,
          y,
          rad,
          br: rgb[bIdx * 3],
          bg: rgb[bIdx * 3 + 1],
          bb: rgb[bIdx * 3 + 2],
          bl: lum[bIdx],
        });
      }
    }
  }

  for (let s = 0; s < stars.length; s++) {
    const st = stars[s];
    const rad = st.rad;
    const r2 = rad * rad;
    const y0 = Math.max(0, st.y - rad);
    const y1 = Math.min(h - 1, st.y + rad);
    const x0 = Math.max(0, st.x - rad);
    const x1 = Math.min(w - 1, st.x + rad);
    for (let yy = y0; yy <= y1; yy++) {
      const dy = yy - st.y;
      const row = yy * w;
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - st.x;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const t = Math.pow(d2 / r2, 1.6);
        const idx = row + xx;
        rgb[idx * 3] = st.br * (1.0 - t) + rgb[idx * 3] * t;
        rgb[idx * 3 + 1] = st.bg * (1.0 - t) + rgb[idx * 3 + 1] * t;
        rgb[idx * 3 + 2] = st.bb * (1.0 - t) + rgb[idx * 3 + 2] * t;
        lum[idx] = st.bl * (1.0 - t) + lum[idx] * t;
      }
    }
  }
}

export function makeHybridNoiseParticleMaterial(radiusPc) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexColors: true,
    uniforms: {
      uTime: { value: 0.0 },
      uViewportHeight: { value: window.innerHeight * Math.min(window.devicePixelRatio, 2) },
      uSizeMul: { value: 1.0 },
      uLodGain: { value: 1.0 },
      uOpacity: { value: 1.0 },
      uAbsorption: { value: 1.0 },
      uRadiusPc: { value: radiusPc },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aSeed;
      attribute float aAlpha;
      attribute float aType;
      attribute float aAngle;

      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      varying float vType;
      varying float vAngle;
      varying float vAreaAtten;

      uniform float uViewportHeight;
      uniform float uSizeMul;
      uniform float uRadiusPc;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vColor = color;
        vSeed = aSeed;
        vAlpha = aAlpha;
        vType = aType;
        vAngle = aAngle;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-5, -mvPosition.z);
        float projScale = uViewportHeight * projectionMatrix[1][1] * 0.5;

        float maxPt = vType < -0.5 ? 16.0 : (vType > 0.5 ? 22.0 : 28.0);
        float rawPt = (aSize * uSizeMul * projScale) / dist;
        gl_PointSize = clamp(rawPt, 1.2, maxPt);

        float nearLensFade = vType < -0.5 ? 1.0 : smoothstep(0.012 * uRadiusPc, 0.09 * uRadiusPc, dist);
        float clampConserve = vType < -0.5 ? 1.0 : clamp((rawPt * rawPt) / (gl_PointSize * gl_PointSize), 0.04, 1.15);
        vAreaAtten = nearLensFade * clampConserve;

        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      varying float vType;
      varying float vAngle;
      varying float vAreaAtten;

      uniform float uLodGain;
      uniform float uOpacity;
      uniform float uAbsorption;

      #include <logdepthbuf_pars_fragment>

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm2Oct(vec2 p) {
        return 0.64 * noise2(p) + 0.36 * noise2(p * 2.31 + 5.7);
      }

      void main() {
        #include <logdepthbuf_fragment>
        if (vAreaAtten <= 0.002) discard;

        vec2 uv = gl_PointCoord - vec2(0.5);

        if (vType < -0.5) {
          float r2 = dot(uv, uv) * 4.0;
          if (r2 > 1.0) discard;
          float star = exp(-r2 * 14.0) + exp(-r2 * 4.5) * 0.18;
          float fade = 1.0 - smoothstep(0.65, 1.0, r2);
          vec3 col = vColor * star * fade * vAlpha * uOpacity;
          col = col / (1.0 + col * 0.45);
          gl_FragColor = vec4(col, 0.0);
          return;
        }

        float ca = cos(vAngle);
        float sa = sin(vAngle);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);

        vec2 suv = vType > 0.5 ? vec2(ruv.x * 0.86, ruv.y * 1.16) : vec2(ruv.x * 0.76, ruv.y * 1.32);
        float r2 = dot(suv, suv) * 4.0;
        if (r2 > 1.0) discard;

        float nFbm = fbm2Oct(suv * 3.8 + vec2(vSeed, vSeed * 0.41));
        float fibril = smoothstep(0.14, 0.86, nFbm);

        if (vType > 0.5) {
          float body = exp(-r2 * 2.4) * (1.0 - smoothstep(0.50, 1.0, r2));
          float a = clamp(body * (0.42 + 0.72 * fibril) * vAlpha * uOpacity * uAbsorption * vAreaAtten, 0.0, 0.78);
          gl_FragColor = vec4(vColor * a, a);
        } else {
          float knotN = noise2(suv * 11.0 + vec2(vSeed * 1.3, vSeed * 0.73));
          float microBead = knotN * knotN * knotN * knotN * 0.62;
          float core = exp(-r2 * 2.5) * 0.64 + exp(-r2 * 6.8) * 0.48;
          float edgeFade = 1.0 - smoothstep(0.46, 1.0, r2);

          float a = core * edgeFade * (0.34 + 0.82 * fibril + microBead) * vAlpha * uOpacity * vAreaAtten;
          vec3 col = vColor * a * uLodGain;
          col = col / (1.0 + col * 0.48);
          gl_FragColor = vec4(col, 0.0);
        }
      }
    `,
  });
}

export function buildTileable3DNoiseTexture(res = 48) {
  const N = res;
  const data = new Uint8Array(N * N * N * 4);
  let ptr = 0;
  for (let iz = 0; iz < N; iz++) {
    const z = (iz / N) * 6.0;
    for (let iy = 0; iy < N; iy++) {
      const y = (iy / N) * 6.0;
      for (let ix = 0; ix < N; ix++) {
        const x = (ix / N) * 6.0;
        const f1 = fbm3D(x + 3.1, y + 7.4, z + 1.9, 3);
        const f2 = fbm3D(x * 2.1 + 17.3, y * 2.1 + 5.2, z * 2.1 + 11.8, 3);
        const ridge = 1.0 - Math.abs(noise3D(x * 2.6 + 9.1, y * 2.6 + 2.7, z * 2.6 + 14.5) * 2.0 - 1.0);
        data[ptr++] = clamp((f1 * 255.0 + 0.5) | 0, 0, 255);
        data[ptr++] = clamp((f2 * 255.0 + 0.5) | 0, 0, 255);
        data[ptr++] = clamp((ridge * ridge * 255.0 + 0.5) | 0, 0, 255);
        data[ptr++] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.wrapR = THREE.MirroredRepeatWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Built-in 3D depth prior library for all nebula classes (C^2-smooth across polar center!).
 */
function evalMorphologyZ(morphology, nx, ny, coreCx, coreCy, ion, isDust, forceHemi, evalLimbR, limbMean, zAspect, rand) {
  const dx = nx - coreCx;
  const dy = ny - coreCy;
  const rLimb = evalLimbR(dx, dy);
  const rRad = Math.hypot(dx, dy);
  const rho = clamp(rRad / Math.max(0.22, rLimb), 0.0, 0.998);
  const smoothLimbZ = limbMean + (rLimb - limbMean) * sstep(0.05, 0.55, rho);
  const cosPsi = Math.sqrt(Math.max(0.0, 1.0 - rho * rho));

  if (morphology === "blister_cavity" || morphology === "pillars_cavity") {
    const bowl = -0.42 * (1.0 - rho * rho) + 0.28 * rho * rho;
    const curl = (fbm3D(nx * 3.0 + 7.1, ny * 3.0 + 4.3, ion * 1.8, 2) - 0.5) * 0.18;
    if (isDust) {
      const pillarRelief = morphology === "pillars_cavity" ? 0.30 : 0.20;
      return { zNorm: clamp(bowl + pillarRelief + curl + (rand() - 0.5) * 0.08, -0.88, 0.90), hemiSign: 1.0 };
    }
    const zVal = bowl + ion * 0.12 + curl + (rand() - 0.5) * 0.20;
    return { zNorm: clamp(zVal, -0.88, 0.88), hemiSign: zVal >= 0.0 ? 1.0 : -1.0 };
  }

  let hemiSign = forceHemi;
  if (hemiSign === 0) {
    const archField =
      (fbm3D(nx * 2.4 + 13.7, ny * 2.4 + 5.9, 2.4, 3) - 0.50) +
      (fbm3D(nx * 5.4 + 29.1, ny * 5.4 + 17.3, ion * 1.8, 2) - 0.50) * 0.5;
    const pFront = clamp(0.5 + archField * 1.35, 0.24, 0.76);
    hemiSign = rand() < pFront ? 1.0 : -1.0;
  }

  if (morphology === "barrel_torus") {
    // Open-ended 3D planetary barrel/cylinder: thin equatorial torus + open polar ends along +/-Z
    const barrelExtend = 0.35 + 0.75 * (1.0 - rho * 0.65);
    const curl = (fbm3D(nx * 3.6 + 19.1, ny * 3.6 + 8.3, hemiSign * 1.5, 2) - 0.5) * 0.12;
    const zVal = hemiSign * zAspect * smoothLimbZ * barrelExtend * (0.35 + 0.65 * cosPsi) + curl;
    return { zNorm: clamp(zVal, -0.90, 0.90), hemiSign };
  }

  if (morphology === "bipolar_lobes") {
    const waistPinch = 0.25 + 0.75 * Math.min(1.0, rRad * 1.45);
    const curl = (fbm3D(nx * 3.2 + 11.4, ny * 3.2 + 6.2, hemiSign * 1.9, 2) - 0.5) * 0.16;
    const zVal = hemiSign * zAspect * smoothLimbZ * waistPinch * cosPsi + curl;
    return { zNorm: clamp(zVal, -0.88, 0.88), hemiSign };
  }

  // Default "hollow_cage" (SNRs: Crab M1, Cas A, Veil, SN 1006)
  const radialBand = 0.96 - ion * 0.16 + (rand() - 0.5) * 0.10;
  const curlUndul = (fbm3D(nx * 3.4 + 41.2, ny * 3.4 + 9.4, hemiSign * 1.7, 2) - 0.5) * 0.15;
  const zShell = hemiSign * zAspect * smoothLimbZ * radialBand * cosPsi + curlUndul * (0.30 + 0.70 * cosPsi);
  return { zNorm: clamp(zShell, -0.86, 0.86), hemiSign };
}

/**
 * Reconstructs any Hero Nebula 4K image into a 360-degree 3D curl-noise micro-particle cage
 * paired with an optional 3D volumetric raymarched interior core (`createCoreVolume`).
 */
export function buildHybridNebulaFromImage(entry, options = {}) {
  const {
    imageRes = 1280,
    coreCx = 0.0,
    coreCy = 0.0,
    morphology = "hollow_cage",
    zAspect = 0.68,
    totalParticles = entry.particleCount || 195000,
    budgets = { vol: 0.215, mainFil: 0.544, lateral: 0.200 },
    strandLen = 4,
    subtractCoreBlue = true,
    lateralPalette = ["#fef3c7", "#2dd47a", "#d99b1c", "#e0561b", "#b91c1c"],
    createCoreVolume = null,
  } = options;

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const rand = mulberry32(entry.seed || 1054);
        const rPc = entry.cropRadiusPc ?? entry.radiusPc;

        const aspect = img.width / Math.max(1, img.height);
        const W = aspect >= 1.0 ? imageRes : Math.max(256, Math.round(imageRes * aspect));
        const H = aspect >= 1.0 ? Math.max(256, Math.round(imageRes / aspect)) : imageRes;
        const scaleX = aspect >= 1.0 ? 1.0 : aspect;
        const scaleY = aspect >= 1.0 ? 1.0 / aspect : 1.0;

        const nPix = W * H;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const ctx2d = canvas.getContext("2d");
        ctx2d.drawImage(img, 0, 0, W, H);
        const raw = ctx2d.getImageData(0, 0, W, H).data;

        const rgb = new Float32Array(nPix * 3);
        const lum = new Float32Array(nPix);
        for (let i = 0; i < nPix; i++) {
          const sr = raw[i * 4] / 255.0;
          const sg = raw[i * 4 + 1] / 255.0;
          const sb = raw[i * 4 + 2] / 255.0;
          rgb[i * 3] = sr;
          rgb[i * 3 + 1] = sg;
          rgb[i * 3 + 2] = sb;
          lum[i] = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        }

        inpaintFieldStars(rgb, lum, W, H);

        const medBlur = boxBlurRGBL(rgb, lum, W, H, 10);
        const wideBlur = boxBlurRGBL(rgb, lum, W, H, 28);

        // Measure 72-angle scalloped outer contour R_limb(theta)
        const BINS = 72;
        const rawLimb = new Float32Array(BINS);
        for (let b = 0; b < BINS; b++) {
          const ang = (b / BINS) * Math.PI * 2.0;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          let maxR = 0.42;
          for (let s = 30; s <= 250; s++) {
            const rTest = s / 200.0;
            const nx = coreCx + rTest * ca;
            const ny = coreCy + rTest * sa;
            if (Math.abs(nx) > scaleX * 0.96 || Math.abs(ny) > scaleY * 0.96) break;
            const px = clamp((((nx / scaleX) * 0.5 + 0.5) * W) | 0, 0, W - 1);
            const py = clamp(((0.5 - (ny / scaleY) * 0.5) * H) | 0, 0, H - 1);
            if (medBlur.outL[py * W + px] > 0.022) {
              maxR = rTest;
            }
          }
          rawLimb[b] = maxR;
        }

        const limbBins = new Float32Array(BINS);
        const weights = [0.1, 0.22, 0.36, 0.22, 0.1];
        let limbMean = 0.0;
        for (let b = 0; b < BINS; b++) {
          let sum = 0.0;
          for (let k = -2; k <= 2; k++) {
            sum += rawLimb[(b + k + BINS) % BINS] * weights[k + 2];
          }
          limbBins[b] = sum;
          limbMean += sum;
        }
        limbMean /= BINS;

        const evalLimbR = (dx, dy) => {
          let ang = Math.atan2(dy, dx);
          if (ang < 0.0) ang += Math.PI * 2.0;
          const fBin = (ang / (Math.PI * 2.0)) * BINS;
          const b0 = (fBin | 0) % BINS;
          const b1 = (b0 + 1) % BINS;
          const frac = fBin - Math.floor(fBin);
          return limbBins[b0] * (1.0 - frac) + limbBins[b1] * frac;
        };

        // Strictly monotonic CDFs across all 0..H-1, 0..W-1
        const sobel = new Float32Array(nPix);
        const tangentAngle = new Float32Array(nPix);
        const filColorLin = new Float32Array(nPix * 3);
        const ionScoreArr = new Float32Array(nPix);

        const volCdf = new Float32Array(nPix);
        const filCdf = new Float32Array(nPix);
        const dustCdf = new Float32Array(nPix);
        let volTotal = 0.0;
        let filTotal = 0.0;
        let dustTotal = 0.0;

        for (let y = 0; y < H; y++) {
          const ny = (0.5 - (y + 0.5) / H) * 2.0 * scaleY;
          const dy = ny - coreCy;
          const inY = y >= 2 && y < H - 2;
          for (let x = 0; x < W; x++) {
            const idx = y * W + x;
            if (!inY || x < 2 || x >= W - 2) {
              volCdf[idx] = volTotal;
              filCdf[idx] = filTotal;
              dustCdf[idx] = dustTotal;
              continue;
            }
            const nx = ((x + 0.5) / W - 0.5) * 2.0 * scaleX;
            const dx = nx - coreCx;

            const rLimb = evalLimbR(dx, dy);
            const rRad = Math.hypot(dx, dy);
            const rho = rRad / Math.max(0.25, rLimb);

            const silMask = 1.0 - sstep(0.96, 1.08, rho);
            const bgWideL = wideBlur.outL[idx];
            if (silMask <= 0.005 || (lum[idx] < 0.018 && bgWideL < 0.028)) {
              volCdf[idx] = volTotal;
              filCdf[idx] = filTotal;
              dustCdf[idx] = dustTotal;
              continue;
            }

            const tl = lum[(y - 1) * W + (x - 1)];
            const tc = lum[(y - 1) * W + x];
            const tr = lum[(y - 1) * W + (x + 1)];
            const ml = lum[y * W + (x - 1)];
            const mr = lum[y * W + (x + 1)];
            const bl = lum[(y + 1) * W + (x - 1)];
            const bc = lum[(y + 1) * W + x];
            const br = lum[(y + 1) * W + (x + 1)];

            const gx = -tl + tr - 2.0 * ml + 2.0 * mr - bl + br;
            const gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
            const edge = Math.min(1.0, Math.hypot(gx, gy) * 2.0);
            sobel[idx] = edge;
            tangentAngle[idx] = Math.atan2(gx, gy);

            const lr = srgbToLinear(rgb[idx * 3]);
            const lg = srgbToLinear(rgb[idx * 3 + 1]);
            const lb = srgbToLinear(rgb[idx * 3 + 2]);

            let synchBlue = 0.0;
            if (subtractCoreBlue) {
              const wbr = srgbToLinear(wideBlur.outR[idx]);
              const wbg = srgbToLinear(wideBlur.outG[idx]);
              const wbb = srgbToLinear(wideBlur.outB[idx]);
              const coreProx = 1.0 - sstep(0.22, 0.74, rho);
              synchBlue = Math.max(0.0, Math.min(wbb, wbg * 1.30) - wbr * 0.72) * coreProx;
            }

            const fr = Math.max(0.0, lr - synchBlue * 0.22);
            const fg = Math.max(0.0, lg - synchBlue * 0.68);
            const fb = Math.max(0.0, lb - synchBlue * 0.96);

            const filLum = 0.34 * fr + 0.52 * fg + 0.14 * fb;
            const highPass = Math.max(0.0, lum[idx] - medBlur.outL[idx]);

            const ion = clamp((fg * 1.15 + fb * 0.35) / Math.max(0.015, fr + fg * 0.85), 0.0, 1.0);
            ionScoreArr[idx] = ion;

            filColorLin[idx * 3] = fr;
            filColorLin[idx * 3 + 1] = fg;
            filColorLin[idx * 3 + 2] = fb;

            if (filLum > 0.003 || highPass > 0.006) {
              volTotal += Math.pow(Math.max(0.001, filLum), 0.52) * silMask;
              const ridgeW =
                (Math.pow(edge, 0.80) * 1.95 + Math.pow(highPass, 0.75) * 2.8 + Math.pow(Math.max(0.001, filLum), 0.55) * 0.85) *
                silMask;
              filTotal += ridgeW;
            }

            const dustContrast = bgWideL - lum[idx];
            if (
              rho < 0.90 &&
              lum[idx] < 0.105 &&
              rgb[idx * 3 + 2] < 0.155 &&
              bgWideL > 0.065 &&
              dustContrast > 0.032
            ) {
              dustTotal += Math.pow(dustContrast, 1.25) * silMask * 6.0;
            }

            volCdf[idx] = volTotal;
            filCdf[idx] = filTotal;
            dustCdf[idx] = dustTotal;
          }
        }

        const volBudget = Math.round(totalParticles * (budgets.vol ?? 0.215));
        const mainFilBudget = Math.round(totalParticles * (budgets.mainFil ?? 0.544));
        const limbFilBudget = Math.round(totalParticles * (budgets.lateral ?? 0.200));

        const pos = new Float32Array(totalParticles * 3);
        const col = new Float32Array(totalParticles * 3);
        const size = new Float32Array(totalParticles);
        const seed = new Float32Array(totalParticles);
        const alpha = new Float32Array(totalParticles);
        const pType = new Float32Array(totalParticles);
        const angle = new Float32Array(totalParticles);

        const curlVec = new Float32Array(3);
        let cursor = 0;

        // Population 0: Soft connecting gas-sheath particles
        while (cursor < volBudget) {
          const uSample = (cursor + rand()) / Math.max(1, volBudget);
          const idx = volTotal > 0 ? sampleCDF(volCdf, volTotal, uSample) : sampleCDF(filCdf, filTotal, uSample);
          const py = (idx / W) | 0;
          const px = idx - py * W;

          const pNx = ((px + rand() - 0.5) / W - 0.5) * 2.0 * scaleX;
          const pNy = (0.5 - (py + rand() - 0.5) / H) * 2.0 * scaleY;
          const ion = ionScoreArr[idx];
          const { zNorm, hemiSign } = evalMorphologyZ(
            morphology, pNx, pNy, coreCx, coreCy, ion, false, 0, evalLimbR, limbMean, zAspect, rand
          );

          const fr = filColorLin[idx * 3];
          const fg = filColorLin[idx * 3 + 1];
          const fb = filColorLin[idx * 3 + 2];
          const filLum = 0.34 * fr + 0.52 * fg + 0.14 * fb;
          const softKnee = 1.0 / (1.0 + filLum * 1.15);
          const gain = (0.86 + filLum * 0.52) * softKnee * (hemiSign > 0.0 ? 1.04 : 0.90);

          pos[cursor * 3 + 0] = pNx * rPc;
          pos[cursor * 3 + 1] = pNy * rPc;
          pos[cursor * 3 + 2] = (zNorm + (rand() - 0.5) * 0.06) * rPc;

          col[cursor * 3 + 0] = fr * gain;
          col[cursor * 3 + 1] = fg * gain;
          col[cursor * 3 + 2] = fb * gain;

          size[cursor] = rPc * (0.027 + rand() * 0.030);
          seed[cursor] = rand() * 100.0;
          alpha[cursor] = 0.028 + Math.min(0.056, filLum * 0.075);
          pType[cursor] = 0.0;
          angle[cursor] = tangentAngle[idx] + (rand() - 0.5) * 0.75;
          cursor++;
        }

        // Population 1: Crisp 3D curl-noise filament micro-strands
        const filEndTarget = cursor + mainFilBudget;
        const numStrands = Math.floor(mainFilBudget / strandLen);
        const halfStrand = (strandLen - 1) * 0.5;
        for (let s = 0; s < numStrands && cursor + strandLen <= filEndTarget; s++) {
          const uSample = (s + rand()) / Math.max(1, numStrands);
          const idx = sampleCDF(filCdf, filTotal, uSample);
          const py = (idx / W) | 0;
          const px = idx - py * W;

          const baseNx = ((px + rand() - 0.5) / W - 0.5) * 2.0 * scaleX;
          const baseNy = (0.5 - (py + rand() - 0.5) / H) * 2.0 * scaleY;
          const ion = ionScoreArr[idx];
          const edge = sobel[idx];
          const tang = tangentAngle[idx];
          const tx = Math.cos(tang);
          const ty = Math.sin(tang);

          const fr = filColorLin[idx * 3];
          const fg = filColorLin[idx * 3 + 1];
          const fb = filColorLin[idx * 3 + 2];
          const filLum = 0.34 * fr + 0.52 * fg + 0.14 * fb;

          const { zNorm: z0, hemiSign } = evalMorphologyZ(
            morphology, baseNx, baseNy, coreCx, coreCy, ion, false, 0, evalLimbR, limbMean, zAspect, rand
          );

          let cx = baseNx, cy = baseNy, cz = z0;
          const sharpness = clamp(edge * 1.3 + filLum * 0.75, 0.0, 1.0);
          const outerBoost = 1.0 + 1.05 * Math.exp(-filLum * 6.5);
          const highlightKnee = 1.0 / (1.0 + filLum * 1.10);
          const hemiGain = hemiSign > 0.0 ? 1.05 : 0.90;
          const colorGain = (1.16 + sharpness * 0.88) * outerBoost * highlightKnee * hemiGain;

          for (let k = 0; k < strandLen; k++) {
            const stepIdx = k - halfStrand;
            evalCurl3D(cx * 3.8, cy * 3.8, cz * 3.8, curlVec);

            const pNx = baseNx + tx * (0.0028 * stepIdx) + curlVec[0] * (0.0022 * stepIdx) + (rand() - 0.5) * 0.0018;
            const pNy = baseNy + ty * (0.0028 * stepIdx) + curlVec[1] * (0.0022 * stepIdx) + (rand() - 0.5) * 0.0018;
            const pNz = clamp(z0 + curlVec[2] * (0.0140 * stepIdx) + (rand() - 0.5) * 0.020, -0.90, 0.90);

            pos[cursor * 3 + 0] = pNx * rPc;
            pos[cursor * 3 + 1] = pNy * rPc;
            pos[cursor * 3 + 2] = pNz * rPc;

            const bead = 0.86 + rand() * 0.30;
            col[cursor * 3 + 0] = fr * colorGain * bead;
            col[cursor * 3 + 1] = fg * colorGain * bead;
            col[cursor * 3 + 2] = fb * colorGain * bead;

            size[cursor] = rPc * THREE.MathUtils.lerp(0.0175, 0.0050, sharpness) * (0.85 + rand() * 0.32);
            seed[cursor] = rand() * 100.0;
            alpha[cursor] = THREE.MathUtils.lerp(0.068, 0.195, sharpness);
            pType[cursor] = 0.0;
            angle[cursor] = tang + (rand() - 0.5) * 0.30;

            cx = pNx;
            cy = pNy;
            cz = pNz;
            cursor++;
          }
        }

        // Population 2: 360° Lateral Intersecting-Isosurface Cage Ribs (zero horizontal Z-streaks)
        const limbTarget = cursor + limbFilBudget;
        const pal = lateralPalette.map((hex) => new THREE.Color(hex).convertSRGBToLinear());
        const tmpLat = new THREE.Color();

        let latAttempts = 0;
        const maxLatAttempts = limbFilBudget * 22;
        while (cursor < limbTarget && latAttempts < maxLatAttempts) {
          latAttempts++;
          const phi = rand() * Math.PI * 2.0;
          const zSin = (rand() * 2.0 - 1.0) * 0.76;
          const xyCos = Math.sqrt(Math.max(0.0, 1.0 - zSin * zSin));
          const ca = Math.cos(phi);
          const sa = Math.sin(phi);

          const rLimb = evalLimbR(ca, sa);
          const smoothLimb = limbMean + (rLimb - limbMean) * xyCos;
          const rShellFrac = 0.56 + Math.pow(rand(), 0.85) * 0.47;

          const nx = coreCx + ca * xyCos * rLimb * rShellFrac;
          const ny = coreCy + sa * xyCos * rLimb * rShellFrac;
          const nz = zSin * zAspect * smoothLimb * rShellFrac;

          evalCurl3D(nx * 2.6 + 5.1, ny * 2.6 + 9.3, nz * 2.6 + 3.7, curlVec);
          const wu = nx + curlVec[0] * 0.16;
          const wv = ny + curlVec[1] * 0.16;
          const ww = nz + curlVec[2] * 0.16;

          const f1 = fbm3D(wu * 3.4 + 11.3, wv * 3.4 + 23.7, ww * 3.4 + 7.9, 2) - 0.5;
          const f2 = fbm3D(wu * 3.4 + 31.7, wv * 3.4 + 14.1, ww * 3.4 + 19.3, 2) - 0.5;
          const rib1 = Math.exp(-(f1 * f1 + f2 * f2) / (0.056 * 0.056));

          const g1 = noise3D(wu * 6.8 + 41.2, wv * 6.8 + 8.5, ww * 6.8 + 27.4) - 0.5;
          const g2 = noise3D(wu * 6.8 + 17.9, wv * 6.8 + 33.1, ww * 6.8 + 12.6) - 0.5;
          const rib2 = Math.exp(-(g1 * g1 + g2 * g2) / (0.062 * 0.062)) * 0.68;

          const ridge = Math.max(rib1, rib2);
          const beltWeight = 1.0 - Math.abs(zSin) * 0.55;
          if (ridge * beltWeight < 0.11 || rand() > ridge * beltWeight) continue;

          pos[cursor * 3 + 0] = nx * rPc;
          pos[cursor * 3 + 1] = ny * rPc;
          pos[cursor * 3 + 2] = nz * rPc;

          const px = clamp((((nx / scaleX) * 0.5 + 0.5) * W) | 0, 0, W - 1);
          const py = clamp(((0.5 - (ny / scaleY) * 0.5) * H) | 0, 0, H - 1);
          const pIdx = py * W + px;

          const tRad = clamp((rShellFrac - 0.56) / 0.46, 0.0, 1.0);
          const chem = clamp(tRad + (fbm3D(nx * 4.0, ny * 4.0, nz * 4.0, 2) - 0.5) * 0.26, 0.0, 1.0);
          const seg = chem * (pal.length - 1);
          const i0 = Math.min(pal.length - 2, seg | 0);
          tmpLat.copy(pal[i0]).lerp(pal[i0 + 1], seg - i0);

          const hr = filColorLin[pIdx * 3];
          const hg = filColorLin[pIdx * 3 + 1];
          const hb = filColorLin[pIdx * 3 + 2];
          const hLum = 0.34 * hr + 0.52 * hg + 0.14 * hb;
          if (hLum > 0.025) {
            const invH = 0.45 / Math.max(0.12, hLum);
            tmpLat.r = tmpLat.r * 0.62 + Math.min(1.1, hr * invH) * 0.38;
            tmpLat.g = tmpLat.g * 0.62 + Math.min(1.1, hg * invH) * 0.38;
            tmpLat.b = tmpLat.b * 0.62 + Math.min(1.1, hb * invH) * 0.38;
          }

          const crest = Math.pow(ridge, 1.85);
          const latGain = 0.68 + crest * 0.78;
          col[cursor * 3 + 0] = tmpLat.r * latGain;
          col[cursor * 3 + 1] = tmpLat.g * latGain;
          col[cursor * 3 + 2] = tmpLat.b * latGain;

          size[cursor] = rPc * THREE.MathUtils.lerp(0.0185, 0.0058, crest) * (0.85 + rand() * 0.32);
          seed[cursor] = rand() * 100.0;
          alpha[cursor] = 0.068 + crest * 0.165;
          pType[cursor] = 0.0;
          angle[cursor] = Math.atan2(f2, f1) + (rand() - 0.5) * 0.4;
          cursor++;
        }

        // Population 3: Beer-Lambert Absorptive Dark Cosmic Dust Knots
        const gasEndIdx = cursor;
        while (cursor < totalParticles && dustTotal > 0) {
          const uSample = (cursor - gasEndIdx + rand()) / Math.max(1, totalParticles - gasEndIdx);
          const idx = sampleCDF(dustCdf, dustTotal, uSample);
          const py = (idx / W) | 0;
          const px = idx - py * W;

          const baseNx = ((px + rand() - 0.5) / W - 0.5) * 2.0 * scaleX;
          const baseNy = (0.5 - (py + rand() - 0.5) / H) * 2.0 * scaleY;

          const forceHemi = rand() < 0.68 ? 1.0 : -1.0;
          const { zNorm } = evalMorphologyZ(
            morphology, baseNx, baseNy, coreCx, coreCy, 0.30, true, forceHemi, evalLimbR, limbMean, zAspect, rand
          );
          evalCurl3D(baseNx * 3.5, baseNy * 3.5, zNorm * 3.5, curlVec);

          pos[cursor * 3 + 0] = (baseNx + curlVec[0] * 0.008 + (rand() - 0.5) * 0.006) * rPc;
          pos[cursor * 3 + 1] = (baseNy + curlVec[1] * 0.008 + (rand() - 0.5) * 0.006) * rPc;
          pos[cursor * 3 + 2] = clamp(zNorm + forceHemi * 0.025 + curlVec[2] * 0.020, -0.90, 0.90) * rPc;

          col[cursor * 3 + 0] = 0.010 + srgbToLinear(rgb[idx * 3]) * 0.035;
          col[cursor * 3 + 1] = 0.006 + srgbToLinear(rgb[idx * 3 + 1]) * 0.025;
          col[cursor * 3 + 2] = 0.006 + srgbToLinear(rgb[idx * 3 + 2]) * 0.022;

          const darkDepth = clamp(wideBlur.outL[idx] - lum[idx], 0.02, 0.25);
          size[cursor] = rPc * (0.009 + rand() * 0.013);
          seed[cursor] = rand() * 100.0;
          alpha[cursor] = clamp(0.14 + darkDepth * 0.85 + rand() * 0.10, 0.12, 0.38);
          pType[cursor] = 1.0;
          angle[cursor] = tangentAngle[idx] + (rand() - 0.5) * 0.6;
          cursor++;
        }

        shuffleParticlesInPlace(cursor, pos, col, size, seed, alpha, pType, angle, rand, 0);

        const geometry = buildUnifiedParticleGeometry(cursor, pos, col, size, seed, alpha, pType, angle);
        const particleMaterial = makeHybridNoiseParticleMaterial(rPc);
        const coreCenterLocal = new THREE.Vector3(coreCx * rPc, coreCy * rPc, 0.0);
        const coreVolume = typeof createCoreVolume === "function"
          ? createCoreVolume(rPc, entry.seed || 1054, coreCenterLocal)
          : null;

        resolve({
          isHybridSandwich: Boolean(coreVolume),
          geometry,
          particleCount: cursor,
          particleMaterial,
          coreCenterLocal,
          coreVolume,
        });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = (err) => reject(err);
    img.src = entry.referenceTextureUrl;
  });
}
