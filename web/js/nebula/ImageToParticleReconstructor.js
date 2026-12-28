import * as THREE from "../../vendor/three.module.min.js";
import { mulberry32 } from "../constants.js";
import {
  fbm3D,
  curlNoiseZ,
  sampleCDF,
  shuffleParticlesInPlace,
  buildUnifiedParticleGeometry,
  applyStarMarkers,
  createNebulaContext,
} from "./NebulaUtils.js";

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function defaultZPrior(nx, ny, lum, isDust, ctx) {
  const r2 = Math.min(1.0, nx * nx + ny * ny);
  const prior = ctx.entry.morphologyPrior || "blister";
  const curl = curlNoiseZ(nx * 2.8 + (ctx.seed % 31), ny * 2.8, lum * 2.2, 0.22);
  let z = 0;

  if (prior === "planetary" || prior === "barrel" || prior === "torus_barrel") {
    const shell = Math.sqrt(Math.max(0.03, 0.90 - r2)) * 0.56;
    z = (ctx.rand() < 0.5 ? 1 : -1) * shell + (lum - 0.4) * 0.14;
  } else if (prior === "snr" || prior === "ellipsoid_snr") {
    const shell = Math.sqrt(Math.max(0.04, 0.94 - r2)) * 0.65;
    z = (ctx.rand() < 0.5 ? 1 : -1) * shell + curl * 0.9;
  } else if (prior === "pillars") {
    z = isDust
      ? 0.22 + (1.0 - lum) * 0.18 + (ctx.rand() - 0.5) * 0.12
      : -0.18 + lum * 0.32 + (ctx.rand() - 0.5) * 0.24;
  } else {
    z = -0.32 * (1.0 - r2) + 0.26 * r2 + (lum - 0.45) * 0.22 + (ctx.rand() - 0.5) * 0.26;
    if (isDust) z += 0.20;
  }
  return THREE.MathUtils.clamp(z + curl, -0.95, 0.95);
}

/**
 * Reconstructs a 4K Hero Nebula image into a unified single-pass 3D particle cloud
 * with adaptive sky-floor thresholding, 8-tap field-star suppression,
 * aspect-safe superellipse edge feathering, and per-nebula 3D Z-priors.
 */
