// Sgr B2 — Dense Central Molecular Zone cloud with embedded ultra-compact H II cores
export default {
  id: "SgrB2",
  proceduralConfig: {
    dustRatio: 0.36,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.90) return null;
    const f = ctx.noise.fbm3D(x * 3.2 + ctx.sx, y * 3.2 + ctx.sy, z * 3.2 + ctx.sz, 4);
    // Embedded Sgr B2(N) and Sgr B2(M) hot cores
    const north = Math.exp(-Math.pow(Math.hypot(x, y - 0.16, z) / 0.18, 2.0));
    const main = Math.exp(-Math.pow(Math.hypot(x + 0.04, y + 0.06, z) / 0.22, 2.0));
    const d = (Math.exp(-r * r * 3.6) * Math.max(0, f - 0.26) + (north + main) * 0.75) * 1.55;
    return { d, t: Math.min(1, f * 0.7 + (north + main) * 0.5), sharp: Math.min(1, 0.4 + (north + main) * 0.6) };
  },
  evalDustDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.95) return 0;
    const f = ctx.noise.fbm3D(x * 2.8 + ctx.sx + 5.1, y * 2.8 + ctx.sy, z * 2.8 + ctx.sz, 4);
    return Math.exp(-r * r * 2.4) * Math.max(0, f - 0.22) * 1.85;
  },
};
