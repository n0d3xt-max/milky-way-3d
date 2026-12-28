// W51 — Massive Sagittarius-arm star-forming H II complex
export default {
  id: "W51",
  proceduralConfig: {
    dustRatio: 0.18,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x / 1.0, y / 0.82, z / 0.72);
    if (r > 1.0) return null;
    const f = ctx.noise.fbm3D(x * 2.8 + ctx.sx, y * 2.8 + ctx.sy, z * 2.8 + ctx.sz, 4);
    const ridge = ctx.noise.ridged3D(x * 3.2 + ctx.sx, y * 3.2 + ctx.sy, z * 3.2 + ctx.sz, 4);
    const env = Math.exp(-r * r * 2.4);
    const d = env * Math.pow(Math.max(0, f * 0.52 + ridge * 0.58 - 0.22), 1.35) * 1.5;
    return { d, t: Math.min(1, ridge * 1.1), sharp: ridge };
  },
};
