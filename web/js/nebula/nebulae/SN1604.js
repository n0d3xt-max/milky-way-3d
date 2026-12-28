// Kepler's SNR (SN 1604) — Asymmetric bow-shock Type Ia supernova remnant
export default {
  id: "SN1604",
  proceduralConfig: {
    dustRatio: 0.0,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.98) return null;
    const ridge = ctx.noise.ridged3D(x * 3.8 + ctx.sx, y * 3.8 + ctx.sy, z * 3.8 + ctx.sz, 4);
    const shell = Math.exp(-Math.pow((r - 0.70) / 0.15, 2.0));
    // Compressed bright northern bow-shock rim
    const bow = 0.35 + 0.85 * Math.max(0, y / Math.max(0.05, r));
    const d = shell * bow * Math.pow(ridge, 1.8) * 2.1;
    return { d, t: ridge, sharp: ridge };
  },
};
