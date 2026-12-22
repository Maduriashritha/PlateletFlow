"""Synthetic data generator for PlateletFlow (5 Real Hyderabad Blood Centers).

Generates three realistic CSV datasets in /backend/data/:
  1. hospitals.csv          - 5 real Hyderabad blood centers with accurate WGS84 lat/lng,
                              realistic pairwise road transit hours, hard_floor=2,
                              and risk_ceiling=0.35:
                                * NIMS Blood Bank, Punjagutta (Level 1 Trauma / Govt)
                                * Osmania General Hospital Blood Bank, Afzalgunj (Major Govt Trauma)
                                * Gandhi Hospital Blood Centre, Musheerabad (Govt Tertiary)
                                * CARE Hospitals Blood Centre, Banjara Hills (Private Multi-Specialty)
                                * Yashoda Hospitals Blood Centre, Somajiguda (Private High-Volume)
  2. historical_demand.csv  - 180 days of 12-hour platelet demand logs per hospital with
                              weekday/weekend seasonality, scheduled surgery flags, and
                              trauma spikes.
  3. inventory.csv          - eRaktKosh-style platelet unit snapshot (5-7 day / 120-168h
                              shelf life) with unit_id, hospital_id, abo_type, and
                              hours_to_expiry.
"""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

DATA_DIR = Path(__file__).resolve().parent / "data"


def build_hospitals_df() -> pd.DataFrame:
    """Create the 5-hospital real Hyderabad blood bank network with pairwise road transit hours."""
    hospitals = [
        {
            "hospital_id": "NIMS",
            "name": "NIMS Blood Bank, Punjagutta",
            "short_name": "NIMS Punjagutta",
            "tier": "Level 1 Trauma / Govt",
            "area": "Punjagutta, Hyderabad",
            "lat": 17.4222,
            "lng": 78.4519,
            "hard_floor": 2,
            "risk_ceiling": 0.35,
            "transit_to_NIMS": 0.0,
            "transit_to_OSMANIA": 0.50,
            "transit_to_GANDHI": 0.42,
            "transit_to_CARE": 0.22,
            "transit_to_YASHODA": 0.15,
        },
        {
            "hospital_id": "OSMANIA",
            "name": "Osmania General Hospital Blood Bank, Afzalgunj",
            "short_name": "Osmania Afzalgunj",
            "tier": "Major Govt Trauma",
            "area": "Afzalgunj, Hyderabad",
            "lat": 17.3738,
            "lng": 78.4744,
            "hard_floor": 2,
            "risk_ceiling": 0.35,
            "transit_to_NIMS": 0.50,
            "transit_to_OSMANIA": 0.0,
            "transit_to_GANDHI": 0.45,
            "transit_to_CARE": 0.45,
            "transit_to_YASHODA": 0.48,
        },
        {
            "hospital_id": "GANDHI",
            "name": "Gandhi Hospital Blood Centre, Musheerabad",
            "short_name": "Gandhi Musheerabad",
            "tier": "Govt Tertiary",
            "area": "Musheerabad, Hyderabad",
            "lat": 17.4243,
            "lng": 78.5045,
            "hard_floor": 2,
            "risk_ceiling": 0.35,
            "transit_to_NIMS": 0.42,
            "transit_to_OSMANIA": 0.45,
            "transit_to_GANDHI": 0.0,
            "transit_to_CARE": 0.50,
            "transit_to_YASHODA": 0.38,
        },
        {
            "hospital_id": "CARE",
            "name": "CARE Hospitals Blood Centre, Banjara Hills",
            "short_name": "CARE Banjara Hills",
            "tier": "Private Multi-Specialty",
            "area": "Banjara Hills, Hyderabad",
            "lat": 17.4126,
            "lng": 78.4482,
            "hard_floor": 2,
            "risk_ceiling": 0.35,
            "transit_to_NIMS": 0.22,
            "transit_to_OSMANIA": 0.45,
            "transit_to_GANDHI": 0.50,
            "transit_to_CARE": 0.0,
            "transit_to_YASHODA": 0.25,
        },
        {
            "hospital_id": "YASHODA",
            "name": "Yashoda Hospitals Blood Centre, Somajiguda",
            "short_name": "Yashoda Somajiguda",
            "tier": "Private High-Volume",
            "area": "Somajiguda, Hyderabad",
            "lat": 17.4267,
            "lng": 78.4567,
            "hard_floor": 2,
            "risk_ceiling": 0.35,
            "transit_to_NIMS": 0.15,
            "transit_to_OSMANIA": 0.48,
            "transit_to_GANDHI": 0.38,
            "transit_to_CARE": 0.25,
            "transit_to_YASHODA": 0.0,
        },
    ]
    return pd.DataFrame(hospitals)


