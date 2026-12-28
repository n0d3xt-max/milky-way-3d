// Rosette Nebula (NGC 2237) — Hollow 3D Stromgren cavity around NGC 2244 O-star cluster
export default {
  id: "NGC2237",
  reconstructConfig: {
    allowDust: true,
    dustRatio: 0.10,
    dustContrast: 0.08,
    volRatio: 0.28,
    starSuppress: 0.95, // DSS-II optical plate has heavy field-star contamination
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    const r2 = Math.min(0.98, nx * nx + ny * ny);
    const r = Math.sqrt(r2);
    const curl = ctx.noise.curlNoiseZ(nx * 2.6 + (ctx.seed % 31), ny * 2.6, lum * 2.0, 0.20);

    // Evacuated central bubble (r < 0.32), thick ionized shell outward
    const shell = Math.sqrt(Math.max(0.04, 0.92 - r2)) * 0.64;
    if (isDust) {
      // Inward-pointing elephant-trunk dust lanes
      const z = (ctx.rand() < 0.5 ? 1 : -1) * shell * 0.65 + (ctx.rand() - 0.5) * 0.22;
      return Math.max(-0.85, Math.min(0.85, z + curl));
    }
    const cavityBias = r < 0.32 ? 0.85 : 0.72;
    const z = (ctx.rand() < 0.5 ? 1 : -1) * shell * cavityBias + (ctx.rand() - 0.5) * 0.24;
    return Math.max(-0.88, Math.min(0.88, z + curl));
  },
  starMarkers: [
    // NGC 2244 central O-star cluster
    { pos: [0.00, 0.00, 0.0], color: [3.0, 3.3, 4.2], size: 0.020, alpha: 0.98 },
    { pos: [-0.06, 0.04, 0.04], color: [2.8, 3.1, 3.9], size: 0.016, alpha: 0.95 },
    { pos: [0.05, -0.04, -0.03], color: [2.8, 3.1, 3.9], size: 0.015, alpha: 0.95 },
    { pos: [0.03, 0.06, 0.02], color: [2.6, 2.9, 3.6], size: 0.014, alpha: 0.92 },
  ],
};
