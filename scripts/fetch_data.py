#!/usr/bin/env python3
"""Fetch HYG v4.1 star catalog and NASA Exoplanet Archive confirmed exoplanets,
convert to Galactocentric 3D coordinates (parsecs), and pack for WebGL."""

import csv
import json
import math
import os
import re
import struct
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, "raw")
DATA_DIR = os.path.join(ROOT, "web", "data")
os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)

HYG_URL = "https://raw.githubusercontent.com/astronexus/HYG-Database/master/hyg/CURRENT/hygdata_v41.csv"
NASA_EXO_URL = (
    "https://exoplanetarchive.ipac.caltech.edu/TAP/sync?"
    "query=select+pl_name,hostname,ra,dec,sy_dist,pl_rade,pl_bmasse,pl_orbper,"
    "discoverymethod,disc_year,st_teff,st_spectype+from+pscomppars&format=json"
)

# Sun's Galactocentric position in parsecs (GRAVITY 2019: R0 = 8178 pc, z0 = 20.8 pc)
SUN_GAL_X = -8178.0
SUN_GAL_Y = 0.0
SUN_GAL_Z = 20.8

# Standard J2000 Equatorial -> Galactic rotation matrix
EQ_TO_GAL = (
    (-0.0548755604, -0.8734370902, -0.4838350155),
    ( 0.4941094279, -0.4448296300,  0.7469822445),
    (-0.8676661490, -0.1980763734,  0.4559837762),
)


