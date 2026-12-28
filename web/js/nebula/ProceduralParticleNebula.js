import * as THREE from "../../vendor/three.module.min.js";
import { mulberry32 } from "../constants.js";
import {
  fbm3D,
  ridged3D,
  shuffleParticlesInPlace,
  buildUnifiedParticleGeometry,
  applyStarMarkers,
  createNebulaContext,
} from "./NebulaUtils.js";

function defaultGasDensity(x, y, z, ctx) {
  const r = Math.hypot(x, y, z);
  if (r > 1.0) return null;
  const { entry, sx, sy, sz } = ctx;
  const type = entry.type || "emission";
  const f = fbm3D(x * 2.8 + sx, y * 2.8 + sy, z * 2.8 + sz, 4);

  if (type === "bipolar") {
    const rXZ = Math.hypot(x, z);
    const ay = Math.abs(y);
    if (ay < 0.05) return null;
    const lobeR = 0.08 + 0.56 * Math.pow(ay, 0.85);
    const wall = Math.exp(-Math.pow((rXZ - lobeR * 0.72) / 0.11, 2.0));
    const angle = Math.atan2(z, x);
    const stream = ridged3D(Math.cos(angle) * 2.5 + sx, Math.sin(angle) * 2.5 + sy, ay * 4.8 + sz);
    const d = wall * Math.pow(stream, 1.35) * Math.max(0, 1.0 - ay * 0.95) * 1.4;
    return { d, t: Math.min(1, ay * 1.25), sharp: stream };
  }

  if (type === "reflection") {
    const wisp = fbm3D(x * 1.9 + sx, y * 3.8 + sy, z * 2.4 + sz, 4);
    const halo = Math.exp(-r * r * 3.8);
    const d = halo * Math.pow(Math.max(0, wisp - 0.22) / 0.78, 1.45) * 1.25;
    return { d, t: wisp, sharp: wisp * 0.75 };
  }

  if (type === "planetary") {
    const re = Math.hypot(x, y * 1.12, z * 0.95);
    const shell = Math.exp(-Math.pow((re - (0.58 + (f - 0.5) * 0.14)) / 0.075, 2.0));
    const rXY = Math.hypot(x, y);
    const ring = Math.exp(-Math.pow((rXY - 0.60) / 0.085, 2.0)) * Math.exp(-z * z * 9.0);
    const d = Math.max(shell, ring) * (0.35 + 0.75 * f);
    return { d, t: Math.min(1, re * 1.2), sharp: 0.8 };
  }

  if (type === "snr") {
    const ridge = ridged3D(x * 3.2 + sx, y * 3.2 + sy, z * 3.2 + sz);
    const shell = Math.exp(-Math.pow((r - 0.62) / 0.20, 2.0));
    const d = shell * Math.pow(ridge, 2.2) * 1.85;
    return { d, t: ridge, sharp: ridge };
  }

  if (type === "dark") {
    return null;
  }

  const ridge = ridged3D(x * 2.8 + sx, y * 2.8 + sy, z * 2.8 + sz);
  const env = Math.exp(-r * r * 2.4);
  const d = env * Math.pow(Math.max(0, f * 0.5 + ridge * 0.6 - 0.24), 1.45) * 1.35;
  return { d, t: Math.min(1, ridge * 1.1), sharp: ridge };
}

function defaultDustDensity(x, y, z, ctx) {
  const r = Math.hypot(x, y, z);
  if (r > 1.0) return 0;
  const { entry, sx, sy, sz } = ctx;
  const type = entry.type || "emission";
  const f = fbm3D(x * 3.0 + sx + 11.3, y * 3.0 + sy + 4.7, z * 3.0 + sz + 8.9, 4);

  if (type === "bipolar") {
    const rXZ = Math.hypot(x, z);
    const disk = Math.exp(-y * y * 58.0) * Math.exp(-Math.pow((rXZ - 0.28) / 0.24, 2.0));
    return disk * (0.4 + 0.7 * f);
  }

  if (type === "dark") {
    return Math.exp(-r * r * 3.6) * Math.max(0, f - 0.24) * 1.55;
  }

  return Math.exp(-r * r * 2.2) * Math.max(0, f - 0.40) * 1.65;
}

/**
 * Generates a unified single-pass 3D procedural particle nebula (65k-95k particles)
 * delegating morphology and dust fields to per-nebula modules.
 */
