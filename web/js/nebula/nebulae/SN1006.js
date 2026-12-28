// SN 1006 — Bilateral Type Ia supernova remnant with opposing synchrotron shock limbs
export default {
  id: "SN1006",
  proceduralConfig: {
    dustRatio: 0.0,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.98) return null;
    const ridge = ctx.noise.ridged3D(x * 3.2 + ctx.sx, y * 3.2 + ctx.sy, z * 3.2 + ctx.sz, 4);
    const shell = Math.exp(-Math.pow((r - 0.74) / 0.14, 2.0));
    // Bilateral bright NE/SW synchrotron limbs
    const bilat = 0.28 + 0.85 * Math.pow(Math.abs(x / Math.max(0.05, r)), 1.6);
    const d = shell * bilat * Math.pow(ridge, 1.8) * 1.95;
    return { d, t: 1.0 - Math.min(1, bilat * 0.7), sharp: ridge };
  },
};
