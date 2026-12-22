"""PlateletFlow ML + Exact Poisson Decision Engine (5 Real Hyderabad Blood Centers).

Combines:
  1. A scikit-learn PoissonRegressor trained on historical_demand.csv to forecast
     each Hyderabad blood center's expected 12-hour platelet demand mean (lambda),
     reporting held-out MAE and RMSE.
  2. Baseline "Expiry-First+" policy (ABO compatibility, transit < shelf life,
     static 2-unit floor, soonest-expiring unit first).
  3. PlateletFlow exact Poisson stockout risk engine via scipy.stats.poisson:
       - KEEP:       origin risk rise > destination risk drop, OR origin exceeds risk_ceiling
       - TRANSFER:   destination risk drop > origin risk rise AND origin stays under risk_ceiling
       - REROUTE:    origin is vetoed (KEEP), and another Hyderabad blood center can safely
                     transfer to destination without breaching its own ceiling
       - PRIORITIZE: destination has a confirmed emergency; dispatch immediately while
                     preserving origin's hard floor
  4. Real OSRM transit time integration into the In-Transit Lockup window and
     expiry-in-transit check (`transit_hours < unit_hours_to_expiry`), plus an
     Origin Fragility Meter, 200-scenario Monte Carlo Kill-Test, and 30-day
     seeded simulation scoreboard.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import poisson
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import PoissonRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

DATA_DIR = Path(__file__).resolve().parent / "data"

ABO_COMPATIBILITY: dict[str, set[str]] = {
    "O": {"O", "A", "B", "AB"},
    "A": {"A", "AB"},
    "B": {"B", "AB"},
    "AB": {"AB"},
}


def parse_blood_group(bg: str | None) -> tuple[str | None, str | None]:
    """Parse blood group strings like 'O-', 'AB+', 'A' into (abo, rh)."""
    if bg is None:
        return None, None
    raw = bg.strip().upper()
    if raw in ("", "ANY", "ALL", "*"):
        return None, None
    rh: str | None = None
    if raw.endswith("+"):
        rh = "+"
        abo = raw[:-1]
    elif raw.endswith("-"):
        rh = "-"
        abo = raw[:-1]
    else:
        abo = raw
    return abo, rh


def normalize_abo(abo: str | None) -> str | None:
    """Normalize ABO blood type strings such as 'O+', 'a-', or 'AB' -> 'O', 'A', 'AB'."""
    parsed_abo, _ = parse_blood_group(abo)
    return parsed_abo


def is_abo_compatible(donor_abo: str | None, recipient_abo: str | None) -> bool:
    """Return True if donor blood group is ABO & Rh compatible with recipient blood group.

    - Supports both bare ABO ('O', 'A', 'B', 'AB') and full 8 groups ('O+', 'O-', ..., 'AB-').
    - Rh rule (when both specify Rh): Rh-negative (-) can donate to both (-) and (+);
      Rh-positive (+) can only donate to (+).
    """
    d_abo, d_rh = parse_blood_group(donor_abo)
    r_abo, r_rh = parse_blood_group(recipient_abo)
    if d_abo not in ABO_COMPATIBILITY:
        return False
    if r_abo is None:
        return True
    if r_abo not in ABO_COMPATIBILITY[d_abo]:
        return False
    if d_rh is not None and r_rh is not None:
        if d_rh == "+" and r_rh == "-":
            return False
    return True


def assess_platelet_compatibility(donor_bg: str | None, recipient_bg: str | None) -> dict[str, Any]:
    """Return platelet-specific clinical ABO/Rh compatibility metadata.

    In transfusion medicine, platelets are suspended in plasma:
      - ABO_IDENTICAL: preferred first-line match.
      - PLASMA_COMPATIBLE: donor plasma lacks anti-A/anti-B against recipient RBCs
        (e.g., AB donor plasma -> any recipient; A -> O/A; B -> O/B).
      - MINOR_INCOMPATIBLE_REVIEW: RBC-compatible (e.g., O donor -> A/B/AB recipient)
        carrying donor anti-A/anti-B isoagglutinins; acceptable per local low-titer/PAS
        protocol with medical officer review.
      - INCOMPATIBLE: fails standard compatibility check.
    """
    d_abo, d_rh = parse_blood_group(donor_bg)
    r_abo, r_rh = parse_blood_group(recipient_bg)
    rh_ok = not (d_rh == "+" and r_rh == "-")
    standard_ok = is_abo_compatible(donor_bg, recipient_bg)

    if d_abo not in ABO_COMPATIBILITY:
        return {
            "tier": "INCOMPATIBLE",
            "note": f"Unrecognized donor blood group ({donor_bg}).",
            "rh_compatible": False,
        }
    if r_abo is None:
        return {
            "tier": "GENERAL_STOCK",
            "note": "No specific recipient blood group requested; general shelf replenishment.",
            "rh_compatible": True,
        }
    if not rh_ok:
        return {
            "tier": "INCOMPATIBLE",
            "note": f"Rh mismatch: Rh+ donor ({donor_bg}) for Rh- recipient ({recipient_bg}) requires RhIG policy.",
            "rh_compatible": False,
        }
    if d_abo == r_abo:
        return {
            "tier": "ABO_IDENTICAL",
            "note": f"Preferred ABO-identical platelet match ({donor_bg} -> {recipient_bg}).",
            "rh_compatible": True,
        }
    # Plasma compatibility for platelets: AB plasma -> all; A -> A/O; B -> B/O
    plasma_compat = (
        d_abo == "AB"
        or (d_abo == "A" and r_abo in ("A", "O"))
        or (d_abo == "B" and r_abo in ("B", "O"))
    )
    if standard_ok and plasma_compat:
        return {
            "tier": "PLASMA_COMPATIBLE",
            "note": f"Plasma-compatible platelet match ({donor_bg} -> {recipient_bg}).",
            "rh_compatible": True,
        }
    if standard_ok:
        return {
            "tier": "MINOR_INCOMPATIBLE_REVIEW",
            "note": (
                f"RBC-compatible ({donor_bg} -> {recipient_bg}); donor plasma may contain isoagglutinins "
                "— confirm low-titer / PAS platelet protocol."
            ),
            "rh_compatible": True,
        }
    return {
        "tier": "INCOMPATIBLE",
        "note": f"Incompatible blood groups ({donor_bg} -> {recipient_bg}).",
        "rh_compatible": rh_ok,
    }


def stockout_risk(units: int, demand_lambda: float) -> float:
    """Compute exact 12-hour Poisson stockout probability via scipy.stats.poisson.

    A hospital holding `units` platelets experiences a stockout (shelf exhaustion
    reaching 0 units) when demand meets or exceeds available stock, i.e.,
    P(Demand > Units - 1) = P(Demand >= Units) = poisson.sf(units - 1, lambda).

    Validates numerical finiteness to prevent NaN/Inf from bypassing risk ceilings.
    """
    if not math.isfinite(demand_lambda):
        raise ValueError(f"demand_lambda must be finite, got {demand_lambda!r}")
    if demand_lambda < 0.0:
        raise ValueError(f"demand_lambda must be non-negative, got {demand_lambda!r}")
    if demand_lambda == 0.0:
        return 0.0
    if units <= 0:
        return 1.0
    return float(poisson.sf(units - 1, demand_lambda))


def lockup_adjusted_dest_risk(
    destination_units: int,
    destination_lambda_12h: float,
    transit_hours: float,
) -> float:
    """Exact two-phase Poisson stockout risk accounting for in-transit inventory lockup.

    During the first `t = min(12, transit_hours)` hours, the unit is locked in transit,
    so destination only has `destination_units` facing D1 ~ Poisson(lam * t/12).
    If D1 < destination_units, the transferred unit arrives and remaining inventory
    (destination_units - D1 + 1) covers D2 ~ Poisson(lam * (1 - t/12)).
    """
    if not math.isfinite(destination_lambda_12h) or destination_lambda_12h < 0.0:
        raise ValueError("destination_lambda_12h must be finite and non-negative.")
    if destination_lambda_12h == 0.0:
        return 0.0
    t_frac = min(1.0, max(0.0, float(transit_hours)) / 12.0)
    if t_frac == 0.0:
        return stockout_risk(destination_units + 1, destination_lambda_12h)
    if t_frac >= 1.0:
        return stockout_risk(destination_units, destination_lambda_12h)

    lam1 = destination_lambda_12h * t_frac
    lam2 = destination_lambda_12h * (1.0 - t_frac)
    if destination_units <= 0:
        # Stocked out if any demand arrives during lockup, else 1 unit covers phase 2
        p_no_d1 = float(poisson.pmf(0, lam1))
        p_survive = p_no_d1 * float(poisson.pmf(0, lam2))
        return max(0.0, min(1.0, 1.0 - p_survive))

    p_survive = 0.0
    for d1 in range(destination_units):
        p_d1 = float(poisson.pmf(d1, lam1))
        rem_after_arrival = (destination_units - d1) + 1
        p_d2_ok = float(poisson.cdf(rem_after_arrival - 1, lam2))
        p_survive += p_d1 * p_d2_ok
    return max(0.0, min(1.0, 1.0 - p_survive))


def compute_fragility_score(
    units: int,
    demand_lambda: float,
    risk_prob: float,
    risk_ceiling: float,
    hard_floor: int,
) -> dict[str, Any]:
    """Compute a 0-100 clinical fragility score for a hospital's platelet shelf."""
    if units <= 0:
        return {"score": 100, "tier": "Critical"}

    ceiling_ratio = min(1.5, risk_prob / max(risk_ceiling, 0.05))
    buffer_pressure = max(0.0, 1.0 - max(0, units - hard_floor) / 3.0)
    demand_pressure = min(1.0, demand_lambda / max(units, 1))

    raw = (0.58 * min(1.0, ceiling_ratio) + 0.22 * buffer_pressure + 0.20 * demand_pressure) * 100.0
    if risk_prob > risk_ceiling:
        raw = max(raw, 78.0 + min(22.0, (risk_prob - risk_ceiling) * 80.0))

    score = int(round(max(0.0, min(100.0, raw))))
    if score >= 80:
        tier = "Critical"
    elif score >= 60:
        tier = "Fragile"
    elif score >= 35:
        tier = "Watch"
    else:
        tier = "Resilient"
    return {"score": score, "tier": tier}


