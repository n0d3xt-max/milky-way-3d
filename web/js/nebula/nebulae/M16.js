// Eagle Nebula (M16) — Pillars of Creation in 3D foreground dust relief inside 35' H II cavity
export default {
  id: "M16",
  reconstructConfig: {
    allowDust: true,
    dustRatio: 0.14,
    dustContrast: 0.08,
    volRatio: 0.26,
    outerRatio: 0.26,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    // Coherent cylindrical/conical Z-thickness for the 3 pillars, low curl shear
    const curl = ctx.noise.curlNoiseZ(nx * 2.0 + (ctx.seed % 29), ny * 2.0, lum * 1.5, 0.10);
    if (isDust) {
      // Foreground dust columns pointing toward upper-left OB stars
      const z = 0.22 + (1.0 - lum) * 0.18 + (ctx.rand() - 0.5) * 0.16;
      return Math.max(-0.85, Math.min(0.85, z + curl));
    }
    const z = -0.14 + lum * 0.30 + (ctx.rand() - 0.5) * 0.26;
    return Math.max(-0.85, Math.min(0.85, z + curl));
  },
  evalOuterCloud(x, y, z, ctx) {
    // Blister cavity shell for the wider 35' M16 H II region
    const r = Math.hypot(x, y, z);
    if (r > 0.95) return null;
    const f = ctx.noise.fbm3D(x * 2.4 + ctx.sx, y * 2.4 + ctx.sy, z * 2.4 + ctx.sz, 3);
    const cavity = Math.exp(-Math.pow((r - 0.58) / 0.26, 2.0));
    const d = cavity * Math.max(0, f - 0.25) * 2.2;
    return { d, t: f };
  },
};
