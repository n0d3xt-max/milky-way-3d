// Merope Reflection Nebula (NGC 1435 / IC 349) — Striated Rayleigh-scattered Pleiades cirrus
export default {
  id: "IC349",
  proceduralConfig: {
    dustRatio: 0.0,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.95) return null;
    // Striated Pleiades cirrus filaments (3.5:1 directional stretch)
    const wisp = ctx.noise.fbm3D(x * 1.4 + ctx.sx, y * 4.8 + ctx.sy, z * 2.2 + ctx.sz, 4);
    const fine = ctx.noise.ridged3D(x * 1.8 + ctx.sx, y * 5.2 + ctx.sy, z * 2.5 + ctx.sz, 3);
    // Offset illumination centered near Merope (-0.18, +0.22, +0.05)
    const dm = Math.hypot(x + 0.18, y - 0.22, z - 0.05);
    const halo = Math.exp(-dm * dm * 2.6) * 0.8 + Math.exp(-r * r * 3.0) * 0.35;
    const d = halo * Math.pow(Math.max(0, wisp * 0.65 + fine * 0.35 - 0.20), 1.35) * 1.45;
    return { d, t: Math.min(1, wisp * 1.1), sharp: fine * 0.8 };
  },
  starMarkers: [
    // Merope (23 Tauri, B6IV)
    { pos: [-0.18, 0.22, 0.05], color: [3.2, 3.6, 4.6], size: 0.026, alpha: 0.98 },
    { pos: [0.22, -0.15, -0.10], color: [2.6, 2.9, 3.8], size: 0.014, alpha: 0.90 },
    { pos: [-0.32, -0.20, 0.08], color: [2.4, 2.8, 3.6], size: 0.012, alpha: 0.88 },
  ],
};