@dataclass
class ModelMetrics:
    mae: float
    rmse: float
    train_rows: int
    test_rows: int


class DemandForecaster:
    """Scikit-learn PoissonRegressor forecaster for 12-hour hospital platelet demand."""

    CATEGORICAL_FEATURES = ["hospital_id", "shift", "day_of_week"]
    NUMERIC_FEATURES = ["is_weekend", "scheduled_surgery_flag", "trauma_spike"]

    def __init__(self) -> None:
        self.pipeline: Pipeline | None = None
        self.metrics: ModelMetrics | None = None
        self.hospital_mean_lambdas: dict[str, float] = {}

    def fit(self, demand_df: pd.DataFrame, test_fraction: float = 0.2, verbose: bool = True) -> ModelMetrics:
        """Train PoissonRegressor using a chronological train/held-out test split."""
        df = demand_df.sort_values(["window_id", "hospital_id"]).reset_index(drop=True)
        unique_windows = df["window_id"].unique()
        split_idx = int(len(unique_windows) * (1.0 - test_fraction))
        cutoff_window = unique_windows[split_idx - 1]

        train_df = df[df["window_id"] <= cutoff_window]
        test_df = df[df["window_id"] > cutoff_window]

        feature_cols = self.CATEGORICAL_FEATURES + self.NUMERIC_FEATURES
        X_train = train_df[feature_cols]
        y_train = train_df["demand_units"].astype(float)
        X_test = test_df[feature_cols]
        y_test = test_df["demand_units"].astype(float)

        preprocessor = ColumnTransformer(
            transformers=[
                (
                    "cat",
                    OneHotEncoder(handle_unknown="ignore"),
                    self.CATEGORICAL_FEATURES,
                ),
                ("num", "passthrough", self.NUMERIC_FEATURES),
            ]
        )

        self.pipeline = Pipeline(
            steps=[
                ("preprocessor", preprocessor),
                ("regressor", PoissonRegressor(alpha=1e-4, max_iter=1000)),
            ]
        )
        self.pipeline.fit(X_train, y_train)

        y_pred = self.pipeline.predict(X_test)
        mae = float(mean_absolute_error(y_test, y_pred))
        rmse = float(root_mean_squared_error(y_test, y_pred))
        self.metrics = ModelMetrics(
            mae=round(mae, 4),
            rmse=round(rmse, 4),
            train_rows=len(train_df),
            test_rows=len(test_df),
        )

        all_preds = self.pipeline.predict(df[feature_cols])
        df_with_preds = df[["hospital_id"]].copy()
        df_with_preds["pred_lambda"] = all_preds
        self.hospital_mean_lambdas = {
            hosp_id: round(float(val), 4)
            for hosp_id, val in df_with_preds.groupby("hospital_id")["pred_lambda"].mean().items()
        }

        if verbose:
            print(
                f"[PoissonRegressor] Held-out MAE: {self.metrics.mae:.4f} | "
                f"RMSE: {self.metrics.rmse:.4f} "
                f"(train={self.metrics.train_rows}, test={self.metrics.test_rows})"
            )

        return self.metrics

    def predict_lambda(
        self,
        hospital_id: str,
        shift: str = "day",
        day_of_week: int = 2,
        is_weekend: int = 0,
        scheduled_surgery_flag: int = 0,
        trauma_spike: int = 0,
    ) -> float:
        """Predict expected 12-hour demand mean (lambda) for a hospital and shift context."""
        if self.pipeline is None:
            raise RuntimeError("DemandForecaster must be fitted before calling predict_lambda().")

        row = pd.DataFrame(
            [
                {
                    "hospital_id": hospital_id,
                    "shift": shift,
                    "day_of_week": day_of_week,
                    "is_weekend": is_weekend,
                    "scheduled_surgery_flag": scheduled_surgery_flag,
                    "trauma_spike": trauma_spike,
                }
            ]
        )
        return float(self.pipeline.predict(row)[0])

    def get_hospital_lambda(self, hospital_id: str) -> float:
        """Return the ML-forecasted average 12-hour demand mean (lambda) for a hospital."""
        if hospital_id not in self.hospital_mean_lambdas:
            raise KeyError(f"Unknown hospital_id: {hospital_id}")
        return float(self.hospital_mean_lambdas[hospital_id])


def evaluate_baseline_expiry_first(
    origin_units: int,
    unit_hours_to_expiry: float,
    transit_hours: float,
    unit_abo: str,
    dest_abo: str | None = None,
    hard_floor: int = 2,
) -> tuple[str, str]:
    """Baseline 'Expiry-First+' rule:
      1. ABO compatibility check
      2. transit_hours < unit_hours_to_expiry
      3. Static hard_floor check (origin_units - 1 >= hard_floor)
      4. Soonest-expiring eligible unit first -> TRANSFER
    """
    if not is_abo_compatible(unit_abo, dest_abo):
        return "KEEP", f"ABO mismatch: donor {unit_abo} is incompatible with destination {dest_abo}."
    if transit_hours >= unit_hours_to_expiry:
        return (
            "KEEP",
            f"Shelf-life constraint failed: road transit ({transit_hours:.2f}h) >= expiry ({unit_hours_to_expiry:.1f}h).",
        )
    if origin_units - 1 < hard_floor:
        return (
            "KEEP",
            f"Static floor breached: remaining units ({origin_units - 1}) < hard floor ({hard_floor}).",
        )
    return (
        "TRANSFER",
        (
            f"Expiry-First+ approves transfer: soonest-expiring unit ({unit_hours_to_expiry:.1f}h) "
            f"survives {transit_hours * 60:.0f} min ({transit_hours:.2f}h) road transit, ABO compatible, "
            f"and origin retains {origin_units - 1} >= {hard_floor} floor."
        ),
    )


