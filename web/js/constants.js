import * as THREE from "../vendor/three.module.min.js";

// Physical constants (1 scene unit = 1 parsec)
export const AU_TO_PC = 4.84813681109536e-6;
export const KM_TO_PC = 3.240779289444365e-14;
export const SUN_RADIUS_PC = 2.2564e-8;   // 696,340 km in pc
export const EARTH_RADIUS_PC = 2.0647e-10; // 6,371 km in pc
export const PC_TO_LY = 3.26156;

// True Galactocentric coordinates in Float64 (parsecs)
export const SUN_GAL = new THREE.Vector3(-8178.0, 20.8, 0.0);
export const SGR_A_GAL = new THREE.Vector3(0.0, 0.0, 0.0);

// Ecliptic plane inclination relative to Galactic plane (~60.2 deg) & Solar circular speed
export const ECLIPTIC_TILT_RAD = THREE.MathUtils.degToRad(60.2);
export const GALACTIC_ROTATION_KMS = 228.0;

export const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

export const SOL_PLANETS = [
  { name: "Mercury", host: "Sol", a_au: 0.387, e: 0.2056, iDeg: 7.00, orbper: 87.97, l0Deg: 252.25, spinHours: 1407.6, tiltDeg: 0.03, rade: 0.383, masse: 0.055, tex: "./textures/2k_mercury.jpg", atmoColor: 0x64748b, atmoStrength: 0.05, color: "#9ca3af", method: "Direct Observation", year: "Antiquity", teff: 5778 },
  { name: "Venus", host: "Sol", a_au: 0.723, e: 0.0068, iDeg: 3.39, orbper: 224.7, l0Deg: 181.98, spinHours: -5832.5, tiltDeg: 177.36, rade: 0.949, masse: 0.815, tex: "./textures/2k_venus_atmosphere.jpg", atmoColor: 0xfde68a, atmoStrength: 0.82, color: "#fcd34d", method: "Direct Observation", year: "Antiquity", teff: 5778 },
  {
    name: "Earth", host: "Sol", a_au: 1.000, e: 0.0167, iDeg: 0.00, orbper: 365.256, l0Deg: 100.46, spinHours: 23.9345, tiltDeg: 23.44, rade: 1.000, masse: 1.000, color: "#38bdf8", method: "Homeworld", year: "—", teff: 5778,
    moons: [
      { name: "Moon (Luna)", a_km: 384400, rade: 0.2727, orbper: 27.3217, iDeg: 5.145, color: "#cbd5e1", teff: 270 },
    ],
  },
  {
    name: "Mars", host: "Sol", a_au: 1.524, e: 0.0934, iDeg: 1.85, orbper: 686.98, l0Deg: 355.45, spinHours: 24.6229, tiltDeg: 25.19, rade: 0.532, masse: 0.107, tex: "./textures/2k_mars.jpg", atmoColor: 0xfb923c, atmoStrength: 0.32, color: "#f87171", method: "Direct Observation", year: "Antiquity", teff: 5778,
    moons: [
      { name: "Phobos", a_km: 9376, rade: 0.0018, orbper: 0.3189, iDeg: 1.08, color: "#a8a29e", teff: 233 },
      { name: "Deimos", a_km: 23463, rade: 0.0010, orbper: 1.263, iDeg: 1.79, color: "#d6d3d1", teff: 233 },
    ],
  },
  { name: "Ceres", host: "Sol", isDwarf: true, a_au: 2.769, e: 0.0758, iDeg: 10.59, orbper: 1681.6, l0Deg: 95.99, spinHours: 9.07, tiltDeg: 4.0, rade: 0.074, masse: 0.00016, atmoColor: 0x94a3b8, atmoStrength: 0.0, color: "#94a3b8", method: "Telescope", year: 1801, teff: 5778 },
  {
    name: "Jupiter", host: "Sol", a_au: 5.204, e: 0.0489, iDeg: 1.30, orbper: 4332.59, l0Deg: 34.40, spinHours: 9.925, tiltDeg: 3.13, rade: 11.21, masse: 317.8, tex: "./textures/2k_jupiter.jpg", atmoColor: 0xfdba74, atmoStrength: 0.52, color: "#fdba74",
    hasRing: true, ringProfile: "jupiter", ringSummary: "3D Halo, Main & Amalthea/Thebe Gossamer Rings (1.25–3.1 R_J)", ringComposition: "Microscopic dark silicate rock dust (no ice, moonlet impact ejecta)",
    method: "Direct Observation", year: "Antiquity", teff: 5778,
    moons: [
      { name: "Io", a_km: 421700, rade: 0.286, orbper: 1.769, iDeg: 0.05, color: "#fde047", teff: 110 },
      { name: "Europa", a_km: 671034, rade: 0.245, orbper: 3.551, iDeg: 0.47, color: "#e2e8f0", teff: 102 },
      { name: "Ganymede", a_km: 1070412, rade: 0.413, orbper: 7.155, iDeg: 0.20, color: "#94a3b8", teff: 110 },
      { name: "Callisto", a_km: 1882709, rade: 0.378, orbper: 16.689, iDeg: 0.19, color: "#64748b", teff: 134 },
    ],
  },
  {
    name: "Saturn", host: "Sol", a_au: 9.582, e: 0.0565, iDeg: 2.49, orbper: 10759.22, l0Deg: 49.94, spinHours: 10.656, tiltDeg: 26.73, rade: 9.45, masse: 95.2, tex: "./textures/2k_saturn.jpg", ringTex: "./textures/2k_saturn_ring_alpha.png", atmoColor: 0xfde68a, atmoStrength: 0.52, color: "#fde68a",
    hasRing: true, ringProfile: "saturn", ringSummary: "D, C, B, Cassini Div., A, F, G & Enceladus E Rings (1.11–4.6 R_S)", ringComposition: "95–99% pure crystalline water-ice boulders (cm–m) + trace tholins",
    method: "Direct Observation", year: "Antiquity", teff: 5778,
    moons: [
      { name: "Enceladus", a_km: 237948, rade: 0.0395, orbper: 1.370, iDeg: 0.02, color: "#f8fafc", teff: 75 },
      { name: "Rhea", a_km: 527108, rade: 0.120, orbper: 4.518, iDeg: 0.35, color: "#cbd5e1", teff: 76 },
      { name: "Titan", a_km: 1221870, rade: 0.404, orbper: 15.945, iDeg: 0.35, color: "#fb923c", teff: 94 },
      { name: "Iapetus", a_km: 3560820, rade: 0.115, orbper: 79.321, iDeg: 15.47, color: "#a8a29e", teff: 110 },
    ],
  },
  {
    name: "Uranus", host: "Sol", a_au: 19.201, e: 0.0457, iDeg: 0.77, orbper: 30688.5, l0Deg: 313.23, spinHours: -17.24, tiltDeg: 97.77, rade: 4.01, masse: 14.5, tex: "./textures/2k_uranus.jpg", atmoColor: 0x67e8f9, atmoStrength: 0.62, color: "#67e8f9",
    hasRing: true, ringProfile: "uranus", ringSummary: "13 Narrow Rings: ζ, 6, 5, 4, α, β, η, γ, δ, λ, ε, ν & Blue μ (1.45–3.8 R_U)", ringComposition: "Radiation-blackened carbon/organic boulders + pure blue water-ice μ ring",
    method: "Telescope", year: 1781, teff: 5778,
    moons: [
      { name: "Titania", a_km: 435910, rade: 0.124, orbper: 8.706, iDeg: 0.34, color: "#cbd5e1", teff: 70 },
      { name: "Oberon", a_km: 583520, rade: 0.120, orbper: 13.463, iDeg: 0.06, color: "#94a3b8", teff: 75 },
    ],
  },
  {
    name: "Neptune", host: "Sol", a_au: 30.047, e: 0.0113, iDeg: 1.77, orbper: 60182.0, l0Deg: 304.88, spinHours: 16.11, tiltDeg: 28.32, rade: 3.88, masse: 17.1, tex: "./textures/2k_neptune.jpg", atmoColor: 0x3b82f6, atmoStrength: 0.70, color: "#60a5fa",
    hasRing: true, ringProfile: "neptune", ringSummary: "Galle, LeVerrier, Lassell, Arago & 5 Clumpy Adams Arcs (1.68–2.55 R_N)", ringComposition: "Dark reddish irradiated organic tholin dust & dirty methane/water ice",
    method: "Prediction / Telescope", year: 1846, teff: 5778,
    moons: [
      { name: "Triton", a_km: 354759, rade: 0.212, orbper: -5.877, iDeg: 156.8, color: "#e2e8f0", teff: 38 },
    ],
  },
  {
    name: "Pluto", host: "Sol", isDwarf: true, a_au: 39.482, e: 0.2488, iDeg: 17.16, orbper: 90560.0, l0Deg: 238.93, spinHours: -153.29, tiltDeg: 122.53, rade: 0.186, masse: 0.0022, atmoColor: 0xcbd5e1, atmoStrength: 0.12, color: "#cbd5e1", method: "Telescope", year: 1930, teff: 5778,
    moons: [
      { name: "Charon", a_km: 19591, rade: 0.095, orbper: 6.387, iDeg: 0.08, color: "#94a3b8", teff: 53 },
    ],
  },
  { name: "Eris", host: "Sol", isDwarf: true, a_au: 67.864, e: 0.4361, iDeg: 44.04, orbper: 204199.0, l0Deg: 205.99, spinHours: 25.9, tiltDeg: 78.0, rade: 0.182, masse: 0.0028, atmoColor: 0xe2e8f0, atmoStrength: 0.05, color: "#e2e8f0", method: "Telescope", year: 2005, teff: 5778 },
  // Known Near-Earth Asteroids (NEAs)
  { name: "433 Eros", host: "Sol", isAsteroid: true, a_au: 1.458, e: 0.2229, iDeg: 10.83, orbper: 643.2, l0Deg: 320.0, spinHours: 5.27, tiltDeg: 89.0, rade: 0.0013, masse: 1.1e-9, color: "#a8a29e", method: "Telescope / NEAR", year: 1898, teff: 5778 },
  { name: "101955 Bennu", host: "Sol", isAsteroid: true, a_au: 1.126, e: 0.2037, iDeg: 6.03, orbper: 436.6, l0Deg: 101.7, spinHours: 4.296, tiltDeg: 177.6, rade: 0.00004, masse: 1.2e-14, color: "#78716c", method: "OSIRIS-REx", year: 1999, teff: 5778 },
  { name: "99942 Apophis", host: "Sol", isAsteroid: true, a_au: 0.922, e: 0.1912, iDeg: 3.33, orbper: 323.6, l0Deg: 215.0, spinHours: 30.56, tiltDeg: 165.0, rade: 0.00003, masse: 1.0e-14, color: "#9ca3af", method: "Telescope", year: 2004, teff: 5778 },
  { name: "162173 Ryugu", host: "Sol", isAsteroid: true, a_au: 1.189, e: 0.1902, iDeg: 5.88, orbper: 473.9, l0Deg: 142.0, spinHours: 7.63, tiltDeg: 171.6, rade: 0.00007, masse: 7.5e-14, color: "#57534e", method: "Hayabusa2", year: 1999, teff: 5778 },
  { name: "25143 Itokawa", host: "Sol", isAsteroid: true, a_au: 1.324, e: 0.2802, iDeg: 1.62, orbper: 556.4, l0Deg: 55.0, spinHours: 12.13, tiltDeg: 178.5, rade: 0.00003, masse: 5.9e-15, color: "#d6d3d1", method: "Hayabusa", year: 1998, teff: 5778 },
  // Known Main Asteroid Belt Bodies
  { name: "4 Vesta", host: "Sol", isAsteroid: true, a_au: 2.362, e: 0.0887, iDeg: 7.14, orbper: 1325.8, l0Deg: 20.8, spinHours: 5.34, tiltDeg: 29.0, rade: 0.0412, masse: 4.3e-5, color: "#cbd5e1", method: "Telescope / Dawn", year: 1807, teff: 5778 },
  { name: "2 Pallas", host: "Sol", isAsteroid: true, a_au: 2.773, e: 0.2305, iDeg: 34.84, orbper: 1686.3, l0Deg: 249.0, spinHours: 7.81, tiltDeg: 84.0, rade: 0.0402, masse: 3.4e-5, color: "#94a3b8", method: "Telescope", year: 1802, teff: 5778 },
  { name: "3 Juno", host: "Sol", isAsteroid: true, a_au: 2.669, e: 0.2569, iDeg: 12.99, orbper: 1592.7, l0Deg: 170.0, spinHours: 7.21, tiltDeg: 50.0, rade: 0.0193, masse: 4.5e-6, color: "#a8a29e", method: "Telescope", year: 1804, teff: 5778 },
  { name: "10 Hygiea", host: "Sol", isAsteroid: true, a_au: 3.142, e: 0.1124, iDeg: 3.83, orbper: 2033.8, l0Deg: 290.0, spinHours: 13.8, tiltDeg: 60.0, rade: 0.0340, masse: 1.4e-5, color: "#64748b", method: "Telescope", year: 1849, teff: 5778 },
  { name: "16 Psyche", host: "Sol", isAsteroid: true, isMetallic: true, a_au: 2.921, e: 0.1339, iDeg: 3.10, orbper: 1823.7, l0Deg: 88.0, spinHours: 4.20, tiltDeg: 95.0, rade: 0.0175, masse: 3.8e-6, color: "#cbd5e1", method: "Telescope / Psyche", year: 1852, teff: 5778 },
  { name: "243 Ida", host: "Sol", isAsteroid: true, a_au: 2.862, e: 0.0414, iDeg: 1.13, orbper: 1768.6, l0Deg: 132.0, spinHours: 4.63, tiltDeg: 155.0, rade: 0.0025, masse: 7.0e-9, color: "#a8a29e", method: "Galileo Flyby", year: 1884, teff: 5778 },
  { name: "216 Kleopatra", host: "Sol", isAsteroid: true, isMetallic: true, a_au: 2.794, e: 0.2512, iDeg: 13.10, orbper: 1705.7, l0Deg: 44.0, spinHours: 5.39, tiltDeg: 74.0, rade: 0.0095, masse: 5.0e-7, color: "#94a3b8", method: "Telescope", year: 1880, teff: 5778 },
  // Jupiter Trojans (L4 / L5)
  { name: "624 Hektor", host: "Sol", isAsteroid: true, a_au: 5.235, e: 0.0241, iDeg: 18.18, orbper: 4373.0, l0Deg: 94.4, spinHours: 6.92, tiltDeg: 162.0, rade: 0.0176, masse: 1.3e-6, color: "#a8a29e", method: "Telescope (L4 Trojan)", year: 1907, teff: 5778 },
  { name: "588 Achilles", host: "Sol", isAsteroid: true, a_au: 5.192, e: 0.1476, iDeg: 10.32, orbper: 4320.0, l0Deg: 94.4, spinHours: 7.31, tiltDeg: 45.0, rade: 0.0102, masse: 4.0e-7, color: "#78716c", method: "Telescope (L4 Trojan)", year: 1906, teff: 5778 },
  { name: "617 Patroclus", host: "Sol", isAsteroid: true, a_au: 5.228, e: 0.1390, iDeg: 22.05, orbper: 4364.0, l0Deg: 334.4, spinHours: 102.8, tiltDeg: 90.0, rade: 0.0110, masse: 2.0e-7, color: "#78716c", method: "Telescope (L5 Trojan)", year: 1906, teff: 5778 },
  // Ringed Centaur & Kuiper Belt / Extreme TNOs
  {
    name: "10199 Chariklo", host: "Sol", isAsteroid: true, a_au: 15.822, e: 0.1721, iDeg: 23.38, orbper: 22990.0, l0Deg: 142.0, spinHours: 7.004, tiltDeg: 58.0, rade: 0.0198, masse: 1.0e-6, color: "#64748b",
    hasRing: true, ringProfile: "chariklo", ringSummary: "Twin Narrow Rings Oiapoque (C1R, 391 km) & Chuí (C2R, 405 km)", ringComposition: "~20% crystalline water ice + 80% dark carbonaceous silicates (JWST NIRSpec)",
    method: "Occultation / JWST", year: 1997, teff: 5778,
  },
  {
    name: "Haumea", host: "Sol", isAsteroid: true, a_au: 43.218, e: 0.1913, iDeg: 28.19, orbper: 103774.0, l0Deg: 215.0, spinHours: 3.92, tiltDeg: 126.0, rade: 0.122, masse: 0.00067, color: "#f1f5f9",
    hasRing: true, ringProfile: "haumea", ringSummary: "3:1 Spin-Orbit Resonance Ring (2,287 km, ~70 km wide)", ringComposition: "Crystalline water ice mixed with silicate rock & dark organics",
    method: "Telescope / Occultation", year: 2004, teff: 5778,
  },
  { name: "Makemake", host: "Sol", isDwarf: true, a_au: 45.715, e: 0.1559, iDeg: 29.00, orbper: 112897.0, l0Deg: 165.0, spinHours: 22.8, tiltDeg: 29.0, rade: 0.112, masse: 0.00052, atmoColor: 0xfdba74, atmoStrength: 0.02, color: "#fdba74", method: "Telescope", year: 2005, teff: 5778 },
  {
    name: "50000 Quaoar", host: "Sol", isDwarf: true, a_au: 43.694, e: 0.0396, iDeg: 7.99, orbper: 105490.0, l0Deg: 290.0, spinHours: 17.68, tiltDeg: 14.0, rade: 0.087, masse: 0.00020, atmoColor: 0x94a3b8, atmoStrength: 0.0, color: "#cbd5e1",
    hasRing: true, ringProfile: "quaoar", ringSummary: "Beyond-Roche Rings Q2R (2,520 km / 4.5 R_Q) & Q1R (4,060 km / 7.4 R_Q)", ringComposition: "Ultra-cold elastic crystalline water ice & methane-tholin clumpy arcs (ESA Cheops / JWST)",
    method: "Telescope / ESA Cheops", year: 2002, teff: 5778,
    moons: [
      { name: "Weywot", a_km: 14500, rade: 0.013, orbper: 12.438, iDeg: 1.2, color: "#78716c", teff: 44 },
    ],
  },
  { name: "90377 Sedna", host: "Sol", isDwarf: true, a_au: 506.0, e: 0.8496, iDeg: 11.93, orbper: 4160000.0, l0Deg: 358.0, spinHours: 10.27, tiltDeg: 15.0, rade: 0.078, masse: 0.00017, atmoColor: 0xf87171, atmoStrength: 0.0, color: "#f87171", method: "Telescope", year: 2003, teff: 5778 },
];

export const LANDMARKS = [
  { text: "Sagittarius A* · Galactic Core", pos: SGR_A_GAL, cls: "center" },
  { text: "Sol · Local Bubble", pos: SUN_GAL, cls: "sol" },
  { text: "Perseus Arm", pos: new THREE.Vector3(-10400, 0, 1800), cls: "" },
  { text: "Scutum–Centaurus Arm", pos: new THREE.Vector3(-3400, 0, -4800), cls: "" },
  { text: "Radcliffe Wave", pos: new THREE.Vector3(-8420, -45, 280), cls: "" },
  { text: "Kepler Field", pos: new THREE.Vector3(-7650, 165, -720), cls: "" },
];

export function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
