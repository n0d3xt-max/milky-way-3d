// W49A — Hyper-luminous starburst H II region with twin embedded OB clusters
export default {
  id: "W49A",
  proceduralConfig: {
    dustRatio: 0.16,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.96) return null;
    const f = ctx.noise.fbm3D(x * 3.0 + ctx.sx, y * 3.0 + ctx.sy, z * 3.0 + ctx.sz, 4);
    const ridge = ctx.noise.ridged3D(x * 3.4 + ctx.sx, y * 3.4 + ctx.sy, z * 3.4 + ctx.sz, 4);
    // Bright compact double-lobe starburst core
    const c1 = Math.exp(-Math.pow(Math.hypot(x - 0.14, y - 0.04, z) / 0.24, 2.0));
    const c2 = Math.exp(-Math.pow(Math.hypot(x + 0.16, y + 0.06, z) / 0.20, 2.0));
    const env = Math.exp(-r * r * 3.2);
    const d = (env * Math.pow(Math.max(0, f * 0.5 + ridge * 0.5 - 0.20), 1.3) + (c1 + c2) * 0.65) * 1.45;
    return { d, t: Math.min(1, ridge * 0.9 + (c1 + c2) * 0.35), sharp: Math.min(1, ridge + (c1 + c2) * 0.4) };
  },
  starMarkers: [
    { pos: [0.14, 0.04, 0.0], color: [3.2, 3.5, 4.4], size: 0.018, alpha: 0.96 },
    { pos: [-0.16, -0.06, 0.02], color: [3.0, 3.3, 4.2], size: 0.016, alpha: 0.94 },
  ],
};
