"""Module 3: Cold-Chain & Transport Feasibility Assessment Engine.

Extends transfer feasibility beyond driving distance & OSRM ETA by checking:
  - Remaining shelf life vs. total lockup (dispatch prep + road journey duration)
  - Receiving hospital acceptance
  - Approved platelet transport packaging (20–24°C agitated carrier)
  - Validated storage conditions prior to dispatch
  - Recorded transport temperature (must be strictly 20.0°C – 24.0°C for platelets)
  - Product-specific requirements (RDP vs SDP)

Returns strict 3-state feasibility:
  - FEASIBLE:               All timing, cold-chain, packaging, storage & acceptance verified.
  - REQUIRES_VERIFICATION:  Timing is acceptable, but required cold-chain/acceptance checks are unverified.
  - INFEASIBLE:             A known hard constraint prevents safe transfer.

Never claims cold-chain compliance solely because driving time is acceptable.
"""

from __future__ import annotations

from typing import Any

PLATELET_TEMP_MIN_C = 20.0
PLATELET_TEMP_MAX_C = 24.0
MIN_USABLE_SHELF_ON_ARRIVAL_HOURS = 2.0


def evaluate_cold_chain_feasibility(
    *,
    hours_to_expiry: float,
    estimated_transit_minutes: float,
    dispatch_prep_minutes: float = 20.0,
    component_type: str = "SDP",
    receiving_hospital_accepted: bool = False,
    packaging_approved: bool = False,
    storage_conditions_validated: bool = False,
    temperature_c: float | None = None,
    delivery_condition: str | None = None,
) -> dict[str, Any]:
    """Evaluate 3-state cold-chain & operational transport feasibility for platelets."""
    prep_min = max(0.0, float(dispatch_prep_minutes))
    transit_min = max(0.0, float(estimated_transit_minutes))
    total_lockup_min = prep_min + transit_min
    total_lockup_hours = total_lockup_min / 60.0
    arrival_shelf_hours = float(hours_to_expiry) - total_lockup_hours

    hard_failures: list[str] = []
    verifications_needed: list[str] = []
    passed_checks: list[str] = []

    # 1. Total lockup (prep + journey) vs remaining shelf life
    if total_lockup_hours >= hours_to_expiry:
        hard_failures.append(
            f"Total lockup ({total_lockup_min:.0f} min = {prep_min:.0f}m prep + {transit_min:.0f}m drive) "
            f"exceeds remaining shelf life ({hours_to_expiry:.1f}h)."
        )
    elif arrival_shelf_hours < MIN_USABLE_SHELF_ON_ARRIVAL_HOURS:
        hard_failures.append(
            f"Insufficient usable post-arrival shelf life ({arrival_shelf_hours:.1f}h < "
            f"{MIN_USABLE_SHELF_ON_ARRIVAL_HOURS:.1f}h minimum clinical buffer)."
        )
    else:
        passed_checks.append(
            f"Timing acceptable: {total_lockup_min:.0f} min total lockup leaves {arrival_shelf_hours:.1f}h usable shelf life on arrival."
        )

    # 2. Temperature monitoring record (strictly 20–24°C for platelets — NEVER refrigerate at 2–6°C!)
    if temperature_c is not None:
        temp = float(temperature_c)
        if temp < PLATELET_TEMP_MIN_C or temp > PLATELET_TEMP_MAX_C:
            hard_failures.append(
                f"Cold-chain excursion: recorded temperature {temp:.1f}°C is outside validated platelet "
                f"range ({PLATELET_TEMP_MIN_C:.0f}–{PLATELET_TEMP_MAX_C:.0f}°C)."
            )
        else:
            passed_checks.append(
                f"Temperature verified within validated platelet range ({temp:.1f}°C; spec 20–24°C)."
            )
    else:
        verifications_needed.append(
            "Temperature monitoring reading (20–24°C) not yet recorded by authorised staff."
        )

    # 3. Delivery condition check if recorded
    if delivery_condition and delivery_condition.strip().lower() in ("damaged", "clumped", "leaking", "compromised"):
        hard_failures.append(
            f"Product integrity issue reported: delivery condition '{delivery_condition}'."
        )

    # 4. Approved packaging & transport procedures
    if packaging_approved:
        passed_checks.append(
            f"Approved insulated {component_type} platelet transport carrier & agitation protocol verified."
        )
    else:
        verifications_needed.append(
            f"Confirm approved 20–24°C insulated packaging & transport procedure for {component_type}."
        )

    # 5. Pre-dispatch storage validation
    if storage_conditions_validated:
        passed_checks.append("Pre-dispatch continuous agitation & storage logs validated.")
    else:
        verifications_needed.append("Validate source blood-bank storage & agitation temperature logs.")

    # 6. Receiving hospital acceptance
    if receiving_hospital_accepted:
        passed_checks.append("Receiving hospital blood bank has formally confirmed acceptance.")
    else:
        verifications_needed.append("Receiving hospital acceptance confirmation required prior to dispatch.")

    # Final 3-state verdict
    if hard_failures:
        status = "INFEASIBLE"
        summary = hard_failures[0]
    elif verifications_needed:
        status = "REQUIRES_VERIFICATION"
        summary = (
            f"Journey time is acceptable ({total_lockup_min:.0f} min lockup), but {len(verifications_needed)} "
            "cold-chain/operational verification(s) are required before dispatch."
        )
    else:
        status = "FEASIBLE"
        summary = (
            f"All cold-chain, packaging, storage, temperature (20–24°C), and receiving checks verified "
            f"({arrival_shelf_hours:.1f}h shelf life on arrival)."
        )

    return {
        "status": status,
        "summary": summary,
        "component_type": component_type,
        "product_requirements": (
            "SDP (250 mL apheresis): Maintain 20–24°C with continuous gentle agitation; never refrigerate."
            if component_type == "SDP"
            else "RDP (50 mL whole-blood derived): Maintain 20–24°C in validated phase-change shipper; minimize agitation interruption."
        ),
        "timing": {
            "dispatch_prep_minutes": round(prep_min, 1),
            "estimated_transit_minutes": round(transit_min, 1),
            "total_lockup_minutes": round(total_lockup_min, 1),
            "total_lockup_hours": round(total_lockup_hours, 3),
            "hours_to_expiry": round(float(hours_to_expiry), 2),
            "arrival_remaining_shelf_hours": round(max(0.0, arrival_shelf_hours), 2),
        },
        "checks": {
            "timing_ok": len([f for f in hard_failures if "lockup" in f.lower() or "shelf" in f.lower()]) == 0,
            "packaging_approved": bool(packaging_approved),
            "storage_conditions_validated": bool(storage_conditions_validated),
            "receiving_hospital_accepted": bool(receiving_hospital_accepted),
            "temperature_c": temperature_c,
            "temperature_in_range": (
                PLATELET_TEMP_MIN_C <= float(temperature_c) <= PLATELET_TEMP_MAX_C
                if temperature_c is not None
                else None
            ),
            "delivery_condition": delivery_condition,
        },
        "passed_checks": passed_checks,
        "verifications_needed": verifications_needed,
        "hard_failures": hard_failures,
    }
