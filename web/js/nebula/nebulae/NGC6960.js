// Veil Nebula (NGC 6960) — Western Cygnus Loop curved shockwave ribbon (Witch's Broom)
export default {
  id: "NGC6960",
  reconstructConfig: {
    allowDust: false,
    volRatio: 0.22,
    outerRatio: 0.16,
    starSuppress: 0.92,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    // Single curved shockwave sheet (NOT a closed +/- sphere)
    const r2 = Math.min(1.0, nx * nx + ny * ny);
    const curl = ctx.noise.curlNoiseZ(nx * 3.0 + (ctx.seed % 31), ny * 3.0, lum * 2.2, 0.18);
    const z = -0.35 * r2 + 0.16 + (ctx.rand() - 0.5) * 0.16;
    return Math.max(-0.85, Math.min(0.85, z + curl));
  },
  evalOuterCloud(x, y, z, ctx) {
    // Faint hollow Cygnus Loop SNR shell segment rather than a filled sphere
    const r = Math.hypot(x, y, z);
    if (r > 0.96 || r < 0.55) return null;
    const ridge = ctx.noise.ridged3D(x * 3.0 + ctx.sx, y * 3.0 + ctx.sy, z * 3.0 + ctx.sz, 3);
    const shell = Math.exp(-Math.pow((r - 0.80) / 0.12, 2.0));
    const d = shell * Math.pow(ridge, 2.0) * 1.6;
    return { d, t: ridge };
  },
  starMarkers: [
    // 52 Cygni foreground star (iconic anchor near Witch's Broom)
    { pos: [-0.04, 0.05, 0.12], color: [3.6, 3.2, 2.4], size: 0.022, alpha: 0.98 },
  ],
};
