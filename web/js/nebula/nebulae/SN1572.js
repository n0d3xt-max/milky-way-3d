// Tycho's SNR (SN 1572) — Spherical flocculent Type Ia supernova remnant
export default {
  id: "SN1572",
  proceduralConfig: {
    dustRatio: 0.0,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.98) return null;
    const f = ctx.noise.fbm3D(x * 4.5 + ctx.sx, y * 4.5 + ctx.sy, z * 4.5 + ctx.sz, 4);
    const ridge = ctx.noise.ridged3D(x * 4.2 + ctx.sx, y * 4.2 + ctx.sy, z * 4.2 + ctx.sz, 3);
    const shell = Math.exp(-Math.pow((r - 0.72) / 0.16, 2.0));
    const d = shell * Math.pow(f * 0.45 + ridge * 0.65, 1.8) * 2.0;
    return { d, t: ridge, sharp: ridge };
  },
};
