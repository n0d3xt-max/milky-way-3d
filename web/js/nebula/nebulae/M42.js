// Orion Nebula (M42) — Hubble-style HDR blister cavity illuminated by the Trapezium cluster
export default {
  id: "M42",
  palette: { primary: "#7c3f2c", secondary: "#3b4c7a", dust: "#0b0604" },
  reconstructConfig: {
    allowDust: true,
    dustRatio: 0.14,
    dustContrast: 0.05,
    volRatio: 0.34,
    outerRatio: 0.05,
    outerGain: 0.42,
    outerAlpha: 0.032,
    starSuppress: 0.65,
    volSizeRange: [0.032, 0.062],
    volAlphaRange: [0.024, 0.068],
    volGain: [0.28, 0.42],
    filSizeRange: [0.0055, 0.016],
    filAlphaRange: [0.065, 0.22],
    filGain: [0.48, 0.85],
    dustSizeRange: [0.012, 0.026],
    dustAlphaRange: [0.55, 0.86],
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    // Cavity centered near Trapezium (slightly above center)
    const cx = nx;
    const cy = ny - 0.08;
    const r2 = Math.min(1.0, cx * cx + cy * cy);
    const curl = ctx.noise.curlNoiseZ(nx * 2.6 + (ctx.seed % 31), ny * 2.6, lum * 2.0, 0.16);

    // Concave bowl with volumetric Z-thickness
    const bowl = -0.36 * (1.0 - r2) + 0.28 * r2;
    if (isDust) {
      // Foreground Dark Bay ("fish-mouth") & OMC-1 dark molecular rim in front of bright gas
      const z = bowl + 0.28 + (1.0 - lum) * 0.16 + (ctx.rand() - 0.5) * 0.08;
      return Math.max(-0.85, Math.min(0.88, z + curl));
    }
    const thickness = (ctx.rand() - 0.5) * 0.26;
    const z = bowl + (lum - 0.42) * 0.20 + thickness;
    return Math.max(-0.85, Math.min(0.85, z + curl));
  },
  evalOuterCloud(x, y, z, ctx) {
    // Subtle, warm/dark outer molecular envelope (no bright pink static halo)
    const r = Math.hypot(x, y, z);
    if (r > 0.94 || r < 0.45) return null;
    const f = ctx.noise.fbm3D(x * 2.2 + ctx.sx, y * 2.2 + ctx.sy, z * 2.2 + ctx.sz, 3);
    const env = Math.exp(-Math.pow((r - 0.68) / 0.22, 2.0)) * Math.max(0, f - 0.34);
    return { d: env * 1.8, t: f * 0.65 };
  },
  starMarkers: [
    // Trapezium Cluster (Theta1 Orionis A, B, C, D) — crisp pinpoints inside cyan-blue core
    { pos: [0.00, 0.08, -0.08], color: [1.9, 2.2, 2.8], size: 0.014, alpha: 0.94 },
    { pos: [-0.03, 0.10, -0.06], color: [1.6, 1.9, 2.5], size: 0.010, alpha: 0.90 },
    { pos: [0.03, 0.06, -0.10], color: [1.6, 1.9, 2.5], size: 0.010, alpha: 0.90 },
    { pos: [0.01, 0.12, -0.09], color: [1.5, 1.8, 2.3], size: 0.009, alpha: 0.88 },
  ],
};