export function generateProceduralParticleNebula(entry) {
  const rand = mulberry32(entry.seed || 101);
  const ctx = createNebulaContext(entry, rand);
  const cfg = entry.proceduralConfig || {};

  const totalBudget = entry.particleCount || 75000;
  const rPc = entry.radiusPc;
  const type = entry.type || "emission";

  const colA = entry.colors.primary.clone();
  const colB = entry.colors.secondary.clone();
  const colDust = entry.colors.dust.clone();
  const tmpCol = new THREE.Color();

  const defaultDustRatio = type === "dark" ? 1.0 : type === "bipolar" ? 0.14 : type === "emission" ? 0.12 : 0.0;
  const dustRatio = cfg.dustRatio ?? defaultDustRatio;
  const dustCount = Math.round(totalBudget * dustRatio);
  const gasBudget = totalBudget - dustCount;

  const pos = new Float32Array(totalBudget * 3);
  const col = new Float32Array(totalBudget * 3);
  const size = new Float32Array(totalBudget);
  const seed = new Float32Array(totalBudget);
  const alpha = new Float32Array(totalBudget);
  const pType = new Float32Array(totalBudget);
  const angle = new Float32Array(totalBudget);

  // Pinned crisp star markers at [0..starCount-1]
  let markers = [];
  if (typeof entry.starMarkers === "function") {
    markers = entry.starMarkers(ctx) || [];
  } else if (Array.isArray(entry.starMarkers)) {
    markers = entry.starMarkers;
  } else {
    const starCount = type === "reflection" ? 32 : type === "emission" ? 48 : type === "snr" ? 18 : type === "planetary" || type === "bipolar" ? 1 : 0;
    const spread = type === "planetary" || type === "bipolar" ? 0.01 : 0.62;
    for (let s = 0; s < starCount; s++) {
      const isCore = s < Math.max(1, Math.floor(starCount * 0.25));
      const rScale = isCore ? 0.45 : 1.0;
      const tint = s % 2 === 0 ? colA : colB;
      markers.push({
        pos: [(rand() - 0.5) * spread * rScale, (rand() - 0.5) * spread * rScale, (rand() - 0.5) * spread * rScale],
        color: isCore ? [2.6, 2.8, 3.4] : [1.4 + tint.r * 1.6, 1.4 + tint.g * 1.6, 1.6 + tint.b * 1.8],
        size: type === "planetary" ? 0.022 : (isCore ? 0.012 : 0.005 + rand() * 0.007),
        alpha: isCore ? 0.92 : (0.38 + rand() * 0.48),
      });
    }
  }
  const starCount = applyStarMarkers(markers, rPc, pos, col, size, seed, alpha, pType, angle, rand);

  const gasFn = entry.evalGasDensity || defaultGasDensity;
  const dustFn = entry.evalDustDensity || defaultDustDensity;

  let cursor = starCount;
  const gasTarget = Math.min(totalBudget, starCount + gasBudget);
  let attempts = 0;
  const maxAttempts = Math.max(1, gasBudget) * 32;
  while (cursor < gasTarget && attempts < maxAttempts) {
    attempts++;
    const x = rand() * 2 - 1;
    const y = rand() * 2 - 1;
    const z = rand() * 2 - 1;
    const res = gasFn(x, y, z, ctx);
    if (!res || rand() > Math.min(1.0, res.d * 1.35)) continue;

    pos[cursor * 3 + 0] = x * rPc;
    pos[cursor * 3 + 1] = y * rPc;
    pos[cursor * 3 + 2] = z * rPc;

    if (res.color) {
      col[cursor * 3 + 0] = res.color[0];
      col[cursor * 3 + 1] = res.color[1];
      col[cursor * 3 + 2] = res.color[2];
    } else {
      tmpCol.copy(colA).lerp(colB, res.t ?? 0.5);
      const hdr = 1.45 + (res.sharp ?? 0.5) * 1.55;
      col[cursor * 3 + 0] = tmpCol.r * hdr;
      col[cursor * 3 + 1] = tmpCol.g * hdr;
      col[cursor * 3 + 2] = tmpCol.b * hdr;
    }

    size[cursor] = rPc * THREE.MathUtils.lerp(0.044, 0.010, res.sharp ?? 0.5) * (0.8 + rand() * 0.5);
    seed[cursor] = rand() * 100.0;
    alpha[cursor] = THREE.MathUtils.lerp(0.14, 0.42, res.sharp ?? 0.5);
    pType[cursor] = 0.0;
    angle[cursor] = rand() * Math.PI * 2;
    cursor++;
  }

  let dFilled = 0;
  let dAttempts = 0;
  const maxDAttempts = Math.max(1, dustCount) * 40;
  while (dFilled < dustCount && cursor < totalBudget && dAttempts < maxDAttempts) {
    dAttempts++;
    const x = rand() * 2 - 1;
    const y = rand() * 2 - 1;
    const z = rand() * 2 - 1;
    const d = dustFn(x, y, z, ctx);
    if (d <= 0.02 || rand() > Math.min(1.0, d * 1.4)) continue;

    pos[cursor * 3 + 0] = x * rPc;
    pos[cursor * 3 + 1] = y * rPc;
    pos[cursor * 3 + 2] = z * rPc;

    col[cursor * 3 + 0] = colDust.r * (0.7 + 0.5 * rand());
    col[cursor * 3 + 1] = colDust.g * (0.7 + 0.5 * rand());
    col[cursor * 3 + 2] = colDust.b * (0.7 + 0.5 * rand());

    size[cursor] = rPc * (0.018 + rand() * 0.024);
    seed[cursor] = rand() * 100.0;
    alpha[cursor] = type === "dark" ? 0.72 + rand() * 0.22 : 0.54 + rand() * 0.24;
    pType[cursor] = 1.0;
    angle[cursor] = rand() * Math.PI * 2;
    cursor++;
    dFilled++;
  }

  shuffleParticlesInPlace(cursor, pos, col, size, seed, alpha, pType, angle, rand, starCount);

  return {
    geometry: buildUnifiedParticleGeometry(cursor, pos, col, size, seed, alpha, pType, angle),
    particleCount: cursor,
  };
}
