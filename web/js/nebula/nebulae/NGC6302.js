// Butterfly Nebula (NGC 6302) — Wide hourglass wings & thick equatorial dust torus
export default {
  id: "NGC6302",
  proceduralConfig: {
    dustRatio: 0.18,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 1.0) return null;
    const rXZ = Math.hypot(x, z);
    const ay = Math.abs(y);
    if (ay < 0.08) return null;

    // Wide flared butterfly wings (~50 deg opening angle)
    const lobeR = 0.06 + 0.78 * Math.pow(ay, 0.75);
    const wall = Math.exp(-Math.pow((rXZ - lobeR * 0.75) / 0.14, 2.0));
    const angle = Math.atan2(z, x);
    const fingers = ctx.noise.ridged3D(Math.cos(angle) * 3.2 + ctx.sx, Math.sin(angle) * 3.2 + ctx.sy, ay * 4.2 + ctx.sz, 4);
    const d = wall * Math.pow(fingers, 1.25) * Math.max(0, 1.0 - ay * 0.88) * 1.55;
    return { d, t: Math.min(1, ay * 1.2), sharp: fingers };
  },
  evalDustDensity(x, y, z, ctx) {
    const rXZ = Math.hypot(x, z);
    if (Math.abs(y) > 0.18 || rXZ > 0.65 || rXZ < 0.08) return 0;
    const f = ctx.noise.fbm3D(x * 3.5 + ctx.sx, y * 5.0 + ctx.sy, z * 3.5 + ctx.sz, 4);
    // Thick equatorial dust torus obscuring central star
    const torus = Math.exp(-Math.pow(y / 0.075, 2.0)) * Math.exp(-Math.pow((rXZ - 0.30) / 0.18, 2.0));
    return torus * (0.45 + 0.75 * f);
  },
  starMarkers: [
    // Obscured central Wolf-Rayet / white dwarf core
    { pos: [0.0, 0.0, 0.0], color: [3.2, 3.4, 4.0], size: 0.016, alpha: 0.85 },
  ],
};
