"""Part 4: Isolated Scenario Lab with Demand Uncertainty & Reproducible Replay.

Strictly isolated from live/production inventory:
  - Evaluates custom what-if configurations across:
      source inventory, destination inventory, demand rates, expiry hours,
      safety reserves (hard_floor & risk_ceiling), travel duration, emergency flag,
      and demand uncertainty (±sigma %).
  - Compares Baseline Expiry-First+ vs PLATELETFLOW side by side.
  - Explains why the decision changed relative to Baseline and under ±sigma uncertainty.
  - Saves & replays scenarios with a deterministic reproducible Scenario ID (`SCN-...`)
    and immutable input snapshot.
"""

from __future__ import annotations

from datetime import datetime, timezone
import threading
from typing import Any
import uuid

from engine import PlateletFlowEngine, evaluate_scenario


class ScenarioLabService:
    """Isolated sandbox evaluator and reproducible scenario repository."""

    def __init__(self, engine: PlateletFlowEngine) -> None:
        self.engine = engine
        self._lock = threading.Lock()
        self._saved: dict[str, dict[str, Any]] = {}

    def run_sandbox(
        self,
        *,
        origin_id: str,
        destination_id: str,
        origin_units: int,
        destination_units: int,
        origin_lambda_12h: float,
        destination_lambda_12h: float,
        unit_hours_to_expiry: float,
        transit_hours: float,
        hard_floor: int = 2,
        risk_ceiling: float = 0.35,
        confirmed_emergency: bool = False,
        uncertainty_pct: float = 20.0,
        unit_abo: str = "O-",
        dest_abo: str | None = None,
    ) -> dict[str, Any]:
        """Run an isolated side-by-side scenario evaluation + ±uncertainty sensitivity band."""
        origin_name = (
            str(self.engine.hospitals_by_id[origin_id]["name"])
            if origin_id in self.engine.hospitals_by_id
            else origin_id
        )
        dest_name = (
            str(self.engine.hospitals_by_id[destination_id]["name"])
            if destination_id in self.engine.hospitals_by_id
            else destination_id
        )

        sigma = max(0.0, min(0.80, float(uncertainty_pct) / 100.0))

        nominal = evaluate_scenario(
            origin_id=origin_id,
            origin_name=origin_name,
            destination_id=destination_id,
            destination_name=dest_name,
            origin_units=origin_units,
            destination_units=destination_units,
            origin_lambda_12h=origin_lambda_12h,
            destination_lambda_12h=destination_lambda_12h,
            unit_hours_to_expiry=unit_hours_to_expiry,
            transit_hours=transit_hours,
            unit_id="LAB-SANDBOX-UNIT",
            unit_abo=unit_abo,
            dest_abo=dest_abo,
            hard_floor=hard_floor,
            risk_ceiling=risk_ceiling,
            rate_multiplier=1.0,
            confirmed_emergency=confirmed_emergency,
            model_metrics=self.engine.metrics,
        )

        low_band = evaluate_scenario(
            origin_id=origin_id,
            origin_name=origin_name,
            destination_id=destination_id,
            destination_name=dest_name,
            origin_units=origin_units,
            destination_units=destination_units,
            origin_lambda_12h=max(0.01, origin_lambda_12h * (1.0 - sigma)),
            destination_lambda_12h=max(0.01, destination_lambda_12h * (1.0 - sigma)),
            unit_hours_to_expiry=unit_hours_to_expiry,
            transit_hours=transit_hours,
            unit_id="LAB-SANDBOX-UNIT",
            unit_abo=unit_abo,
            dest_abo=dest_abo,
            hard_floor=hard_floor,
            risk_ceiling=risk_ceiling,
            rate_multiplier=1.0,
            confirmed_emergency=confirmed_emergency,
        )

        high_band = evaluate_scenario(
            origin_id=origin_id,
            origin_name=origin_name,
            destination_id=destination_id,
            destination_name=dest_name,
            origin_units=origin_units,
            destination_units=destination_units,
            origin_lambda_12h=origin_lambda_12h * (1.0 + sigma),
            destination_lambda_12h=destination_lambda_12h * (1.0 + sigma),
            unit_hours_to_expiry=unit_hours_to_expiry,
            transit_hours=transit_hours,
            unit_id="LAB-SANDBOX-UNIT",
            unit_abo=unit_abo,
            dest_abo=dest_abo,
            hard_floor=hard_floor,
            risk_ceiling=risk_ceiling,
            rate_multiplier=1.0,
            confirmed_emergency=confirmed_emergency,
        )

        verdicts_across_band = {
            low_band["plateletflow_verdict"],
            nominal["plateletflow_verdict"],
            high_band["plateletflow_verdict"],
        }
        decision_stability = "ROBUST" if len(verdicts_across_band) == 1 else "SENSITIVE_TO_UNCERTAINTY"

        why_changed: list[str] = []
        if nominal["diverged"]:
            why_changed.append(
                f"Divergence from Baseline ({nominal['baseline_verdict']} → {nominal['plateletflow_verdict']}): "
                f"{nominal['plateletflow_reason']}"
            )
        else:
            why_changed.append(
                f"Agreement with Baseline ({nominal['plateletflow_verdict']}): {nominal['plateletflow_reason']}"
            )
        if decision_stability == "SENSITIVE_TO_UNCERTAINTY":
            why_changed.append(
                f"Under ±{uncertainty_pct:.0f}% demand uncertainty, verdict shifts across "
                f"Low={low_band['plateletflow_verdict']}, Nominal={nominal['plateletflow_verdict']}, "
                f"High={high_band['plateletflow_verdict']} — monitor shift demand closely."
            )
        else:
            why_changed.append(
                f"Decision '{nominal['plateletflow_verdict']}' remains stable across the full ±{uncertainty_pct:.0f}% demand uncertainty band."
            )

        input_snapshot = {
            "origin_id": origin_id,
            "destination_id": destination_id,
            "origin_units": origin_units,
            "destination_units": destination_units,
            "origin_lambda_12h": origin_lambda_12h,
            "destination_lambda_12h": destination_lambda_12h,
            "unit_hours_to_expiry": unit_hours_to_expiry,
            "transit_hours": transit_hours,
            "hard_floor": hard_floor,
            "risk_ceiling": risk_ceiling,
            "confirmed_emergency": confirmed_emergency,
            "uncertainty_pct": uncertainty_pct,
            "unit_abo": unit_abo,
            "dest_abo": dest_abo,
        }

        return {
            "isolated_sandbox": True,
            "sandbox_notice": "Scenario Lab runs in an isolated sandbox — production inventory is never modified.",
            "input_snapshot": input_snapshot,
            "nominal": nominal,
            "uncertainty_bands": {
                "uncertainty_pct": uncertainty_pct,
                "stability": decision_stability,
                "low": {
                    "verdict": low_band["plateletflow_verdict"],
                    "origin_risk_after_pct": low_band["origin"]["stockout_risk_after_pct"],
                    "dest_risk_after_pct": low_band["destination"]["stockout_risk_after_pct"],
                },
                "nominal": {
                    "verdict": nominal["plateletflow_verdict"],
                    "origin_risk_after_pct": nominal["origin"]["stockout_risk_after_pct"],
                    "dest_risk_after_pct": nominal["destination"]["stockout_risk_after_pct"],
                },
                "high": {
                    "verdict": high_band["plateletflow_verdict"],
                    "origin_risk_after_pct": high_band["origin"]["stockout_risk_after_pct"],
                    "dest_risk_after_pct": high_band["destination"]["stockout_risk_after_pct"],
                },
            },
            "decision_explanation": why_changed,
        }

    def save_scenario(
        self,
        *,
        name: str,
        description: str = "",
        sandbox_result: dict[str, Any],
        created_by: str = "Clinician",
    ) -> dict[str, Any]:
        scenario_id = f"SCN-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        record = {
            "scenario_id": scenario_id,
            "name": name.strip() or f"Scenario {scenario_id}",
            "description": description.strip(),
            "input_snapshot": sandbox_result["input_snapshot"],
            "baseline_verdict": sandbox_result["nominal"]["baseline_verdict"],
            "plateletflow_verdict": sandbox_result["nominal"]["plateletflow_verdict"],
            "origin_risk_before_pct": sandbox_result["nominal"]["origin"]["stockout_risk_before_pct"],
            "origin_risk_after_pct": sandbox_result["nominal"]["origin"]["stockout_risk_after_pct"],
            "dest_risk_before_pct": sandbox_result["nominal"]["destination"]["stockout_risk_before_pct"],
            "dest_risk_after_pct": sandbox_result["nominal"]["destination"]["stockout_risk_after_pct"],
            "stability": sandbox_result["uncertainty_bands"]["stability"],
            "created_by": created_by,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            self._saved[scenario_id] = record
        return record

    def list_saved(self) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._saved.values())
        items.sort(key=lambda x: x["created_at"], reverse=True)
        return items

    def replay_scenario(self, scenario_id: str) -> dict[str, Any]:
        with self._lock:
            rec = self._saved.get(scenario_id)
        if not rec:
            raise KeyError(f"Saved scenario '{scenario_id}' not found.")
        replayed = self.run_sandbox(**rec["input_snapshot"])
        replayed["replayed_scenario_id"] = scenario_id
        replayed["replayed_name"] = rec["name"]
        return replayed
