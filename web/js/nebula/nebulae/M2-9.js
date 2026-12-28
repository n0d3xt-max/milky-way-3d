// Twin Jet Nebula (M2-9) — Narrow collimated parabolic twin jets & thin equatorial waist
export default {
  id: "M2-9",
  proceduralConfig: {
    dustRatio: 0.10,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 1.0) return null;
    const rXZ = Math.hypot(x, z);
    const ay = Math.abs(y);
    if (ay < 0.04) return null;

    // Narrow collimated parabolic twin jets (~15 deg opening)
    const lobeR = 0.05 + 0.24 * Math.sqrt(ay);
    const wall = Math.exp(-Math.pow((rXZ - lobeR * 0.82) / 0.075, 2.0));
    const angle = Math.atan2(z, x);
    const knots = ctx.noise.ridged3D(Math.cos(angle) * 2.2 + ctx.sx, Math.sin(angle) * 2.2 + ctx.sy, ay * 5.8 + ctx.sz, 3);
    // Bright inner shock knots
    const knotBoost = 1.0 + 0.6 * Math.exp(-Math.pow((ay - 0.48) / 0.14, 2.0));
    const d = wall * Math.pow(knots, 1.15) * knotBoost * Math.max(0, 1.0 - ay * 0.94) * 3.2;
    return { d, t: Math.min(1, ay * 1.15), sharp: knots };
  },
  evalDustDensity(x, y, z, ctx) {
    const rXZ = Math.hypot(x, z);
    if (Math.abs(y) > 0.09 || rXZ > 0.35) return 0;
    const f = ctx.noise.fbm3D(x * 4.0 + ctx.sx, y * 6.0 + ctx.sy, z * 4.0 + ctx.sz, 3);
    const waist = Math.exp(-Math.pow(y / 0.035, 2.0)) * Math.exp(-Math.pow((rXZ - 0.14) / 0.10, 2.0));
    return waist * (0.45 + 0.65 * f) * 2.8;
  },
  starMarkers: [
    // Central symbiotic binary star
    { pos: [0.0, 0.0, 0.0], color: [3.2, 3.3, 4.0], size: 0.020, alpha: 0.96 },
  ],
};