def build_historical_demand_df(days: int = 180, seed: int = 42) -> pd.DataFrame:
    """Generate 180 days of 12-hour (day/night) platelet demand logs per hospital."""
    rng = np.random.default_rng(seed)
    start_date = date(2026, 6, 1)

    # Realistic 12-hour Poisson base demand rates across the 5 Hyderabad tiers
    base_rates = {
        "NIMS": 1.18,      # Level 1 Trauma (~1.5-1.65 mean with trauma/surgeries)
        "OSMANIA": 0.98,   # Major Govt Trauma (~1.25 mean)
        "GANDHI": 0.72,    # Govt Tertiary (~0.85 mean)
        "YASHODA": 0.42,   # Private High-Volume (~0.48 mean)
        "CARE": 0.30,      # Private Multi-Specialty (~0.35 mean)
    }
    surgery_prob = {
        "NIMS": 0.55,
        "OSMANIA": 0.45,
        "GANDHI": 0.48,
        "YASHODA": 0.52,
        "CARE": 0.35,
    }
    trauma_prob = {
        "NIMS": 0.24,
        "OSMANIA": 0.20,
        "GANDHI": 0.12,
        "YASHODA": 0.06,
        "CARE": 0.04,
    }

    rows: list[dict] = []
    window_idx = 0

    for day_offset in range(days):
        current_date = start_date + timedelta(days=day_offset)
        dow = current_date.weekday()  # 0=Mon .. 6=Sun
        is_weekend = 1 if dow >= 5 else 0

        for shift in ("day", "night"):
            is_night = 1 if shift == "night" else 0
            window_idx += 1

            for hosp_id, base_rate in base_rates.items():
                p_surg = (
                    surgery_prob[hosp_id]
                    * (0.20 if is_weekend else 1.0)
                    * (0.25 if is_night else 1.0)
                )
                scheduled_surgery_flag = int(rng.random() < p_surg)

                p_trauma = (
                    trauma_prob[hosp_id]
                    * (1.45 if is_weekend else 1.0)
                    * (1.35 if is_night else 0.80)
                )
                trauma_spike = int(rng.random() < min(p_trauma, 0.85))

                log_rate = np.log(base_rate)
                if hosp_id in ("NIMS", "OSMANIA"):
                    log_rate += 0.12 * is_weekend + 0.08 * is_night
                else:
                    log_rate += -0.10 * is_weekend - 0.08 * is_night

                log_rate += 0.34 * scheduled_surgery_flag
                log_rate += 0.62 * trauma_spike

                expected_lambda = float(np.exp(log_rate))
                demand_units = int(rng.poisson(expected_lambda))

                rows.append(
                    {
                        "window_id": window_idx,
                        "date": current_date.isoformat(),
                        "shift": shift,
                        "hospital_id": hosp_id,
                        "day_of_week": dow,
                        "is_weekend": is_weekend,
                        "scheduled_surgery_flag": scheduled_surgery_flag,
                        "trauma_spike": trauma_spike,
                        "demand_units": demand_units,
                    }
                )

    return pd.DataFrame(rows)


