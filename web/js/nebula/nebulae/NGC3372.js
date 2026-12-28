// Carina Nebula (NGC 3372) — Wide-field star-forming complex with Keyhole & Eta Carinae
export default {
  id: "NGC3372",
  reconstructConfig: {
    allowDust: true,
    dustRatio: 0.10,
    dustContrast: 0.09,
    volRatio: 0.28,
    outerRatio: 0.24,
    starSuppress: 0.94, // dense southern Milky Way field stars
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    const r2 = Math.min(1.0, nx * nx + ny * ny);
    const curl = ctx.noise.curlNoiseZ(nx * 2.5 + (ctx.seed % 31), ny * 2.5, lum * 2.0, 0.22);
    if (isDust) {
      const z = 0.18 + (1.0 - lum) * 0.20 + (ctx.rand() - 0.5) * 0.14;
      return Math.max(-0.85, Math.min(0.85, z + curl));
    }
    const z = -0.22 * (1.0 - r2) + 0.18 * r2 + (lum - 0.45) * 0.24 + (ctx.rand() - 0.5) * 0.36;
    return Math.max(-0.85, Math.min(0.85, z + curl));
  },
  starMarkers: [
    // Eta Carinae (luminous hypergiant)
    { pos: [0.05, 0.02, 0.0], color: [3.8, 3.2, 2.4], size: 0.024, alpha: 0.98 },
  ],
};