def download(url: str, dest: str) -> None:
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        print(f"Using cached {dest}")
        return
    print(f"Downloading {url} ...")
    req = urllib.request.Request(url, headers={"User-Agent": "GalaxyMap3D/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp, open(dest, "wb") as f:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            f.write(chunk)
    print(f"Saved {dest} ({os.path.getsize(dest) / (1024 * 1024):.2f} MB)")


def radec_dist_to_galactocentric_three(ra_deg: float, dec_deg: float, dist_pc: float):
    """Convert Equatorial (RA deg, Dec deg, dist pc) to Three.js Galactocentric (x, y, z) pc."""
    ra = math.radians(ra_deg)
    dec = math.radians(dec_deg)
    cos_dec = math.cos(dec)
    x_eq = dist_pc * cos_dec * math.cos(ra)
    y_eq = dist_pc * cos_dec * math.sin(ra)
    z_eq = dist_pc * math.sin(dec)

    gx = EQ_TO_GAL[0][0] * x_eq + EQ_TO_GAL[0][1] * y_eq + EQ_TO_GAL[0][2] * z_eq
    gy = EQ_TO_GAL[1][0] * x_eq + EQ_TO_GAL[1][1] * y_eq + EQ_TO_GAL[1][2] * z_eq
    gz = EQ_TO_GAL[2][0] * x_eq + EQ_TO_GAL[2][1] * y_eq + EQ_TO_GAL[2][2] * z_eq

    # Shift from Heliocentric to Galactocentric
    gal_x = gx + SUN_GAL_X
    gal_y = gy + SUN_GAL_Y
    gal_z = gz + SUN_GAL_Z

    # Map to Three.js right-handed Y-up: (gal_x, gal_z, -gal_y)
    return (gal_x, gal_z, -gal_y)


def bv_to_rgb(bv: float):
    """Convert B-V color index [-0.4, 2.0] to RGB [0..255] via Ballesteros formula + Planckian tint."""
    bv = max(-0.4, min(2.0, bv))
    t = 4600.0 * (1.0 / (0.92 * bv + 1.7) + 1.0 / (0.92 * bv + 0.62))
    return teff_to_rgb(t)


def teff_to_rgb(temp_k: float):
    """Approximate stellar blackbody RGB [0..255] from effective temperature in Kelvin."""
    temp = max(1500.0, min(40000.0, temp_k)) / 100.0
    if temp <= 66.0:
        r = 255.0
        g = 99.4708025861 * math.log(temp) - 161.1195681661
        b = 0.0 if temp <= 19.0 else 138.5177312231 * math.log(temp - 10.0) - 305.0447927307
    else:
        r = 329.698727446 * ((temp - 60.0) ** -0.1332047592)
        g = 288.1221695283 * ((temp - 60.0) ** -0.0755148492)
        b = 255.0
    return (
        int(max(0, min(255, round(r)))),
        int(max(0, min(255, round(g)))),
        int(max(0, min(255, round(b)))),
    )


def classify_star(spect: str, absmag: float, ci: float) -> int:
    """Classify HYG star into stellar object type ID:
    0 = Main Sequence, 1 = Blue Giant / O-B, 2 = Red Giant / Carbon,
    3 = Supergiant, 4 = White Dwarf, 5 = Wolf-Rayet
    """
    s = spect.strip()
    if s.startswith("D"):
        return 4  # White Dwarf
    if s.startswith("W"):
        return 5  # Wolf-Rayet
    if "Ia" in s or "Ib" in s or re.search(r"(?<![IV])I(?![IV])", s):
        return 3  # Supergiant
    if s.startswith("C") or s.startswith("S") or "III" in s or "II" in s:
        return 2  # Giant / Carbon
    if s.startswith("O") or (s.startswith("B") and absmag < 0.5):
        return 1  # Blue Giant / O-B
    if absmag < -3.0:
        return 3
    if absmag < 0.5 and ci > 0.85:
        return 2
    return 0


def process_hyg(csv_path: str):
    stars_bin_path = os.path.join(DATA_DIR, "stars.bin")
    named_path = os.path.join(DATA_DIR, "stars_named.json")

    bin_chunks = []
    named_stars = []
    total_count = 0
    class_counts = [0, 0, 0, 0, 0, 0]
    class_names = ["Main Sequence", "Blue Giant (O/B)", "Red Giant", "Supergiant", "White Dwarf", "Wolf-Rayet"]

    with open(csv_path, "r", encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                dist = float(row["dist"])
                ra_hr = float(row["ra"])
                dec_deg = float(row["dec"])
            except (ValueError, KeyError, TypeError):
                continue

            if dist <= 0.0 or dist >= 99999.0:
                if row.get("proper") == "Sol":
                    dist = 0.0
                else:
                    continue

            ra_deg = ra_hr * 15.0
            x, y, z = radec_dist_to_galactocentric_three(ra_deg, dec_deg, dist)

            try:
                absmag = float(row["absmag"])
            except (ValueError, TypeError):
                absmag = 5.0

            try:
                ci = float(row["ci"]) if row.get("ci") else 0.65
            except (ValueError, TypeError):
                ci = 0.65

            spect = (row.get("spect") or "").strip()
            cls_id = classify_star(spect, absmag, ci)
            class_counts[cls_id] += 1

            r, g, b = bv_to_rgb(ci)
            norm_b = max(0.05, min(1.0, (12.0 - absmag) / 18.0))
            mag_byte = int(max(12, min(255, round(norm_b * 255.0))))

            # 20-byte aligned record: x, y, z (f32), r, g, b, mag, cls_id, pad[3] (u8)
            bin_chunks.append(struct.pack("<fffBBBBBBBB", x, y, z, r, g, b, mag_byte, cls_id, 0, 0, 0))
            total_count += 1

            proper = (row.get("proper") or "").strip()
            bf = (row.get("bf") or "").strip()
            hip = (row.get("hip") or "").strip()
            if proper or (absmag < 0.0 and bf) or cls_id in (4, 5):
                label = proper if proper else (bf if bf else f"HIP {hip}" if hip else f"HYG {row.get('id', '')}")
                named_stars.append({
                    "name": label,
                    "hip": hip,
                    "spect": spect,
                    "stype": class_names[cls_id],
                    "cls": cls_id,
                    "absmag": round(absmag, 2),
                    "dist_pc": round(dist, 2),
                    "x": round(x, 3),
                    "y": round(y, 3),
                    "z": round(z, 3),
                    "color": f"#{r:02x}{g:02x}{b:02x}",
                })

    with open(stars_bin_path, "wb") as f:
        for chunk in bin_chunks:
            f.write(chunk)

    with open(named_path, "w", encoding="utf-8") as f:
        json.dump(named_stars, f, separators=(",", ":"))

    print(f"Packed {total_count} stars -> {stars_bin_path} ({os.path.getsize(stars_bin_path) / (1024 * 1024):.2f} MB)")
    print(f"Class breakdown: {dict(zip(class_names, class_counts))}")
    print(f"Saved {len(named_stars)} named/notable stars -> {named_path}")


def process_exoplanets(json_path: str):
    out_path = os.path.join(DATA_DIR, "exoplanets.json")
    with open(json_path, "r", encoding="utf-8") as f:
        raw = json.load(f)

    planets = []
    for row in raw:
        ra = row.get("ra")
        dec = row.get("dec")
        dist = row.get("sy_dist")
        if ra is None or dec is None or dist is None or dist <= 0:
            continue

        x, y, z = radec_dist_to_galactocentric_three(float(ra), float(dec), float(dist))
        teff = row.get("st_teff")
        r, g, b = teff_to_rgb(float(teff)) if teff else (120, 210, 255)

        planets.append({
            "name": row.get("pl_name"),
            "host": row.get("hostname"),
            "x": round(x, 3),
            "y": round(y, 3),
            "z": round(z, 3),
            "dist_pc": round(float(dist), 2),
            "rade": round(float(row["pl_rade"]), 2) if row.get("pl_rade") is not None else None,
            "masse": round(float(row["pl_bmasse"]), 2) if row.get("pl_bmasse") is not None else None,
            "orbper": round(float(row["pl_orbper"]), 2) if row.get("pl_orbper") is not None else None,
            "method": row.get("discoverymethod"),
            "year": row.get("disc_year"),
            "teff": round(float(teff)) if teff is not None else None,
            "spectype": row.get("st_spectype"),
            "color": f"#{r:02x}{g:02x}{b:02x}",
        })

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(planets, f, separators=(",", ":"))

    print(f"Saved {len(planets)} confirmed exoplanets -> {out_path} ({os.path.getsize(out_path) / (1024 * 1024):.2f} MB)")


def build_deep_sky_catalog():
    """Real-coordinate Galactic Black Holes, Pulsars/Magnetars, Nebulae/SNRs, and Star Clusters."""
    # Format: (name, category, subtype, ra_deg, dec_deg, dist_pc, note)
    raw_objects = [
        # Black Holes
        ("Sagittarius A*", "black_hole", "Supermassive Black Hole", 266.4168, -29.0078, 8178.0, "~4.3 million M☉ at Galactic Center"),
        ("Cygnus X-1", "black_hole", "Stellar Black Hole", 299.5903, 35.2016, 2220.0, "21.2 M☉ X-ray binary with HDE 226868"),
        ("Gaia BH1", "black_hole", "Stellar Black Hole", 262.1712, -0.5811, 478.0, "Closest known dormant black hole (~9.6 M☉)"),
        ("Gaia BH3", "black_hole", "Stellar Black Hole", 294.8279, 14.9309, 590.0, "~33 M☉ metal-poor stellar black hole"),
        ("V404 Cygni", "black_hole", "Stellar Black Hole", 306.0159, 33.8672, 2390.0, "~9 M☉ microquasar in Cygnus"),
        ("A0620-00 (V616 Mon)", "black_hole", "Stellar Black Hole", 95.6856, -0.3456, 1060.0, "~6.6 M☉ X-ray nova black hole"),
        ("GRS 1915+105", "black_hole", "Microquasar Black Hole", 288.7981, 10.9458, 8600.0, "~12.4 M☉ relativistic jet source"),
        ("GRO J1655-40", "black_hole", "Stellar Black Hole", 253.5006, -39.8458, 3200.0, "~6.3 M☉ black hole X-ray binary"),
        # Pulsars & Magnetars
        ("Crab Pulsar (PSR B0531+21)", "pulsar", "Young Pulsar", 83.6331, 22.0145, 2000.0, "30.2 Hz pulsar inside Crab Nebula"),
        ("Vela Pulsar (PSR B0833-45)", "pulsar", "Gamma-ray Pulsar", 128.8361, -45.1764, 287.0, "11.2 Hz pulsar in Vela SNR"),
        ("Geminga (PSR J0633+1746)", "pulsar", "Radio-quiet Pulsar", 98.4756, 17.7703, 250.0, "Nearby gamma-ray neutron star"),
        ("PSR B1919+21", "pulsar", "Radio Pulsar", 290.4367, 21.8840, 1000.0, "First pulsar ever discovered (1967)"),
        ("Hulse-Taylor Pulsar (B1913+16)", "pulsar", "Binary Pulsar", 288.8667, 16.1078, 6400.0, "Relativistic binary neutron star"),
        ("Double Pulsar (J0737-3039)", "pulsar", "Double Neutron Star", 114.4635, -30.6613, 1100.0, "Two orbiting pulsars (2.45 h orbit)"),
        ("SGR 1806-20", "pulsar", "Magnetar", 272.1638, -20.4111, 15000.0, "Extreme ~10¹⁵ G magnetic field magnetar"),
        ("1E 2259+586", "pulsar", "Magnetar", 345.2845, 58.8790, 3200.0, "Anomalous X-ray pulsar in CTB 109"),
        # Nebulae & Supernova Remnants
        ("Orion Nebula (M42)", "nebula", "Diffuse Emission Nebula", 83.8221, -5.3911, 412.0, "Closest massive star-forming region"),
        ("Crab Nebula (M1)", "nebula", "Supernova Remnant", 83.6331, 22.0145, 2000.0, "SN 1054 supernova remnant"),
        ("Carina Nebula (NGC 3372)", "nebula", "Emission Nebula", 161.2650, -59.8678, 2600.0, "Home of Eta Carinae"),
        ("Eagle Nebula (M16)", "nebula", "Star-Forming Nebula", 274.7000, -13.8067, 1750.0, "Pillars of Creation"),
        ("Lagoon Nebula (M8)", "nebula", "Emission Nebula", 270.9042, -24.3867, 1250.0, "Giant interstellar cloud in Sagittarius"),
        ("Ring Nebula (M57)", "nebula", "Planetary Nebula", 283.3962, 33.0292, 787.0, "Ionized shell around white dwarf"),
        ("Helix Nebula (NGC 7293)", "nebula", "Planetary Nebula", 337.4106, -20.8372, 200.0, "One of the closest planetary nebulae"),
        ("Veil Nebula (NGC 6960)", "nebula", "Supernova Remnant", 311.4250, 30.7167, 735.0, "Cygnus Loop supernova remnant"),
        ("Cassiopeia A", "nebula", "Supernova Remnant", 350.8500, 58.8150, 3400.0, "Youngest known Galactic SNR (~340 yr)"),
        ("Rosette Nebula (NGC 2237)", "nebula", "H II Region", 97.9750, 4.9500, 1600.0, "Star-forming ring in Monoceros"),
        # Star Clusters
        ("Omega Centauri (NGC 5139)", "cluster", "Globular Cluster", 201.6970, -47.4795, 5430.0, "Largest Milky Way globular (~10M stars)"),
        ("47 Tucanae (NGC 104)", "cluster", "Globular Cluster", 6.0236, -72.0813, 4520.0, "Second-brightest globular cluster"),
        ("Hercules Cluster (M13)", "cluster", "Globular Cluster", 250.4235, 36.4613, 6800.0, "300,000+ stars in Hercules halo"),
        ("Pleiades (M45)", "cluster", "Open Cluster", 56.7500, 24.1167, 136.2, "Seven Sisters hot B-type cluster"),
        ("Hyades", "cluster", "Open Cluster", 66.7500, 15.8667, 47.0, "Nearest open cluster to Sol"),
        ("Beehive Cluster (M44)", "cluster", "Open Cluster", 130.1000, 19.6667, 187.0, "Praesepe open cluster in Cancer"),
        ("Double Cluster (NGC 869)", "cluster", "Open Cluster", 34.7417, 57.1333, 2300.0, "Young supergiant-rich cluster in Perseus"),
    ]

    out = []
    for name, cat, subtype, ra, dec, dist_pc, note in raw_objects:
        x, y, z = radec_dist_to_galactocentric_three(ra, dec, dist_pc)
        out.append({
            "name": name,
            "category": cat,
            "subtype": subtype,
            "x": round(x, 3),
            "y": round(y, 3),
            "z": round(z, 3),
            "dist_pc": dist_pc,
            "note": note,
        })

    out_path = os.path.join(DATA_DIR, "deep_sky.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"Saved {len(out)} deep-sky & exotic objects -> {out_path}")


if __name__ == "__main__":
    hyg_csv = os.path.join(RAW_DIR, "hygdata_v41.csv")
    exo_json = os.path.join(RAW_DIR, "exoplanets.json")
    download(HYG_URL, hyg_csv)
    download(NASA_EXO_URL, exo_json)
    process_hyg(hyg_csv)
    process_exoplanets(exo_json)
    build_deep_sky_catalog()
