import * as THREE from "../../vendor/three.module.min.js";

function hash3(ix, iy, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function noise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz),         n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz),     n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1),     n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

export function fbm3D(x, y, z, octaves = 4) {
  let v = 0, amp = 0.5, freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    v += amp * noise3D(x * freq, y * freq, z * freq);
    freq *= 2.07;
    amp *= 0.5;
  }
  return v;
}

export function ridged3D(x, y, z, octaves = 4) {
  let v = 0, amp = 0.5, freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(fbm3D(x * freq, y * freq, z * freq, 1) * 2.0 - 1.0);
    v += n * n * amp;
    freq *= 2.12;
    amp *= 0.5;
  }
  return v;
}

export function curlNoiseZ(x, y, z, amp = 0.30) {
  const e = 0.08;
  const dFdy = (fbm3D(x + 17.3, y + e, z + 5.1, 2) - fbm3D(x + 17.3, y - e, z + 5.1, 2)) / (2 * e);
  const dFdx = (fbm3D(x + 3.7, y + 11.9, z + e, 2) - fbm3D(x + 3.7, y + 11.9, z - e, 2)) / (2 * e);
  return (dFdy - dFdx) * amp;
}

export function sampleCDF(cdf, totalWeight, u) {
  const target = u * totalWeight;
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Fisher-Yates shuffle across unified particle attribute arrays.
 * Preserves [0..startIdx-1] if startIdx > 0 (e.g., pinned star markers).
 */
export function shuffleParticlesInPlace(count, pos, col, size, seed, alpha, type, angle, rand, startIdx = 0) {
  for (let i = count - 1; i > startIdx; i--) {
    const j = startIdx + Math.floor(rand() * (i - startIdx + 1));
    if (i === j) continue;

    for (let k = 0; k < 3; k++) {
      const tp = pos[i * 3 + k]; pos[i * 3 + k] = pos[j * 3 + k]; pos[j * 3 + k] = tp;
      const tc = col[i * 3 + k]; col[i * 3 + k] = col[j * 3 + k]; col[j * 3 + k] = tc;
    }
    const ts = size[i]; size[i] = size[j]; size[j] = ts;
    const td = seed[i]; seed[i] = seed[j]; seed[j] = td;
    const ta = alpha[i]; alpha[i] = alpha[j]; alpha[j] = ta;
    const tt = type[i]; type[i] = type[j]; type[j] = tt;
    const tang = angle[i]; angle[i] = angle[j]; angle[j] = tang;
  }
}

/**
 * Build unified single-pass BufferGeometry with Uint32Array index buffer
 * for back-to-front LOD-preserving counting sort.
 */
export function buildUnifiedParticleGeometry(count, pos, col, size, seed, alpha, type, angle) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos.subarray(0, count * 3), 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col.subarray(0, count * 3), 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size.subarray(0, count), 1));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed.subarray(0, count), 1));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(alpha.subarray(0, count), 1));
  geo.setAttribute("aType", new THREE.BufferAttribute(type.subarray(0, count), 1));
  geo.setAttribute("aAngle", new THREE.BufferAttribute(angle.subarray(0, count), 1));

  const indices = new Uint32Array(count);
  for (let i = 0; i < count; i++) indices[i] = i;
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Write crisp star markers into indices [0..markers.length-1] so they stay
 * visible across all LOD tiers.
 */
export function applyStarMarkers(markers, radiusPc, pos, col, size, seed, alpha, type, angle, rand) {
  if (!markers || markers.length === 0) return 0;
  let written = 0;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (!m) continue;
    const [nx, ny, nz] = m.pos || [0, 0, 0];
    const [r, g, b] = m.color || [2.2, 2.4, 3.0];
    pos[written * 3 + 0] = nx * radiusPc;
    pos[written * 3 + 1] = ny * radiusPc;
    pos[written * 3 + 2] = nz * radiusPc;
    col[written * 3 + 0] = r;
    col[written * 3 + 1] = g;
    col[written * 3 + 2] = b;
    size[written] = radiusPc * (m.size ?? 0.012);
    seed[written] = rand() * 100.0;
    alpha[written] = m.alpha ?? 0.92;
    type[written] = -1.0; // crisp circular star pinpoint
    angle[written] = 0.0;
    written++;
  }
  return written;
}

export function createNebulaContext(entry, rand) {
  const seed = entry.seed || 101;
  return {
    entry,
    seed,
    sx: (seed % 97) * 0.37,
    sy: (seed % 53) * 0.71,
    sz: (seed % 79) * 0.53,
    rand,
    noise: { noise3D, fbm3D, ridged3D, curlNoiseZ },
  };
}