def build_inventory_df() -> pd.DataFrame:
    """Create eRaktKosh-style platelet unit inventory snapshot (5-7 day / 120-168h shelf life)."""
    units = [
        # NIMS Blood Bank, Punjagutta: 3 units (1 expiring in 10h — mirrors Proof Scenario)
        {"unit_id": "PLT-NIMS-01", "hospital_id": "NIMS", "abo_type": "O", "hours_to_expiry": 10.0},
        {"unit_id": "PLT-NIMS-02", "hospital_id": "NIMS", "abo_type": "A", "hours_to_expiry": 76.0},
        {"unit_id": "PLT-NIMS-03", "hospital_id": "NIMS", "abo_type": "O", "hours_to_expiry": 132.0},
        # Osmania General Hospital Blood Bank, Afzalgunj: 4 units
        {"unit_id": "PLT-OGH-01", "hospital_id": "OSMANIA", "abo_type": "O", "hours_to_expiry": 14.0},
        {"unit_id": "PLT-OGH-02", "hospital_id": "OSMANIA", "abo_type": "B", "hours_to_expiry": 58.0},
        {"unit_id": "PLT-OGH-03", "hospital_id": "OSMANIA", "abo_type": "A", "hours_to_expiry": 108.0},
        {"unit_id": "PLT-OGH-04", "hospital_id": "OSMANIA", "abo_type": "O", "hours_to_expiry": 148.0},
        # Gandhi Hospital Blood Centre, Musheerabad: 5 units
        {"unit_id": "PLT-GND-01", "hospital_id": "GANDHI", "abo_type": "O", "hours_to_expiry": 16.0},
        {"unit_id": "PLT-GND-02", "hospital_id": "GANDHI", "abo_type": "A", "hours_to_expiry": 52.0},
        {"unit_id": "PLT-GND-03", "hospital_id": "GANDHI", "abo_type": "B", "hours_to_expiry": 96.0},
        {"unit_id": "PLT-GND-04", "hospital_id": "GANDHI", "abo_type": "O", "hours_to_expiry": 130.0},
        {"unit_id": "PLT-GND-05", "hospital_id": "GANDHI", "abo_type": "AB", "hours_to_expiry": 160.0},
        # CARE Hospitals Blood Centre, Banjara Hills: 2 units
        {"unit_id": "PLT-CARE-01", "hospital_id": "CARE", "abo_type": "O", "hours_to_expiry": 64.0},
        {"unit_id": "PLT-CARE-02", "hospital_id": "CARE", "abo_type": "B", "hours_to_expiry": 144.0},
        # Yashoda Hospitals Blood Centre, Somajiguda: 6 units (strong surplus donor for REROUTE)
        {"unit_id": "PLT-YSH-01", "hospital_id": "YASHODA", "abo_type": "O", "hours_to_expiry": 12.0},
        {"unit_id": "PLT-YSH-02", "hospital_id": "YASHODA", "abo_type": "A", "hours_to_expiry": 48.0},
        {"unit_id": "PLT-YSH-03", "hospital_id": "YASHODA", "abo_type": "O", "hours_to_expiry": 92.0},
        {"unit_id": "PLT-YSH-04", "hospital_id": "YASHODA", "abo_type": "B", "hours_to_expiry": 122.0},
        {"unit_id": "PLT-YSH-05", "hospital_id": "YASHODA", "abo_type": "O", "hours_to_expiry": 146.0},
        {"unit_id": "PLT-YSH-06", "hospital_id": "YASHODA", "abo_type": "AB", "hours_to_expiry": 164.0},
    ]
    return pd.DataFrame(units)


def generate_all(output_dir: Path = DATA_DIR) -> tuple[Path, Path, Path]:
    """Generate and save all three CSV datasets for the 5 real Hyderabad blood centers."""
    output_dir.mkdir(parents=True, exist_ok=True)

    hospitals_path = output_dir / "hospitals.csv"
    demand_path = output_dir / "historical_demand.csv"
    inventory_path = output_dir / "inventory.csv"

    hospitals_df = build_hospitals_df()
    demand_df = build_historical_demand_df(days=180, seed=42)
    inventory_df = build_inventory_df()

    hospitals_df.to_csv(hospitals_path, index=False)
    demand_df.to_csv(demand_path, index=False)
    inventory_df.to_csv(inventory_path, index=False)

    print(f"Generated {hospitals_path} ({len(hospitals_df)} real Hyderabad blood centers)")
    print(f"Generated {demand_path} ({len(demand_df)} 12-hour demand records)")
    print(f"Generated {inventory_path} ({len(inventory_df)} platelet units)")
    print("\nEmpirical mean 12-hour demand per blood center:")
    for hosp_id, mean_val in demand_df.groupby("hospital_id")["demand_units"].mean().items():
        print(f"  {hosp_id}: {mean_val:.3f} units / 12h")

    return hospitals_path, demand_path, inventory_path


if __name__ == "__main__":
    generate_all()
