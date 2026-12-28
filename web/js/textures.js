import * as THREE from "../vendor/three.module.min.js";
import { mulberry32 } from "./constants.js";

const texLoader = new THREE.TextureLoader();
const planetTextureCache = new Map();

export function getCachedTexture(path, isSrgb = true) {
  if (!planetTextureCache.has(path)) {
    const t = texLoader.load(path);
    if (isSrgb) t.colorSpace = THREE.SRGBColorSpace;
    planetTextureCache.set(path, t);
  }
  return planetTextureCache.get(path);
}

let earthTextures = null;
export function getEarthTextures() {
  if (!earthTextures) {
    earthTextures = {
      map: getCachedTexture("./textures/earth_atmos_2048.jpg", true),
      spec: getCachedTexture("./textures/earth_specular_2048.jpg", false),
      clouds: getCachedTexture("./textures/earth_clouds_1024.png", false),
    };
  }
  return earthTextures;
}

export function makeNebulaTexture(innerHex, midHex) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0.0, innerHex);
  g.addColorStop(0.38, midHex);
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function makeFilamentNebulaTexture(r1, g1, b1, r2, g2, b2, seed) {
  const sz = 256;
  const c = document.createElement("canvas");
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  const rand = mulberry32(seed);
  const ox = rand() * 50, oy = rand() * 50;

  const h2 = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const n2 = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = h2(ix, iy), b = h2(ix + 1, iy), e = h2(ix, iy + 1), f = h2(ix + 1, iy + 1);
    return a + (b - a) * ux + (e - a) * uy + (a - b - e + f) * ux * uy;
  };
  const fbm = (x, y) => {
    let v = 0, a = 0.5;
    for (let i = 0; i < 4; i++) {
      v += a * n2(x, y);
      x = x * 2.05 + 1.7;
      y = y * 2.05 + 9.2;
      a *= 0.5;
    }
    return v;
  };

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const nx = (x / sz - 0.5) * 2.0;
      const ny = (y / sz - 0.5) * 2.0;
      const r = Math.hypot(nx, ny);
      const mask = Math.max(0, 1 - r * r);
      const w = fbm(nx * 2.4 + ox, ny * 2.4 + oy);
      const val = fbm(nx * 3.2 + w * 1.8 + ox, ny * 3.2 + w * 1.8 + oy);
      const filament = Math.pow(Math.max(0, val - 0.22) * 1.4, 1.35) * mask * mask;
      const idx = (y * sz + x) * 4;
      d[idx] = Math.min(255, Math.round(r1 * (1 - w) + r2 * w));
      d[idx + 1] = Math.min(255, Math.round(g1 * (1 - w) + g2 * w));
      d[idx + 2] = Math.min(255, Math.round(b1 * (1 - w) + b2 * w));
      d[idx + 3] = Math.min(255, Math.round(filament * 115));
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
