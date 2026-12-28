// Barnard 68 (B68) — Opaque, starless cold Bok globule (100% dust, zero glowing gas)
export default {
  id: "B68",
  proceduralConfig: {
    dustRatio: 1.0,
  },
  evalGasDensity() {
    return null;
  },
  evalDustDensity(x, y, z, ctx) {
    // Compact asymmetric kidney/ellipsoid (0.55 : 0.48 : 0.45) with sharp outer edge
    const ky = y - 0.08 * x * x;
    const re = Math.hypot(x / 0.55, ky / 0.48, z / 0.45);
    if (re > 1.15) return 0;
    const f = ctx.noise.fbm3D(x * 3.2 + ctx.sx, y * 3.2 + ctx.sy, z * 3.2 + ctx.sz, 4);
    const edge = 0.85 + (f - 0.5) * 0.35;
    if (re > edge) return 0;
    const core = Math.exp(-re * re * 2.2);
    return core * (0.55 + 0.65 * f);
  },
  starMarkers: [],
};