export function reconstructNebulaPointCloud(entry) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const rand = mulberry32(entry.seed || 42);
        const ctx = createNebulaContext(entry, rand);
        const cfg = entry.reconstructConfig || {};

        const maxDim = 1024;
        const scale = Math.min(maxDim / img.width, maxDim / img.height);
        const w = Math.max(64, Math.round(img.width * scale));
        const h = Math.max(64, Math.round(img.height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx2d = canvas.getContext("2d");
        ctx2d.drawImage(img, 0, 0, w, h);
        const data = ctx2d.getImageData(0, 0, w, h).data;

        const nPix = w * h;
        const lum = new Float32Array(nPix);
        const hist = new Uint32Array(256);
        let nonBlackCount = 0;
        for (let i = 0; i < nPix; i++) {
          const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
          lum[i] = l;
          if (l > 0.012) {
            hist[Math.min(255, (l * 255) | 0)]++;
            nonBlackCount++;
          }
        }

        // Adaptive sky-floor from 20th-percentile luminance (excluding black mosaic borders)
        let acc = 0;
        let p20 = 0;
        const target20 = Math.max(1, nonBlackCount) * 0.20;
        for (let b = 0; b < 256; b++) {
          acc += hist[b];
          if (acc >= target20) {
            p20 = b / 255;
            break;
          }
        }
        const skyFloor = cfg.skyFloor ?? THREE.MathUtils.clamp(p20 + 0.025, 0.03, 0.20);

        const prior = entry.morphologyPrior || "blister";
        const allowDust = cfg.allowDust ?? (prior === "pillars" || prior === "blister" || prior === "ellipsoid_blister" || prior === "hollow_cavity");
        const starSuppressStrength = cfg.starSuppress ?? 0.88;

        const edgeFadeArr = new Float32Array(nPix);
        const sobel = new Float32Array(nPix);
        const gradAngle = new Float32Array(nPix);
        const volCdf = new Float32Array(nPix);
        const filCdf = new Float32Array(nPix);
        const dustCdf = new Float32Array(nPix);
        let volTotal = 0;
        let filTotal = 0;
        let dustTotal = 0;

        const ringOffsets = [[-4, 0], [4, 0], [0, -4], [0, 4], [-3, -3], [3, -3], [-3, 3], [3, 3]];
        const dustTaps = [
          [-12, 0], [12, 0], [0, -12], [0, 12], [-8, -8], [8, 8],
          [-32, 0], [32, 0], [0, -32], [0, 32],
        ];

        for (let y = 0; y < h; y++) {
          const uy = Math.abs((y / h - 0.5) * 2.0);
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            const ux = Math.abs((x / w - 0.5) * 2.0);
            // Aspect-safe superellipse border feathering
            const dBorder = Math.pow(Math.pow(ux, 2.5) + Math.pow(uy, 2.5), 0.4);
            const et = Math.max(0, Math.min(1, (dBorder - 0.64) / 0.34));
            const ef = Math.pow(1.0 - et * et * (3 - 2 * et), 1.6);
            edgeFadeArr[idx] = ef;

            if (ef > 0.01 && x > 4 && x < w - 5 && y > 4 && y < h - 5) {
              const tl = lum[(y - 1) * w + (x - 1)];
              const tc = lum[(y - 1) * w + x];
              const tr = lum[(y - 1) * w + (x + 1)];
              const ml = lum[y * w + (x - 1)];
              const mr = lum[y * w + (x + 1)];
              const bl = lum[(y + 1) * w + (x - 1)];
              const bc = lum[(y + 1) * w + x];
              const br = lum[(y + 1) * w + (x + 1)];

              const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
              const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
              const mag = Math.min(1.0, Math.hypot(gx, gy) * 1.8);
              sobel[idx] = mag;
              gradAngle[idx] = Math.atan2(gx, -gy);

              const l = lum[idx];
              const lNet = Math.max(0, (l - skyFloor) / Math.max(0.1, 1.0 - skyFloor));

              if (lNet > 0.01) {
                // 8-tap ring field-star suppression
                let bgLum = 0;
                for (let k = 0; k < 8; k++) {
                  bgLum += lum[(y + ringOffsets[k][1]) * w + (x + ringOffsets[k][0])];
                }
                bgLum *= 0.125;
                const starScore = smoothstep(0.16, 0.42, l - bgLum) * smoothstep(0.42, 0.85, l);
                const starWeight = 1.0 - starSuppressStrength * starScore;

                volTotal += ef * Math.pow(lNet, 1.05) * starWeight;
                filTotal += ef * (Math.pow(mag, 1.15) * 1.9 + Math.pow(lNet, 1.55) * 0.75) * starWeight;
              }

              if (allowDust && l < 0.24) {
                let avg = 0;
                for (let k = 0; k < dustTaps.length; k++) {
                  const sx = Math.max(0, Math.min(w - 1, x + dustTaps[k][0]));
                  const sy = Math.max(0, Math.min(h - 1, y + dustTaps[k][1]));
                  avg += lum[sy * w + sx];
                }
                avg /= dustTaps.length;
                const contrastDark = Math.max(0, avg - l - (cfg.dustContrast ?? 0.09));
                if (contrastDark > 0) {
                  dustTotal += ef * contrastDark * 3.8;
                }
              }
            }
            volCdf[idx] = volTotal;
            filCdf[idx] = filTotal;
            dustCdf[idx] = dustTotal;
          }
        }

        const totalBudget = entry.particleCount || 150000;
        const rPc = entry.radiusPc;
        const coreRPc = entry.cropRadiusPc ?? rPc;
        const hasOuter = rPc > coreRPc * 1.18;
        const outerRatio = hasOuter ? (cfg.outerRatio ?? 0.18) : 0;
        const outerCount = Math.round(totalBudget * outerRatio);
        const coreAndDust = totalBudget - outerCount;

        const hasDust = allowDust && dustTotal > volTotal * 0.012;
        const dustCount = hasDust ? Math.round(coreAndDust * (cfg.dustRatio ?? 0.09)) : 0;
        const heroGas = coreAndDust - dustCount;
        const volCount = Math.round(heroGas * (cfg.volRatio ?? 0.28));
        const filCount = heroGas - volCount;

        const markers = typeof entry.starMarkers === "function" ? entry.starMarkers(ctx) : (entry.starMarkers || []);
        const totalCount = totalBudget;

        const pos = new Float32Array(totalCount * 3);
        const col = new Float32Array(totalCount * 3);
        const size = new Float32Array(totalCount);
        const seed = new Float32Array(totalCount);
        const alpha = new Float32Array(totalCount);
        const type = new Float32Array(totalCount);
        const angle = new Float32Array(totalCount);

        const starCount = applyStarMarkers(markers, coreRPc, pos, col, size, seed, alpha, type, angle, rand);

        const aspect = w / h;
        const distPc = Math.max(entry.distancePc, rPc * 2.0);
        const zFn = entry.computeZPrior || defaultZPrior;
        const tmpColor = new THREE.Color();

        const volSizeMin = cfg.volSizeRange?.[0] ?? 0.042;
        const volSizeSpan = (cfg.volSizeRange?.[1] ?? 0.088) - volSizeMin;
        const volAlphaMin = cfg.volAlphaRange?.[0] ?? 0.055;
        const volAlphaSpan = (cfg.volAlphaRange?.[1] ?? 0.145) - volAlphaMin;
        const volGainBase = cfg.volGain?.[0] ?? 0.85;
        const volGainLum = cfg.volGain?.[1] ?? 0.75;

        const filSizeMin = cfg.filSizeRange?.[0] ?? 0.0075;
        const filSizeMax = cfg.filSizeRange?.[1] ?? 0.020;
        const filAlphaMin = cfg.filAlphaRange?.[0] ?? 0.14;
        const filAlphaMax = cfg.filAlphaRange?.[1] ?? 0.42;
        const filGainBase = cfg.filGain?.[0] ?? 1.15;
        const filGainLum = cfg.filGain?.[1] ?? 1.05;

        const dustSizeMin = cfg.dustSizeRange?.[0] ?? 0.012;
        const dustSizeSpan = (cfg.dustSizeRange?.[1] ?? 0.028) - dustSizeMin;
        const dustAlphaMin = cfg.dustAlphaRange?.[0] ?? 0.45;
        const dustAlphaSpan = (cfg.dustAlphaRange?.[1] ?? 0.72) - dustAlphaMin;

        let cursor = starCount;

        // 1) Volumetric Gas Base
        const volEnd = Math.min(totalCount, starCount + volCount);
        for (let i = cursor; i < volEnd; i++) {
          const u = (i - cursor + rand()) / Math.max(1, volEnd - cursor);
          const idx = volTotal > 0 ? sampleCDF(volCdf, volTotal, u) : Math.floor(rand() * nPix);
          const py = Math.floor(idx / w);
          const px = idx - py * w;

          const nx = ((px + rand() - 0.5) / w - 0.5) * 2.0 * (aspect >= 1 ? 1.0 : aspect);
          const ny = (0.5 - (py + rand() - 0.5) / h) * 2.0 * (aspect >= 1 ? 1.0 / aspect : 1.0);
          const lNet = Math.max(0, (lum[idx] - skyFloor) / Math.max(0.1, 1.0 - skyFloor));
          const zNorm = zFn(nx, ny, lNet, false, ctx);

          const persp = (distPc + zNorm * coreRPc) / distPc;
          pos[i * 3 + 0] = nx * coreRPc * persp;
          pos[i * 3 + 1] = ny * coreRPc * persp;
          pos[i * 3 + 2] = zNorm * coreRPc;

          tmpColor.setRGB(data[idx * 4] / 255, data[idx * 4 + 1] / 255, data[idx * 4 + 2] / 255);
          tmpColor.convertSRGBToLinear();
          const gain = volGainBase + lNet * volGainLum;
          col[i * 3 + 0] = tmpColor.r * gain;
          col[i * 3 + 1] = tmpColor.g * gain;
          col[i * 3 + 2] = tmpColor.b * gain;

          size[i] = coreRPc * (volSizeMin + rand() * volSizeSpan);
          seed[i] = rand() * 100.0;
          alpha[i] = (volAlphaMin + lNet * volAlphaSpan) * edgeFadeArr[idx];
          type[i] = 0.0;
          angle[i] = gradAngle[idx] + (rand() - 0.5) * 0.8;
        }
        cursor = volEnd;

        // 2) Sharp Filament Layer
        const filEnd = Math.min(totalCount, cursor + filCount);
        for (let i = cursor; i < filEnd; i++) {
          const u = (i - cursor + rand()) / Math.max(1, filEnd - cursor);
          const idx = filTotal > 0 ? sampleCDF(filCdf, filTotal, u) : Math.floor(rand() * nPix);
          const py = Math.floor(idx / w);
          const px = idx - py * w;

          const nx = ((px + rand() - 0.5) / w - 0.5) * 2.0 * (aspect >= 1 ? 1.0 : aspect);
          const ny = (0.5 - (py + rand() - 0.5) / h) * 2.0 * (aspect >= 1 ? 1.0 / aspect : 1.0);
          const lNet = Math.max(0, (lum[idx] - skyFloor) / Math.max(0.1, 1.0 - skyFloor));
          const edge = sobel[idx];
          const zNorm = zFn(nx, ny, lNet, false, ctx);

          const persp = (distPc + zNorm * coreRPc) / distPc;
          pos[i * 3 + 0] = nx * coreRPc * persp;
          pos[i * 3 + 1] = ny * coreRPc * persp;
          pos[i * 3 + 2] = zNorm * coreRPc;

          tmpColor.setRGB(data[idx * 4] / 255, data[idx * 4 + 1] / 255, data[idx * 4 + 2] / 255);
          tmpColor.convertSRGBToLinear();
          const gain = filGainBase + lNet * filGainLum + edge * 0.55;
          col[i * 3 + 0] = tmpColor.r * gain;
          col[i * 3 + 1] = tmpColor.g * gain;
          col[i * 3 + 2] = tmpColor.b * gain;

          const sharpness = Math.min(1.0, edge * 1.4 + lNet * 0.5);
          size[i] = coreRPc * THREE.MathUtils.lerp(filSizeMax, filSizeMin, sharpness) * (0.85 + rand() * 0.45);
          seed[i] = rand() * 100.0;
          alpha[i] = THREE.MathUtils.lerp(filAlphaMin, filAlphaMax, sharpness) * edgeFadeArr[idx];
          type[i] = 0.0;
          angle[i] = gradAngle[idx] + (rand() - 0.5) * 0.35;
        }
        cursor = filEnd;

        // 3) Extended Outer Envelope (only when full angularSizeArcmin > cropAngularSizeArcmin)
        const outerEnd = Math.min(totalCount, cursor + outerCount);
        const colA = entry.colors.primary;
        const colB = entry.colors.secondary;
        const outerFn = entry.evalOuterCloud;
        const outerGain = cfg.outerGain ?? 0.95;
        const outerAlpha = cfg.outerAlpha ?? 0.07;
        for (let i = cursor; i < outerEnd; i++) {
          let ox = 0, oy = 0, oz = 0, f = 0.45, accepted = false;
          for (let a = 0; a < 36; a++) {
            const tx = rand() * 2 - 1;
            const ty = rand() * 2 - 1;
            const tz = rand() * 2 - 1;
            const tr = Math.hypot(tx, ty, tz);
            if (tr > 0.94) continue;
            if (outerFn) {
              const res = outerFn(tx, ty, tz, ctx);
              if (res && rand() < res.d) {
                ox = tx; oy = ty; oz = tz; f = res.t ?? 0.5;
                accepted = true;
                break;
              }
            } else {
              const tf = fbm3D(tx * 2.5 + ctx.sx, ty * 2.5 + ctx.sy, tz * 2.5 + ctx.sz, 3);
              const env = Math.pow(1.0 - tr / 0.94, 1.4) * Math.max(0, tf - 0.28);
              if (rand() < env * 2.4) {
                ox = tx; oy = ty; oz = tz; f = tf;
                accepted = true;
                break;
              }
            }
          }
          if (!accepted) {
            const u = 0.15 + rand() * 0.55;
            const theta = rand() * Math.PI * 2;
            const phi = Math.acos(2 * rand() - 1);
            ox = u * Math.sin(phi) * Math.cos(theta);
            oy = u * Math.sin(phi) * Math.sin(theta);
            oz = u * Math.cos(phi);
          }

          pos[i * 3 + 0] = ox * rPc;
          pos[i * 3 + 1] = oy * rPc;
          pos[i * 3 + 2] = oz * rPc;

          tmpColor.copy(colA).lerp(colB, f);
          col[i * 3 + 0] = tmpColor.r * outerGain;
          col[i * 3 + 1] = tmpColor.g * outerGain;
          col[i * 3 + 2] = tmpColor.b * outerGain;

          size[i] = rPc * (0.036 + rand() * 0.044);
          seed[i] = rand() * 100.0;
          alpha[i] = outerAlpha * (0.6 + f * 0.8);
          type[i] = 0.0;
          angle[i] = rand() * Math.PI * 2;
        }
        cursor = outerEnd;

        // 4) Localized Dark Dust Lanes / Pillars (aType = 1.0)
        const dustStart = cursor;
        const dustEnd = Math.min(totalCount, cursor + dustCount);
        for (let i = dustStart; i < dustEnd; i++) {
          const u = (i - dustStart + rand()) / Math.max(1, dustEnd - dustStart);
          const idx = dustTotal > 0 ? sampleCDF(dustCdf, dustTotal, u) : Math.floor(rand() * nPix);
          const py = Math.floor(idx / w);
          const px = idx - py * w;

          const nx = ((px + rand() - 0.5) / w - 0.5) * 2.0 * (aspect >= 1 ? 1.0 : aspect);
          const ny = (0.5 - (py + rand() - 0.5) / h) * 2.0 * (aspect >= 1 ? 1.0 / aspect : 1.0);
          const l = lum[idx];
          const zNorm = zFn(nx, ny, l, true, ctx);

          const persp = (distPc + zNorm * coreRPc) / distPc;
          pos[i * 3 + 0] = nx * coreRPc * persp;
          pos[i * 3 + 1] = ny * coreRPc * persp;
          pos[i * 3 + 2] = zNorm * coreRPc;

          col[i * 3 + 0] = 0.015 + (data[idx * 4] / 255) * 0.025;
          col[i * 3 + 1] = 0.010 + (data[idx * 4 + 1] / 255) * 0.015;
          col[i * 3 + 2] = 0.008 + (data[idx * 4 + 2] / 255) * 0.012;

          size[i] = coreRPc * (dustSizeMin + rand() * dustSizeSpan);
          seed[i] = rand() * 100.0;
          alpha[i] = (dustAlphaMin + rand() * dustAlphaSpan) * edgeFadeArr[idx];
          type[i] = 1.0;
          angle[i] = gradAngle[idx] + (rand() - 0.5) * 0.6;
        }
        cursor = dustEnd;

        // Shuffle gas among itself, and dust among itself so dust stays in its own partition
        shuffleParticlesInPlace(dustStart, pos, col, size, seed, alpha, type, angle, rand, starCount);
        if (cursor > dustStart) {
          shuffleParticlesInPlace(cursor, pos, col, size, seed, alpha, type, angle, rand, dustStart);
        }

        resolve({
          geometry: buildUnifiedParticleGeometry(cursor, pos, col, size, seed, alpha, type, angle),
          particleCount: cursor,
        });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = (err) => reject(err);
    img.src = entry.referenceTextureUrl;
  });
}
