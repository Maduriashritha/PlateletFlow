"""Module 2: Advanced Unit-Level Expiry Optimisation & Confirmed Wastage Ledger.

Classifies every platelet unit considering:
  - Remaining shelf life
  - Current & predicted hospital demand
  - Product type (RDP / SDP) & unit status
  - Transfer travel time & destination demand
  - Source hospital safety reserve (hard_floor & risk_ceiling)

Strict clinical governance rule:
  - NEVER count approaching-expiry units as actual wastage.
  - Wastage is ONLY recorded after confirmed authorised disposal (`wastage_events`).
"""

from __future__ import annotations

from datetime import datetime, timezone
import threading
from typing import Any
import uuid

from scipy.stats import poisson

from engine import PlateletFlowEngine


class ExpiryIntelligenceService:
    """Unit-level expiry classifier and confirmed-disposal wastage tracker."""

    def __init__(self, engine: PlateletFlowEngine) -> None:
        self.engine = engine
        self._lock = threading.Lock()
        self.wastage_events: list[dict[str, Any]] = []

    def record_confirmed_wastage(
        self,
        *,
        unit_id: str,
        hospital_id: str,
        blood_group: str,
        component_type: str,
        volume_ml: int,
        disposal_reason: str,
        authorised_by: str,
        authorised_role: str,
    ) -> dict[str, Any]:
        """Record a confirmed authorised disposal event (actual wastage)."""
        if hospital_id not in self.engine.hospitals_by_id:
            raise KeyError(f"Unknown hospital_id: {hospital_id}")
        if not disposal_reason or len(disposal_reason.strip()) < 4:
            raise ValueError("A clear clinical disposal_reason (min 4 characters) is required.")

        event = {
            "id": f"WST-{uuid.uuid4().hex[:8].upper()}",
            "unit_id": unit_id,
            "hospital_id": hospital_id,
            "hospital_name": str(self.engine.hospitals_by_id[hospital_id]["name"]),
            "blood_group": blood_group,
            "component_type": component_type,
            "volume_ml": int(volume_ml),
            "disposal_reason": disposal_reason.strip(),
            "authorised_by": authorised_by,
            "authorised_role": authorised_role,
            "disposed_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            self.wastage_events.insert(0, event)
        return event

    def analyze_units(
        self,
        units: list[dict[str, Any]] | None = None,
        *,
        risk_ceiling: float = 0.35,
        rate_multiplier: float = 1.0,
    ) -> dict[str, Any]:
        """Classify every platelet unit with explainable clinical rationale."""
        if units is None:
            # Build default list from CSV inventory
            units = [
                {
                    "unit_id": str(r["unit_id"]),
                    "hospital_id": str(r["hospital_id"]),
                    "blood_group": str(r["abo_type"]),
                    "component_type": "SDP",
                    "volume_ml": 250,
                    "hours_to_expiry": float(r["hours_to_expiry"]),
                    "status": "AVAILABLE",
                }
                for _, r in self.engine.inventory_df.iterrows()
            ]

        # Count available units per hospital
        avail_counts: dict[str, int] = {hid: 0 for hid in self.engine.hospitals_by_id}
        for u in units:
            hid = u.get("hospital_id")
            if hid in avail_counts and u.get("status", "AVAILABLE") == "AVAILABLE":
                avail_counts[hid] += 1

        classified: list[dict[str, Any]] = []
        counts_by_class = {
            "AUTHORISED_REVIEW_REQUIRED": 0,
            "HIGH_EXPIRY_RISK": 0,
            "REDISTRIBUTION_ELIGIBLE": 0,
            "LOCAL_UTILISATION": 0,
            "UNSUITABLE_FOR_TRANSFER": 0,
        }

        for u in units:
            unit_id = str(u["unit_id"])
            hid = str(u["hospital_id"])
            if hid not in self.engine.hospitals_by_id:
                continue
            hosp = self.engine.hospitals_by_id[hid]
            bg = str(u.get("blood_group") or u.get("abo_type") or "O-")
            comp = str(u.get("component_type") or "SDP")
            vol = int(u.get("volume_ml") or (50 if comp == "RDP" else 250))
            hrs = float(u.get("hours_to_expiry") or 0.0)
            st = str(u.get("status") or "AVAILABLE").upper()
            hard_floor = int(hosp["hard_floor"])

            lam_12h = self.engine.forecaster.get_hospital_lambda(hid) * rate_multiplier
            # Expected local demand before this unit expires
            expected_local_before_exp = lam_12h * max(0.0, hrs) / 12.0
            p_used_locally = float(1.0 - poisson.pmf(0, expected_local_before_exp)) if expected_local_before_exp > 0 else 0.0

            best_dest: dict[str, Any] | None = None
            if st == "AVAILABLE" and hrs > 1.0 and avail_counts[hid] > hard_floor:
                for dest_id in self.engine.hospitals_by_id:
                    if dest_id == hid:
                        continue
                    transit_h = self.engine.get_transit_hours(hid, dest_id)
                    ev = self.engine.evaluate(
                        origin_id=hid,
                        destination_id=dest_id,
                        origin_units=avail_counts[hid],
                        destination_units=avail_counts[dest_id],
                        unit_id=unit_id,
                        unit_abo=bg,
                        unit_hours_to_expiry=hrs,
                        transit_hours=transit_h,
                        risk_ceiling=risk_ceiling,
                        rate_multiplier=rate_multiplier,
                        include_reroute=False,
                    )
                    if ev["plateletflow_verdict"] == "TRANSFER":
                        net_d = ev["comparison"]["net_system_risk_delta_points"]
                        if best_dest is None or net_d < best_dest["net_delta"]:
                            best_dest = {
                                "destination_id": dest_id,
                                "destination_name": str(self.engine.hospitals_by_id[dest_id]["name"]),
                                "transit_minutes": ev["constraints"]["transit_minutes"],
                                "net_delta": net_d,
                            }

            # Classification Logic (strict precedence)
            if st != "AVAILABLE":
                cls = "UNSUITABLE_FOR_TRANSFER"
                reason = f"Unit status is {st}; only AVAILABLE units are eligible for redistribution."
            elif hrs <= 6.0:
                cls = "AUTHORISED_REVIEW_REQUIRED"
                reason = (
                    f"Critical shelf life ({hrs:.1f}h remaining). Immediate Blood Bank Manager review "
                    "required for urgent local crossmatch or authorised disposal — NOT counted as wastage until disposed."
                )
            elif best_dest is not None and hrs <= 36.0:
                cls = "REDISTRIBUTION_ELIGIBLE"
                reason = (
                    f"Surplus above {hard_floor}-unit floor ({avail_counts[hid]}u available) with {hrs:.1f}h left. "
                    f"Safe redistribution to {best_dest['destination_name']} (~{best_dest['transit_minutes']:.0f} min drive, "
                    f"net system risk {best_dest['net_delta']:.1f} pts)."
                )
            elif hrs <= 18.0 and p_used_locally < 0.70:
                cls = "HIGH_EXPIRY_RISK"
                reason = (
                    f"Only {hrs:.1f}h remaining with low local utilisation probability ({p_used_locally * 100:.0f}%) "
                    "and no safe transfer corridor above source floor — prioritize local FIFO issue."
                )
            elif avail_counts[hid] <= hard_floor:
                cls = "LOCAL_UTILISATION"
                reason = (
                    f"Protected for local utilisation: {hosp['name']} has {avail_counts[hid]}u "
                    f"(at/below {hard_floor}-unit hard safety reserve)."
                )
            elif best_dest is not None:
                cls = "REDISTRIBUTION_ELIGIBLE"
                reason = (
                    f"Healthy shelf life ({hrs:.1f}h) and surplus stock ({avail_counts[hid]}u). "
                    f"Eligible for proactive redistribution to {best_dest['destination_name']} "
                    f"(net {best_dest['net_delta']:.1f} pts)."
                )
            else:
                cls = "LOCAL_UTILISATION"
                reason = (
                    f"Expected local demand (~{lam_12h:.2f}u/12h) and {hrs:.1f}h shelf life support "
                    f"local utilisation ({p_used_locally * 100:.0f}% consumption likelihood before expiry)."
                )

            counts_by_class[cls] += 1
            classified.append(
                {
                    "unit_id": unit_id,
                    "hospital_id": hid,
                    "hospital_name": str(hosp.get("short_name", hosp["name"])),
                    "blood_group": bg,
                    "component_type": comp,
                    "volume_ml": vol,
                    "hours_to_expiry": round(hrs, 1),
                    "status": st,
                    "classification": cls,
                    "reason": reason,
                    "local_utilisation_prob_pct": round(p_used_locally * 100.0, 1),
                    "recommended_destination": best_dest,
                }
            )

        priority_order = {
            "AUTHORISED_REVIEW_REQUIRED": 0,
            "HIGH_EXPIRY_RISK": 1,
            "REDISTRIBUTION_ELIGIBLE": 2,
            "LOCAL_UTILISATION": 3,
            "UNSUITABLE_FOR_TRANSFER": 4,
        }
        classified.sort(key=lambda x: (priority_order[x["classification"]], x["hours_to_expiry"]))

        approaching_expiry_count = sum(
            1 for u in classified if u["status"] == "AVAILABLE" and u["hours_to_expiry"] <= 24.0
        )

        return {
            "summary": {
                "total_units_analyzed": len(classified),
                "approaching_expiry_24h": approaching_expiry_count,
                "confirmed_wastage_count": len(self.wastage_events),
                "wastage_policy_note": (
                    "Approaching-expiry units are tracked separately and NEVER counted as wastage "
                    "until confirmed authorised disposal."
                ),
                "by_classification": counts_by_class,
            },
            "units": classified,
            "confirmed_wastage_events": list(self.wastage_events),
        }
