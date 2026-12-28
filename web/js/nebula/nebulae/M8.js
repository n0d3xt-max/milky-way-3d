// Lagoon Nebula (M8) — Elliptical H II cavity with central Hourglass / Herschel 36 & dark rift
export default {
  id: "M8",
  reconstructConfig: {
    allowDust: true,
    dustRatio: 0.13,
    dustContrast: 0.08,
    volRatio: 0.28,
    outerRatio: 0.28,
    starSuppress: 0.92,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    // 2:1 elliptical cavity
    const r2 = Math.min(1.0, nx * nx + (ny / 0.65) * (ny / 0.65));
    const curl = ctx.noise.curlNoiseZ(nx * 2.6 + (ctx.seed % 31), ny * 2.6, lum * 2.0, 0.18);
    if (isDust) {
      const z = 0.18 + (1.0 - lum) * 0.16 + (ctx.rand() - 0.5) * 0.12;
      return Math.max(-0.85, Math.min(0.85, z + curl));
    }
    const z = -0.28 * (1.0 - r2) + 0.22 * r2 + (lum - 0.45) * 0.22 + (ctx.rand() - 0.5) * 0.26;
    return Math.max(-0.85, Math.min(0.85, z + curl));
  },
  starMarkers: [
    // Herschel 36 ionizing O-star
    { pos: [-0.04, -0.02, -0.05], color: [3.2, 3.4, 4.2], size: 0.020, alpha: 0.96 },
  ],
};