def evaluate_scenario(
    *,
    origin_id: str,
    origin_name: str,
    destination_id: str,
    destination_name: str,
    origin_units: int,
    destination_units: int,
    origin_lambda_12h: float,
    destination_lambda_12h: float,
    unit_hours_to_expiry: float,
    transit_hours: float,
    unit_id: str = "PLT-CANDIDATE",
    unit_abo: str = "O",
    dest_abo: str | None = None,
    hard_floor: int = 2,
    risk_ceiling: float = 0.35,
    rate_multiplier: float = 1.0,
    confirmed_emergency: bool = False,
    model_metrics: ModelMetrics | None = None,
) -> dict[str, Any]:
    """Evaluate a single candidate platelet transfer with both Baseline and PlateletFlow.

    Returns a complete JSON-serializable reasoning trace including In-Transit Lockup
    telemetry and Origin Fragility Meter scores.
    """
    if not math.isfinite(rate_multiplier) or rate_multiplier <= 0:
        raise ValueError("rate_multiplier must be finite and positive.")
    if not math.isfinite(risk_ceiling) or not (0.0 < risk_ceiling <= 1.0):
        raise ValueError("risk_ceiling must be finite and in (0, 1].")
    if not math.isfinite(origin_lambda_12h) or origin_lambda_12h < 0:
        raise ValueError("origin_lambda_12h must be finite and non-negative.")
    if not math.isfinite(destination_lambda_12h) or destination_lambda_12h < 0:
        raise ValueError("destination_lambda_12h must be finite and non-negative.")
    if not math.isfinite(transit_hours) or transit_hours < 0:
        raise ValueError("transit_hours must be finite and non-negative.")

    eff_origin_lam = origin_lambda_12h * rate_multiplier
    eff_dest_lam = destination_lambda_12h * rate_multiplier

    abo_ok = is_abo_compatible(unit_abo, dest_abo)
    compat_assessment = assess_platelet_compatibility(unit_abo, dest_abo)
    shelf_ok = transit_hours < unit_hours_to_expiry
    floor_ok = (origin_units - 1) >= hard_floor
    origin_units_after = max(0, origin_units - 1)

    # Exact Poisson stockout risks before and after moving 1 unit from origin -> destination
    origin_before = stockout_risk(origin_units, eff_origin_lam)
    origin_after = stockout_risk(origin_units_after, eff_origin_lam)
    dest_before = stockout_risk(destination_units, eff_dest_lam)
    dest_after = stockout_risk(destination_units + 1, eff_dest_lam)

    origin_rise = origin_after - origin_before
    dest_drop = dest_before - dest_after
    net_delta = origin_rise - dest_drop  # < 0 means net system risk reduction

    origin_exceeds_ceiling = origin_after > risk_ceiling

    # In-Transit Lockup Window metrics fed directly by real OSRM driving duration
    lockup_fraction = min(1.0, max(0.0, transit_hours) / 12.0)
    dest_lockup_exposure = stockout_risk(destination_units, eff_dest_lam * lockup_fraction)
    dest_lockup_adj_after = lockup_adjusted_dest_risk(destination_units, eff_dest_lam, transit_hours)
    dest_lockup_adj_drop = max(0.0, dest_before - dest_lockup_adj_after)
    arrival_shelf_hours = max(0.0, unit_hours_to_expiry - transit_hours)

    # Origin Fragility Meter (before vs after transfer)
    frag_before = compute_fragility_score(
        origin_units, eff_origin_lam, origin_before, risk_ceiling, hard_floor
    )
    frag_after = compute_fragility_score(
        origin_units_after, eff_origin_lam, origin_after, risk_ceiling, hard_floor
    )

    # Baseline Expiry-First+ verdict
    baseline_verdict, baseline_reason = evaluate_baseline_expiry_first(
        origin_units=origin_units,
        unit_hours_to_expiry=unit_hours_to_expiry,
        transit_hours=transit_hours,
        unit_abo=unit_abo,
        dest_abo=dest_abo,
        hard_floor=hard_floor,
    )

    # PlateletFlow verdict
    if not abo_ok:
        pf_verdict = "KEEP"
        pf_reason = f"Infeasible transfer: donor ABO ({unit_abo}) incompatible with destination ({dest_abo})."
    elif not shelf_ok:
        pf_verdict = "KEEP"
        pf_reason = (
            f"Expiry-in-transit violation: OSRM road lockup ({transit_hours * 60:.0f} min / {transit_hours:.2f}h) "
            f"meets or exceeds remaining shelf life ({unit_hours_to_expiry:.1f}h)."
        )
    elif not floor_ok:
        pf_verdict = "KEEP"
        pf_reason = (
            f"Hard floor enforced: transferring drops {origin_name} to {origin_units - 1} units "
            f"(below hard_floor={hard_floor})."
        )
    elif confirmed_emergency:
        pf_verdict = "PRIORITIZE"
        pf_reason = (
            f"Confirmed emergency at {destination_name}: dispatch unit {unit_id} immediately "
            f"({transit_hours * 60:.0f} min road ETA) while preserving {origin_name}'s hard floor "
            f"({origin_units - 1} >= {hard_floor})."
        )
    elif origin_exceeds_ceiling or origin_rise > dest_drop:
        pf_verdict = "KEEP"
        triggers: list[str] = []
        if origin_rise > dest_drop:
            triggers.append(
                f"origin risk rise (+{origin_rise * 100:.1f} pts) > "
                f"destination risk drop (-{dest_drop * 100:.1f} pts)"
            )
        if origin_exceeds_ceiling:
            triggers.append(
                f"origin post-transfer risk ({origin_after * 100:.1f}%) exceeds "
                f"risk_ceiling ({risk_ceiling * 100:.1f}%)"
            )
        pf_reason = "PlateletFlow vetoes transfer (" + "; and ".join(triggers) + ")."
    elif dest_drop > origin_rise and not origin_exceeds_ceiling:
        pf_verdict = "TRANSFER"
        pf_reason = (
            f"Net risk improves: destination risk drops -{dest_drop * 100:.1f} pts vs "
            f"origin rise +{origin_rise * 100:.1f} pts, origin stays under "
            f"risk_ceiling ({origin_after * 100:.1f}% <= {risk_ceiling * 100:.1f}%), and "
            f"unit arrives with {arrival_shelf_hours:.1f}h shelf life remaining."
        )
    else:
        pf_verdict = "KEEP"
        pf_reason = "No net stockout risk improvement; retain unit at origin to avoid in-transit lockup."

    reasoning_trace = [
        (
            f"Candidate unit {unit_id} (ABO {unit_abo}, {unit_hours_to_expiry:.1f}h to expiry) "
            f"from {origin_name} ({origin_units} units) -> {destination_name} ({destination_units} units), "
            f"road transit {transit_hours * 60:.0f} min ({transit_hours:.2f}h)."
        ),
        (
            f"Hard checks & In-Transit Lockup: ABO compatible={abo_ok}, transit < shelf_life={shelf_ok} "
            f"({arrival_shelf_hours:.1f}h usable on arrival, {lockup_fraction * 100:.1f}% of 12h shift in transit), "
            f"origin_after ({origin_units - 1}) >= hard_floor ({hard_floor})={floor_ok}."
        ),
        (
            f"Demand forecast (12h): {origin_name} lambda={eff_origin_lam:.3f} "
            f"(base {origin_lambda_12h:.3f} x {rate_multiplier:.2f}), "
            f"{destination_name} lambda={eff_dest_lam:.3f} "
            f"(base {destination_lambda_12h:.3f} x {rate_multiplier:.2f})."
        ),
        (
            f"Origin stockout risk: {origin_before * 100:.1f}% -> {origin_after * 100:.1f}% "
            f"(+{origin_rise * 100:.1f} pts; ceiling {risk_ceiling * 100:.1f}%; fragility {frag_before['score']} -> {frag_after['score']}/100 {frag_after['tier']})."
        ),
        (
            f"Destination stockout risk: {dest_before * 100:.1f}% -> {dest_after * 100:.1f}% "
            f"(-{dest_drop * 100:.1f} pts; lockup window exposure {dest_lockup_exposure * 100:.2f}%)."
        ),
        f"Baseline Expiry-First+ verdict: {baseline_verdict} — {baseline_reason}",
        f"PlateletFlow verdict: {pf_verdict} — {pf_reason}",
    ]

    return {
        "origin_id": origin_id,
        "origin_name": origin_name,
        "destination_id": destination_id,
        "destination_name": destination_name,
        "selected_unit": {
            "unit_id": unit_id,
            "abo_type": unit_abo,
            "hours_to_expiry": round(float(unit_hours_to_expiry), 2),
        },
        "constraints": {
            "abo_compatible": abo_ok,
            "platelet_compatibility_tier": compat_assessment["tier"],
            "platelet_compatibility_note": compat_assessment["note"],
            "dest_abo": dest_abo,
            "transit_hours": round(float(transit_hours), 4),
            "transit_minutes": round(float(transit_hours) * 60.0, 1),
            "shelf_life_sufficient": shelf_ok,
            "hard_floor": hard_floor,
            "origin_stays_above_hard_floor": floor_ok,
            "risk_ceiling": round(float(risk_ceiling), 4),
            "risk_ceiling_pct": round(float(risk_ceiling) * 100.0, 2),
            "rate_multiplier": round(float(rate_multiplier), 4),
            "confirmed_emergency": bool(confirmed_emergency),
        },
        "in_transit_lockup": {
            "transit_hours": round(float(transit_hours), 4),
            "transit_minutes": round(float(transit_hours) * 60.0, 1),
            "expiry_in_transit_ok": shelf_ok,
            "arrival_remaining_shelf_hours": round(arrival_shelf_hours, 2),
            "lockup_window_fraction_pct": round(lockup_fraction * 100.0, 2),
            "dest_lockup_exposure_pct": round(dest_lockup_exposure * 100.0, 2),
            "dest_lockup_adjusted_risk_after_pct": round(dest_lockup_adj_after * 100.0, 2),
            "dest_lockup_adjusted_drop_points": round(dest_lockup_adj_drop * 100.0, 2),
        },
        "fragility": {
            "before_score": frag_before["score"],
            "before_tier": frag_before["tier"],
            "after_score": frag_after["score"],
            "after_tier": frag_after["tier"],
            "delta": frag_after["score"] - frag_before["score"],
        },
        "origin": {
            "units_before": origin_units,
            "units_after": origin_units_after,
            "ml_predicted_lambda_12h": round(float(origin_lambda_12h), 4),
            "effective_lambda_12h": round(float(eff_origin_lam), 4),
            "stockout_risk_before": round(origin_before, 6),
            "stockout_risk_after": round(origin_after, 6),
            "stockout_risk_before_pct": round(origin_before * 100.0, 2),
            "stockout_risk_after_pct": round(origin_after * 100.0, 2),
            "risk_delta_points": round(origin_rise * 100.0, 2),
            "exceeds_risk_ceiling": origin_exceeds_ceiling,
        },
        "destination": {
            "units_before": destination_units,
            "units_after": destination_units + 1,
            "ml_predicted_lambda_12h": round(float(destination_lambda_12h), 4),
            "effective_lambda_12h": round(float(eff_dest_lam), 4),
            "stockout_risk_before": round(dest_before, 6),
            "stockout_risk_after": round(dest_after, 6),
            "stockout_risk_before_pct": round(dest_before * 100.0, 2),
            "stockout_risk_after_pct": round(dest_after * 100.0, 2),
            "risk_delta_points": round(-dest_drop * 100.0, 2),
        },
        "comparison": {
            "origin_risk_rise_points": round(origin_rise * 100.0, 2),
            "destination_risk_drop_points": round(dest_drop * 100.0, 2),
            "net_system_risk_delta_points": round(net_delta * 100.0, 2),
        },
        "baseline_verdict": baseline_verdict,
        "baseline_reason": baseline_reason,
        "plateletflow_verdict": pf_verdict,
        "plateletflow_reason": pf_reason,
        "network_verdict": pf_verdict,
        "reroute_alternative": None,
        "diverged": baseline_verdict != pf_verdict,
        "reasoning_trace": reasoning_trace,
        "model_metrics": (
            {
                "mae": model_metrics.mae,
                "rmse": model_metrics.rmse,
                "train_rows": model_metrics.train_rows,
                "test_rows": model_metrics.test_rows,
            }
            if model_metrics is not None
            else None
        ),
    }


class PlateletFlowEngine:
    """Stateful engine wrapping the 5 real Hyderabad blood centers, PoissonRegressor, and evaluators."""

    def __init__(self, data_dir: Path = DATA_DIR, verbose: bool = True) -> None:
        self.data_dir = Path(data_dir)
        self.hospitals_df = pd.read_csv(self.data_dir / "hospitals.csv")
        self.demand_df = pd.read_csv(self.data_dir / "historical_demand.csv")
        self.inventory_df = pd.read_csv(self.data_dir / "inventory.csv")

        self.hospitals_by_id: dict[str, dict[str, Any]] = {
            row["hospital_id"]: row.to_dict() for _, row in self.hospitals_df.iterrows()
        }

        self.forecaster = DemandForecaster()
        self.metrics = self.forecaster.fit(self.demand_df, verbose=verbose)

    def get_transit_hours(self, origin_id: str, destination_id: str) -> float:
        if origin_id not in self.hospitals_by_id:
            raise KeyError(f"Unknown origin hospital_id: {origin_id}")
        if destination_id not in self.hospitals_by_id:
            raise KeyError(f"Unknown destination hospital_id: {destination_id}")
        col = f"transit_to_{destination_id}"
        return float(self.hospitals_by_id[origin_id][col])

    def get_hospital_inventory(self, hospital_id: str) -> list[dict[str, Any]]:
        sub = self.inventory_df[self.inventory_df["hospital_id"] == hospital_id].sort_values(
            "hours_to_expiry", ascending=True
        )
        return sub.to_dict(orient="records")

    def select_candidate_unit(
        self,
        origin_id: str,
        transit_hours: float,
        dest_abo: str | None = None,
    ) -> dict[str, Any]:
        """Select soonest-expiring ABO-compatible unit that survives transit, or soonest overall."""
        units = self.get_hospital_inventory(origin_id)
        if not units:
            return {"unit_id": "NONE", "abo_type": "O", "hours_to_expiry": 0.0}

        eligible = [
            u
            for u in units
            if is_abo_compatible(u["abo_type"], dest_abo) and float(u["hours_to_expiry"]) > transit_hours
        ]
        if eligible:
            return eligible[0]
        return units[0]

    def _find_safe_reroute(
        self,
        *,
        origin_id: str,
        destination_id: str,
        destination_units: int,
        destination_lambda_12h: float,
        dest_abo: str | None,
        risk_ceiling: float,
        rate_multiplier: float,
        alt_transit_hours_map: dict[str, float] | None = None,
        alt_donors_snapshot: dict[str, dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        """Scan other Hyderabad blood centers for a safe REROUTE alternative donor."""
        best_candidate: dict[str, Any] | None = None
        best_net_delta = 0.0

        dest_row = self.hospitals_by_id[destination_id]
        for alt_id, alt_row in self.hospitals_by_id.items():
            if alt_id in (origin_id, destination_id):
                continue

            alt_transit = (
                float(alt_transit_hours_map[alt_id])
                if alt_transit_hours_map and alt_id in alt_transit_hours_map
                else self.get_transit_hours(alt_id, destination_id)
            )
            if alt_donors_snapshot and alt_id in alt_donors_snapshot:
                snap = alt_donors_snapshot[alt_id]
                alt_units_count = int(snap.get("units", 0))
                if alt_units_count <= 0:
                    continue
                alt_unit = {
                    "unit_id": str(snap.get("unit_id", f"PLT-{alt_id}")),
                    "abo_type": str(snap.get("abo_type", "O-")),
                    "hours_to_expiry": float(snap.get("hours_to_expiry", 0.0)),
                }
            else:
                alt_inv = self.get_hospital_inventory(alt_id)
                alt_units_count = len(alt_inv)
                alt_unit = self.select_candidate_unit(alt_id, alt_transit, dest_abo=dest_abo)

            alt_eval = evaluate_scenario(
                origin_id=alt_id,
                origin_name=str(alt_row["name"]),
                destination_id=destination_id,
                destination_name=str(dest_row["name"]),
                origin_units=alt_units_count,
                destination_units=destination_units,
                origin_lambda_12h=self.forecaster.get_hospital_lambda(alt_id),
                destination_lambda_12h=destination_lambda_12h,
                unit_hours_to_expiry=float(alt_unit["hours_to_expiry"]),
                transit_hours=alt_transit,
                unit_id=str(alt_unit["unit_id"]),
                unit_abo=str(alt_unit["abo_type"]),
                dest_abo=dest_abo,
                hard_floor=int(alt_row["hard_floor"]),
                risk_ceiling=risk_ceiling,
                rate_multiplier=rate_multiplier,
                confirmed_emergency=False,
                model_metrics=self.metrics,
            )

            if alt_eval["plateletflow_verdict"] == "TRANSFER":
                net_d = alt_eval["comparison"]["net_system_risk_delta_points"]
                if best_candidate is None or net_d < best_net_delta:
                    best_net_delta = net_d
                    best_candidate = {
                        "donor_id": alt_id,
                        "donor_name": str(alt_row["name"]),
                        "donor_short_name": str(alt_row.get("short_name", alt_row["name"])),
                        "lat": float(alt_row["lat"]),
                        "lng": float(alt_row["lng"]),
                        "selected_unit": alt_eval["selected_unit"],
                        "transit_hours": alt_eval["constraints"]["transit_hours"],
                        "transit_minutes": alt_eval["constraints"]["transit_minutes"],
                        "donor_units_before": alt_eval["origin"]["units_before"],
                        "donor_units_after": alt_eval["origin"]["units_after"],
                        "donor_risk_before_pct": alt_eval["origin"]["stockout_risk_before_pct"],
                        "donor_risk_after_pct": alt_eval["origin"]["stockout_risk_after_pct"],
                        "donor_risk_rise_points": alt_eval["comparison"]["origin_risk_rise_points"],
                        "dest_risk_before_pct": alt_eval["destination"]["stockout_risk_before_pct"],
                        "dest_risk_after_pct": alt_eval["destination"]["stockout_risk_after_pct"],
                        "dest_risk_drop_points": alt_eval["comparison"]["destination_risk_drop_points"],
                        "net_system_risk_delta_points": net_d,
                        "reason": (
                            f"Safe REROUTE via {alt_row['name']}: donor risk rises only "
                            f"+{alt_eval['comparison']['origin_risk_rise_points']:.1f} pts "
                            f"({alt_eval['origin']['stockout_risk_before_pct']:.1f}% -> "
                            f"{alt_eval['origin']['stockout_risk_after_pct']:.1f}%) while reducing "
                            f"{dest_row['name']} risk by -{alt_eval['comparison']['destination_risk_drop_points']:.1f} pts "
                            f"({alt_eval['constraints']['transit_minutes']:.0f} min road ETA)."
                        ),
                    }

        return best_candidate

    def evaluate(
        self,
        origin_id: str,
        destination_id: str,
        *,
        risk_ceiling: float | None = None,
        rate_multiplier: float = 1.0,
        confirmed_emergency: bool = False,
        origin_units: int | None = None,
        destination_units: int | None = None,
        origin_lambda_12h: float | None = None,
        destination_lambda_12h: float | None = None,
        unit_hours_to_expiry: float | None = None,
        transit_hours: float | None = None,
        unit_id: str | None = None,
        unit_abo: str | None = None,
        dest_abo: str | None = None,
        hard_floor: int | None = None,
        include_reroute: bool = True,
        alt_transit_hours_map: dict[str, float] | None = None,
        alt_donors_snapshot: dict[str, dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Evaluate a transfer between two Hyderabad blood centers, with safe REROUTE lookup."""
        if origin_id == destination_id:
            raise ValueError("origin_id and destination_id must be different hospitals.")

        origin_row = self.hospitals_by_id[origin_id]
        dest_row = self.hospitals_by_id[destination_id]

        resolved_transit = (
            float(transit_hours)
            if transit_hours is not None
            else self.get_transit_hours(origin_id, destination_id)
        )
        origin_inv = self.get_hospital_inventory(origin_id)
        dest_inv = self.get_hospital_inventory(destination_id)
        candidate = self.select_candidate_unit(origin_id, resolved_transit, dest_abo=dest_abo)

        resolved_origin_units = int(origin_units) if origin_units is not None else len(origin_inv)
        resolved_dest_units = int(destination_units) if destination_units is not None else len(dest_inv)
        resolved_origin_lam = (
            float(origin_lambda_12h)
            if origin_lambda_12h is not None
            else self.forecaster.get_hospital_lambda(origin_id)
        )
        resolved_dest_lam = (
            float(destination_lambda_12h)
            if destination_lambda_12h is not None
            else self.forecaster.get_hospital_lambda(destination_id)
        )
        resolved_expiry = (
            float(unit_hours_to_expiry)
            if unit_hours_to_expiry is not None
            else float(candidate["hours_to_expiry"])
        )
        resolved_unit_id = unit_id if unit_id is not None else str(candidate["unit_id"])
        resolved_abo = unit_abo if unit_abo is not None else str(candidate["abo_type"])
        resolved_hard_floor = int(hard_floor) if hard_floor is not None else int(origin_row["hard_floor"])
        resolved_risk_ceiling = (
            float(risk_ceiling) if risk_ceiling is not None else float(origin_row["risk_ceiling"])
        )

        result = evaluate_scenario(
            origin_id=origin_id,
            origin_name=str(origin_row["name"]),
            destination_id=destination_id,
            destination_name=str(dest_row["name"]),
            origin_units=resolved_origin_units,
            destination_units=resolved_dest_units,
            origin_lambda_12h=resolved_origin_lam,
            destination_lambda_12h=resolved_dest_lam,
            unit_hours_to_expiry=resolved_expiry,
            transit_hours=resolved_transit,
            unit_id=resolved_unit_id,
            unit_abo=resolved_abo,
            dest_abo=dest_abo,
            hard_floor=resolved_hard_floor,
            risk_ceiling=resolved_risk_ceiling,
            rate_multiplier=rate_multiplier,
            confirmed_emergency=confirmed_emergency,
            model_metrics=self.metrics,
        )

        # If Origin is vetoed (KEEP) — including emergency blocked by origin hard floor — scan for a safe REROUTE donor
        if include_reroute and result["plateletflow_verdict"] == "KEEP":
            reroute = self._find_safe_reroute(
                origin_id=origin_id,
                destination_id=destination_id,
                destination_units=resolved_dest_units,
                destination_lambda_12h=resolved_dest_lam,
                dest_abo=dest_abo,
                risk_ceiling=resolved_risk_ceiling,
                rate_multiplier=rate_multiplier,
                alt_transit_hours_map=alt_transit_hours_map,
                alt_donors_snapshot=alt_donors_snapshot,
            )
            if reroute is not None:
                result["reroute_alternative"] = reroute
                result["network_verdict"] = "REROUTE"
                result["reasoning_trace"].append(f"Network REROUTE available: {reroute['reason']}")

        return result

    def get_presets(self) -> dict[str, Any]:
        """Return all 5 real Hyderabad blood centers (with lat/lng) and curated presets."""
        hospitals_payload: list[dict[str, Any]] = []
        hosp_ids = list(self.hospitals_by_id.keys())

        for hosp_id in hosp_ids:
            row = self.hospitals_by_id[hosp_id]
            inv = self.get_hospital_inventory(hosp_id)
            transit_map = {
                target_id: float(row[f"transit_to_{target_id}"])
                for target_id in hosp_ids
            }
            hospitals_payload.append(
                {
                    "hospital_id": hosp_id,
                    "name": str(row["name"]),
                    "short_name": str(row.get("short_name", row["name"])),
                    "tier": str(row["tier"]),
                    "area": str(row["area"]),
                    "lat": float(row["lat"]),
                    "lng": float(row["lng"]),
                    "hard_floor": int(row["hard_floor"]),
                    "risk_ceiling": float(row["risk_ceiling"]),
                    "ml_predicted_lambda_12h": self.forecaster.get_hospital_lambda(hosp_id),
                    "current_units": len(inv),
                    "soonest_expiry_hours": float(inv[0]["hours_to_expiry"]) if inv else None,
                    "transit_hours": transit_map,
                    "inventory": inv,
                }
            )

        presets = [
            {
                "id": "proof_trauma_keep",
                "label": "Proof Case: NIMS Punjagutta → CARE Banjara Hills (Origin Veto + REROUTE)",
                "description": (
                    "NIMS Blood Bank (Level 1 Trauma, 3 units, 1 expiring in 10h, λ=1.5) vs "
                    "CARE Banjara Hills (2 units, λ=0.35). Baseline transfers; PlateletFlow vetoes "
                    "NIMS (19.1% → 44.2%) and suggests Yashoda Somajiguda as a safe REROUTE."
                ),
                "payload": {
                    "origin_id": "NIMS",
                    "destination_id": "CARE",
                    "origin_units": 3,
                    "destination_units": 2,
                    "origin_lambda_12h": 1.5,
                    "destination_lambda_12h": 0.35,
                    "unit_hours_to_expiry": 10.0,
                    "risk_ceiling": 0.35,
                    "rate_multiplier": 1.0,
                    "confirmed_emergency": False,
                },
            },
            {
                "id": "emergency_override",
                "label": "Emergency Override: CARE Banjara Hills Confirmed Emergency (PRIORITIZE)",
                "description": (
                    "Same NIMS → CARE corridor with confirmed_emergency=True at CARE Banjara Hills. "
                    "PlateletFlow dispatches immediately while preserving NIMS's 2-unit hard floor."
                ),
                "payload": {
                    "origin_id": "NIMS",
                    "destination_id": "CARE",
                    "origin_units": 3,
                    "destination_units": 2,
                    "origin_lambda_12h": 1.5,
                    "destination_lambda_12h": 0.35,
                    "unit_hours_to_expiry": 10.0,
                    "risk_ceiling": 0.35,
                    "rate_multiplier": 1.0,
                    "confirmed_emergency": True,
                },
            },
            {
                "id": "surplus_safe_transfer",
                "label": "Safe Surplus Transfer: Yashoda Somajiguda → NIMS Punjagutta (TRANSFER)",
                "description": (
                    "High-stock Yashoda Somajiguda (6 units, 1 expiring in 12h) transfers safely "
                    "to high-demand NIMS Trauma (3 units) over a short Somajiguda–Punjagutta corridor."
                ),
                "payload": {
                    "origin_id": "YASHODA",
                    "destination_id": "NIMS",
                    "risk_ceiling": 0.35,
                    "rate_multiplier": 1.0,
                    "confirmed_emergency": False,
                },
            },
        ]

        return {
            "hospitals": hospitals_payload,
            "presets": presets,
            "model_metrics": {
                "mae": self.metrics.mae,
                "rmse": self.metrics.rmse,
                "train_rows": self.metrics.train_rows,
                "test_rows": self.metrics.test_rows,
            },
        }

    def scan_network(
        self,
        *,
        risk_ceiling: float = 0.35,
        rate_multiplier: float = 1.0,
    ) -> dict[str, Any]:
        """Evaluate all valid directed pairs across the 5 real Hyderabad blood centers."""
        if rate_multiplier <= 0:
            raise ValueError("rate_multiplier must be positive.")
        if not (0.0 < risk_ceiling <= 1.0):
            raise ValueError("risk_ceiling must be in (0, 1].")

        hosp_ids = list(self.hospitals_by_id.keys())
        hospitals_status: list[dict[str, Any]] = []

        for hid in hosp_ids:
            row = self.hospitals_by_id[hid]
            inv = self.get_hospital_inventory(hid)
            base_lam = self.forecaster.get_hospital_lambda(hid)
            eff_lam = base_lam * rate_multiplier
            current_risk = stockout_risk(len(inv), eff_lam)
            frag = compute_fragility_score(
                len(inv), eff_lam, current_risk, risk_ceiling, int(row["hard_floor"])
            )
            hospitals_status.append(
                {
                    "hospital_id": hid,
                    "name": str(row["name"]),
                    "short_name": str(row.get("short_name", row["name"])),
                    "tier": str(row["tier"]),
                    "area": str(row["area"]),
                    "lat": float(row["lat"]),
                    "lng": float(row["lng"]),
                    "hard_floor": int(row["hard_floor"]),
                    "risk_ceiling": round(float(risk_ceiling), 4),
                    "current_units": len(inv),
                    "soonest_expiry_hours": float(inv[0]["hours_to_expiry"]) if inv else None,
                    "ml_predicted_lambda_12h": round(base_lam, 4),
                    "effective_lambda_12h": round(eff_lam, 4),
                    "current_stockout_risk_pct": round(current_risk * 100.0, 2),
                    "exceeds_risk_ceiling": current_risk > risk_ceiling,
                    "fragility_score": frag["score"],
                    "fragility_tier": frag["tier"],
                }
            )

        pairs: list[dict[str, Any]] = []
        for origin_id in hosp_ids:
            for dest_id in hosp_ids:
                if origin_id == dest_id:
                    continue
                res = self.evaluate(
                    origin_id=origin_id,
                    destination_id=dest_id,
                    risk_ceiling=risk_ceiling,
                    rate_multiplier=rate_multiplier,
                    confirmed_emergency=False,
                    include_reroute=True,
                )
                pairs.append(
                    {
                        "pair_id": f"{origin_id}->{dest_id}",
                        "origin_id": res["origin_id"],
                        "origin_name": res["origin_name"],
                        "destination_id": res["destination_id"],
                        "destination_name": res["destination_name"],
                        "selected_unit": res["selected_unit"],
                        "transit_hours": res["constraints"]["transit_hours"],
                        "transit_minutes": res["constraints"]["transit_minutes"],
                        "origin_units": res["origin"]["units_before"],
                        "destination_units": res["destination"]["units_before"],
                        "origin_lambda_12h": res["origin"]["effective_lambda_12h"],
                        "destination_lambda_12h": res["destination"]["effective_lambda_12h"],
                        "origin_risk_before_pct": res["origin"]["stockout_risk_before_pct"],
                        "origin_risk_after_pct": res["origin"]["stockout_risk_after_pct"],
                        "origin_risk_rise_points": res["comparison"]["origin_risk_rise_points"],
                        "dest_risk_before_pct": res["destination"]["stockout_risk_before_pct"],
                        "dest_risk_after_pct": res["destination"]["stockout_risk_after_pct"],
                        "dest_risk_drop_points": res["comparison"]["destination_risk_drop_points"],
                        "net_system_risk_delta_points": res["comparison"]["net_system_risk_delta_points"],
                        "baseline_verdict": res["baseline_verdict"],
                        "plateletflow_verdict": res["plateletflow_verdict"],
                        "network_verdict": res["network_verdict"],
                        "reroute_alternative": res["reroute_alternative"],
                        "plateletflow_reason": res["plateletflow_reason"],
                        "diverged": res["diverged"],
                        "evaluation": res,
                    }
                )

        verdict_rank = {"TRANSFER": 0, "PRIORITIZE": 0, "KEEP": 1}
        pairs.sort(
            key=lambda item: (
                verdict_rank.get(item["plateletflow_verdict"], 2),
                item["net_system_risk_delta_points"],
            )
        )

        transfer_count = sum(1 for p in pairs if p["plateletflow_verdict"] == "TRANSFER")
        keep_count = sum(1 for p in pairs if p["plateletflow_verdict"] == "KEEP")
        reroute_count = sum(1 for p in pairs if p["network_verdict"] == "REROUTE")
        divergent_count = sum(1 for p in pairs if p["diverged"])

        return {
            "risk_ceiling": round(float(risk_ceiling), 4),
            "risk_ceiling_pct": round(float(risk_ceiling) * 100.0, 2),
            "rate_multiplier": round(float(rate_multiplier), 4),
            "summary": {
                "total_pairs": len(pairs),
                "transfer_count": transfer_count,
                "keep_count": keep_count,
                "reroute_count": reroute_count,
                "divergent_count": divergent_count,
            },
            "hospitals": hospitals_status,
            "pairs": pairs,
        }

    def run_kill_test(self, n_scenarios: int = 200, seed: int = 42) -> dict[str, Any]:
        """Run a Monte Carlo kill-test of randomized scenarios comparing Baseline vs PlateletFlow."""
        rng = np.random.default_rng(seed)
        hosp_ids = list(self.hospitals_by_id.keys())
        abo_pool = ["O", "A", "B", "AB"]
        abo_weights = [0.40, 0.25, 0.27, 0.08]

        divergent = 0
        harmful_transfers_blocked = 0
        emergency_prioritizations = 0
        risk_rise_avoided: list[float] = []
        verdict_matrix: dict[str, int] = {}
        sample_divergences: list[dict[str, Any]] = []

        for idx in range(n_scenarios):
            origin_id, dest_id = rng.choice(hosp_ids, size=2, replace=False)
            origin_units = int(rng.integers(2, 7))
            dest_units = int(rng.integers(1, 6))
            expiry_hours = float(np.round(rng.uniform(4.0, 36.0), 1))
            rate_multiplier = float(np.round(rng.uniform(0.7, 1.6), 2))
            unit_abo = str(rng.choice(abo_pool, p=abo_weights))
            dest_abo = None if rng.random() < 0.75 else str(rng.choice(abo_pool, p=abo_weights))
            confirmed_emergency = bool(rng.random() < 0.08)

            res = self.evaluate(
                origin_id=str(origin_id),
                destination_id=str(dest_id),
                origin_units=origin_units,
                destination_units=dest_units,
                unit_hours_to_expiry=expiry_hours,
                unit_abo=unit_abo,
                dest_abo=dest_abo,
                risk_ceiling=0.35,
                rate_multiplier=rate_multiplier,
                confirmed_emergency=confirmed_emergency,
                include_reroute=False,
            )

            pair_key = f"{res['baseline_verdict']}->{res['plateletflow_verdict']}"
            verdict_matrix[pair_key] = verdict_matrix.get(pair_key, 0) + 1

            if res["diverged"]:
                divergent += 1
                if res["baseline_verdict"] == "TRANSFER" and res["plateletflow_verdict"] == "KEEP":
                    harmful_transfers_blocked += 1
                    risk_rise_avoided.append(res["comparison"]["origin_risk_rise_points"])
                if res["plateletflow_verdict"] == "PRIORITIZE":
                    emergency_prioritizations += 1

                if len(sample_divergences) < 10:
                    sample_divergences.append(
                        {
                            "scenario_index": idx + 1,
                            "origin_id": res["origin_id"],
                            "destination_id": res["destination_id"],
                            "origin_units": origin_units,
                            "destination_units": dest_units,
                            "rate_multiplier": rate_multiplier,
                            "confirmed_emergency": confirmed_emergency,
                            "origin_risk_before_pct": res["origin"]["stockout_risk_before_pct"],
                            "origin_risk_after_pct": res["origin"]["stockout_risk_after_pct"],
                            "dest_risk_before_pct": res["destination"]["stockout_risk_before_pct"],
                            "dest_risk_after_pct": res["destination"]["stockout_risk_after_pct"],
                            "baseline_verdict": res["baseline_verdict"],
                            "plateletflow_verdict": res["plateletflow_verdict"],
                        }
                    )

        divergence_pct = round((divergent / n_scenarios) * 100.0, 2) if n_scenarios > 0 else 0.0
        avg_avoided = round(float(np.mean(risk_rise_avoided)), 2) if risk_rise_avoided else 0.0

        return {
            "total_scenarios": n_scenarios,
            "seed": seed,
            "divergent_scenarios": divergent,
            "divergence_pct": divergence_pct,
            "harmful_transfers_blocked": harmful_transfers_blocked,
            "emergency_prioritizations": emergency_prioritizations,
            "avg_origin_risk_rise_avoided_points": avg_avoided,
            "verdict_matrix": verdict_matrix,
            "sample_divergences": sample_divergences,
        }

    def run_30day_simulation(
        self,
        *,
        days: int = 30,
        seed: int = 42,
        risk_ceiling: float = 0.35,
        rate_multiplier: float = 1.0,
    ) -> dict[str, Any]:
        """Run a deterministic 30-day (60 shifts) seeded simulation scoreboard across all 5 hospitals."""
        rng = np.random.default_rng(seed)
        hosp_ids = list(self.hospitals_by_id.keys())

        def init_shelves() -> dict[str, list[float]]:
            shelves: dict[str, list[float]] = {}
            for hid in hosp_ids:
                inv = self.get_hospital_inventory(hid)
                shelves[hid] = sorted(float(u["hours_to_expiry"]) for u in inv)
            return shelves

        base_shelves = init_shelves()
        pf_shelves = init_shelves()

        base_stockouts = 0
        pf_stockouts = 0
        base_expired = 0
        pf_expired = 0
        base_transfers = 0
        pf_transfers = 0
        vetoed_harmful = 0
        reroutes_executed = 0
        emergency_prioritizations = 0
        baseline_emergency_delays = 0
        plateletflow_emergency_delays = 0

        base_risk_samples: list[float] = []
        pf_risk_samples: list[float] = []
        daily_scoreboard: list[dict[str, Any]] = []

        for day in range(1, days + 1):
            day_base_risks: list[float] = []
            day_pf_risks: list[float] = []

            for shift_idx in range(2):  # 2 x 12h shifts per day
                # Sample identical demand & restock events for both policies
                shift_demands: dict[str, int] = {}
                shift_lambdas: dict[str, float] = {}
                for hid in hosp_ids:
                    lam = self.forecaster.get_hospital_lambda(hid) * rate_multiplier
                    # Periodic trauma/surgery stress modulation
                    if (day % 7 in (5, 6)) and hid in ("NIMS", "OSMANIA"):
                        lam *= 1.18
                    shift_lambdas[hid] = lam
                    shift_demands[hid] = int(rng.poisson(lam))

                # Candidate transfer request each shift: pick a hospital with >=3 units and a soon-expiring unit
                expiring_origins = [
                    hid for hid in hosp_ids if len(base_shelves[hid]) >= 3 and base_shelves[hid][0] <= 24.0
                ]
                if expiring_origins:
                    orig_id = str(rng.choice(expiring_origins))
                    # Destination is lowest-stock other hospital
                    other_hids = [h for h in hosp_ids if h != orig_id]
                    dest_id = min(other_hids, key=lambda h: len(base_shelves[h]))
                    confirmed_emg = bool(rng.random() < 0.08)
                    transit_h = self.get_transit_hours(orig_id, dest_id)

                    # 1. Baseline Expiry-First+ policy action
                    base_emg_served = False
                    if len(base_shelves[orig_id]) >= 3 and base_shelves[orig_id][0] > transit_h:
                        unit_exp = base_shelves[orig_id].pop(0)
                        base_shelves[dest_id].append(max(1.0, unit_exp - transit_h))
                        base_shelves[dest_id].sort()
                        base_transfers += 1
                        base_emg_served = True
                    if confirmed_emg and not base_emg_served:
                        baseline_emergency_delays += 1

                    # 2. PlateletFlow policy action (KEEP / TRANSFER / REROUTE / PRIORITIZE)
                    pf_emg_served = False
                    if len(pf_shelves[orig_id]) >= 3 and pf_shelves[orig_id][0] > transit_h:
                        ev = evaluate_scenario(
                            origin_id=orig_id,
                            origin_name=orig_id,
                            destination_id=dest_id,
                            destination_name=dest_id,
                            origin_units=len(pf_shelves[orig_id]),
                            destination_units=len(pf_shelves[dest_id]),
                            origin_lambda_12h=shift_lambdas[orig_id],
                            destination_lambda_12h=shift_lambdas[dest_id],
                            unit_hours_to_expiry=pf_shelves[orig_id][0],
                            transit_hours=transit_h,
                            hard_floor=2,
                            risk_ceiling=risk_ceiling,
                            rate_multiplier=1.0,
                            confirmed_emergency=confirmed_emg,
                        )
                        v = ev["plateletflow_verdict"]
                        if v in ("TRANSFER", "PRIORITIZE"):
                            unit_exp = pf_shelves[orig_id].pop(0)
                            pf_shelves[dest_id].append(max(1.0, unit_exp - transit_h))
                            pf_shelves[dest_id].sort()
                            pf_transfers += 1
                            pf_emg_served = True
                            if v == "PRIORITIZE":
                                emergency_prioritizations += 1
                        else:
                            vetoed_harmful += 1
                            # Attempt safe REROUTE from another surplus hospital
                            for alt_id in other_hids:
                                if alt_id == dest_id or len(pf_shelves[alt_id]) < 4:
                                    continue
                                alt_t = self.get_transit_hours(alt_id, dest_id)
                                if pf_shelves[alt_id][0] <= alt_t:
                                    continue
                                alt_ev = evaluate_scenario(
                                    origin_id=alt_id,
                                    origin_name=alt_id,
                                    destination_id=dest_id,
                                    destination_name=dest_id,
                                    origin_units=len(pf_shelves[alt_id]),
                                    destination_units=len(pf_shelves[dest_id]),
                                    origin_lambda_12h=shift_lambdas[alt_id],
                                    destination_lambda_12h=shift_lambdas[dest_id],
                                    unit_hours_to_expiry=pf_shelves[alt_id][0],
                                    transit_hours=alt_t,
                                    hard_floor=2,
                                    risk_ceiling=risk_ceiling,
                                    rate_multiplier=1.0,
                                    confirmed_emergency=False,
                                )
                                if alt_ev["plateletflow_verdict"] == "TRANSFER":
                                    u_exp = pf_shelves[alt_id].pop(0)
                                    pf_shelves[dest_id].append(max(1.0, u_exp - alt_t))
                                    pf_shelves[dest_id].sort()
                                    pf_transfers += 1
                                    reroutes_executed += 1
                                    pf_emg_served = True
                                    break
                    if confirmed_emg and not pf_emg_served:
                        plateletflow_emergency_delays += 1

                # Measure shift stockout risk, fulfill demand, age units by 12h, and restock daily
                for hid in hosp_ids:
                    b_r = stockout_risk(len(base_shelves[hid]), shift_lambdas[hid]) * 100.0
                    p_r = stockout_risk(len(pf_shelves[hid]), shift_lambdas[hid]) * 100.0
                    base_risk_samples.append(b_r)
                    pf_risk_samples.append(p_r)
                    day_base_risks.append(b_r)
                    day_pf_risks.append(p_r)

                    d = shift_demands[hid]
                    # Baseline fulfill FIFO
                    if d > len(base_shelves[hid]):
                        base_stockouts += d - len(base_shelves[hid])
                        base_shelves[hid] = []
                    else:
                        base_shelves[hid] = base_shelves[hid][d:]

                    # PlateletFlow fulfill FIFO
                    if d > len(pf_shelves[hid]):
                        pf_stockouts += d - len(pf_shelves[hid])
                        pf_shelves[hid] = []
                    else:
                        pf_shelves[hid] = pf_shelves[hid][d:]

                    # Age remaining units by 12 hours; count expiries
                    next_base = []
                    for h_exp in base_shelves[hid]:
                        if h_exp - 12.0 <= 0:
                            base_expired += 1
                        else:
                            next_base.append(h_exp - 12.0)
                    base_shelves[hid] = next_base

                    next_pf = []
                    for h_exp in pf_shelves[hid]:
                        if h_exp - 12.0 <= 0:
                            pf_expired += 1
                        else:
                            next_pf.append(h_exp - 12.0)
                    pf_shelves[hid] = next_pf

                    # Scheduled blood-bank replenishment on day shift to target par level
                    if shift_idx == 0:
                        target_par = max(3, int(round(shift_lambdas[hid] * 2.2)) + 1)
                        # Fresh units arrive with 5-7 day shelf life (120-168h)
                        b_need = max(0, target_par - len(base_shelves[hid]))
                        p_need = max(0, target_par - len(pf_shelves[hid]))
                        if b_need > 0:
                            fresh_b = sorted(float(rng.uniform(120.0, 168.0)) for _ in range(b_need))
                            base_shelves[hid] = sorted(base_shelves[hid] + fresh_b)
                        if p_need > 0:
                            fresh_p = sorted(float(rng.uniform(120.0, 168.0)) for _ in range(p_need))
                            pf_shelves[hid] = sorted(pf_shelves[hid] + fresh_p)

            daily_scoreboard.append(
                {
                    "day": f"D{day}",
                    "baseline_cum_stockouts": base_stockouts,
                    "plateletflow_cum_stockouts": pf_stockouts,
                    "baseline_avg_risk_pct": round(float(np.mean(day_base_risks)), 1),
                    "plateletflow_avg_risk_pct": round(float(np.mean(day_pf_risks)), 1),
                }
            )

        reduction_pct = (
            round(((base_stockouts - pf_stockouts) / base_stockouts) * 100.0, 1)
            if base_stockouts > 0
            else 0.0
        )

        return {
            "days": days,
            "shifts": days * 2,
            "seed": seed,
            "risk_ceiling_pct": round(risk_ceiling * 100.0, 1),
            "rate_multiplier": round(rate_multiplier, 2),
            "scoreboard": {
                "baseline_stockouts": base_stockouts,
                "plateletflow_stockouts": pf_stockouts,
                "stockout_reduction_pct": reduction_pct,
                "baseline_expired_units": base_expired,
                "plateletflow_expired_units": pf_expired,
                "baseline_transfers": base_transfers,
                "plateletflow_transfers": pf_transfers,
                "vetoed_harmful_transfers": vetoed_harmful,
                "reroutes_executed": reroutes_executed,
                "emergency_prioritizations": emergency_prioritizations,
                "baseline_emergency_delays": baseline_emergency_delays,
                "plateletflow_emergency_delays": plateletflow_emergency_delays,
                "baseline_avg_risk_pct": round(float(np.mean(base_risk_samples)), 2),
                "plateletflow_avg_risk_pct": round(float(np.mean(pf_risk_samples)), 2),
            },
            "daily_series": daily_scoreboard,
        }


if __name__ == "__main__":
    engine = PlateletFlowEngine(verbose=True)
    print("\nML-predicted 12-hour demand means (lambda):")
    for hid, lam in engine.forecaster.hospital_mean_lambdas.items():
        print(f"  {hid} ({engine.hospitals_by_id[hid]['name']}): lambda = {lam:.4f}")
    kt = engine.run_kill_test(n_scenarios=200, seed=42)
    print(
        f"\n200-Scenario Kill-Test Divergence: {kt['divergence_pct']:.2f}% "
        f"({kt['divergent_scenarios']}/{kt['total_scenarios']} scenarios)"
    )
    sim = engine.run_30day_simulation(days=30, seed=42)
    print(f"30-Day Simulation Scoreboard: {sim['scoreboard']}")
