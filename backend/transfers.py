"""Module 4: Complete 10-Stage Atomic Transfer Lifecycle Manager.

Manages the full inter-hospital transfer workflow with strict state-machine guards:
  1. RECOMMENDATION_GENERATED
  2. SOURCE_REVIEW
  3. DESTINATION_CONFIRMATION
  4. AUTHORISED_APPROVAL
  5. DISPATCH_PREPARATION
  6. DISPATCHED
  7. IN_TRANSIT
  8. DELIVERY_CONFIRMATION
  9. INVENTORY_RECONCILIATION
  10. TRANSFER_COMPLETED
  (+ terminal REJECTED / CANCELLED)

Guarantees:
  - Prevents duplicate transfers & double allocation of the same unit (thread-safe lock + active-unit index).
  - Prevents transfers of unavailable units (`status != AVAILABLE`).
  - Prevents skipping stages or unauthorised role transitions.
  - Records cold-chain temperature (20–24°C), packaging, storage, acceptance, dispatch & arrival timestamps,
    and append-only audit event history.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import threading
from typing import Any
import uuid

from fastapi import HTTPException, status

from cold_chain import evaluate_cold_chain_feasibility
from engine import PlateletFlowEngine
from security import ActorContext, assert_can_approve_transfer, log_structured_event

TRANSFER_STAGES: list[str] = [
    "RECOMMENDATION_GENERATED",
    "SOURCE_REVIEW",
    "DESTINATION_CONFIRMATION",
    "AUTHORISED_APPROVAL",
    "DISPATCH_PREPARATION",
    "DISPATCHED",
    "IN_TRANSIT",
    "DELIVERY_CONFIRMATION",
    "INVENTORY_RECONCILIATION",
    "TRANSFER_COMPLETED",
]

TERMINAL_STAGES = {"TRANSFER_COMPLETED", "REJECTED", "CANCELLED"}

# Allowed forward transition map (strict sequential progression + reject/cancel before delivery)
NEXT_STAGE_MAP: dict[str, str] = {
    TRANSFER_STAGES[i]: TRANSFER_STAGES[i + 1] for i in range(len(TRANSFER_STAGES) - 1)
}


class TransferLifecycleManager:
    """Thread-safe, RBAC-enforced 10-stage transfer workflow engine."""

    def __init__(self, engine: PlateletFlowEngine) -> None:
        self.engine = engine
        self._lock = threading.Lock()
        self._transfers: dict[str, dict[str, Any]] = {}
        self._active_unit_to_transfer: dict[str, str] = {}

    def list_transfers(self, hospital_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._transfers.values())
        if hospital_id:
            items = [
                t
                for t in items
                if t["source_hospital_id"] == hospital_id
                or t["destination_hospital_id"] == hospital_id
            ]
        items.sort(key=lambda x: x["updated_at"], reverse=True)
        return items

    def get_transfer(self, transfer_id: str) -> dict[str, Any]:
        with self._lock:
            trf = self._transfers.get(transfer_id)
        if not trf:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Transfer '{transfer_id}' not found.",
            )
        return trf

    def create_transfer(
        self,
        *,
        source_hospital_id: str,
        destination_hospital_id: str,
        unit_id: str,
        blood_group: str,
        component_type: str = "SDP",
        volume_ml: int = 250,
        hours_to_expiry: float = 10.0,
        unit_status: str = "AVAILABLE",
        dispatch_prep_minutes: float = 20.0,
        estimated_transit_minutes: float | None = None,
        packaging_verified: bool = False,
        storage_validated: bool = False,
        destination_accepted: bool = False,
        temperature_c: float | None = None,
        notes: str | None = None,
        actor: ActorContext,
    ) -> dict[str, Any]:
        """Atomically reserve a unit and initiate stage 1 (RECOMMENDATION_GENERATED)."""
        if source_hospital_id not in self.engine.hospitals_by_id:
            raise HTTPException(status_code=404, detail=f"Unknown source hospital: {source_hospital_id}")
        if destination_hospital_id not in self.engine.hospitals_by_id:
            raise HTTPException(status_code=404, detail=f"Unknown destination hospital: {destination_hospital_id}")
        if source_hospital_id == destination_hospital_id:
            raise HTTPException(status_code=400, detail="Source and destination hospitals must differ.")
        if unit_status.upper() != "AVAILABLE":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot initiate transfer: unit {unit_id} is '{unit_status}' (must be AVAILABLE).",
            )

        # Facility check: actor must be admin, source staff/manager, or destination coordinator/manager
        if actor.role != "network_admin" and actor.hospital_id not in (
            source_hospital_id,
            destination_hospital_id,
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Actor at {actor.hospital_id} cannot create a transfer between "
                    f"{source_hospital_id} and {destination_hospital_id}."
                ),
            )

        transit_min = (
            float(estimated_transit_minutes)
            if estimated_transit_minutes is not None
            else round(self.engine.get_transit_hours(source_hospital_id, destination_hospital_id) * 60.0, 1)
        )

        feasibility = evaluate_cold_chain_feasibility(
            hours_to_expiry=hours_to_expiry,
            estimated_transit_minutes=transit_min,
            dispatch_prep_minutes=dispatch_prep_minutes,
            component_type=component_type,
            receiving_hospital_accepted=destination_accepted,
            packaging_approved=packaging_verified,
            storage_conditions_validated=storage_validated,
            temperature_c=temperature_c,
        )

        with self._lock:
            # Atomic anti-double-allocation guard
            existing_id = self._active_unit_to_transfer.get(unit_id)
            if existing_id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Double-allocation prevented: unit {unit_id} is already locked in active transfer {existing_id}.",
                )

            now_iso = datetime.now(timezone.utc).isoformat()
            transfer_id = f"TRF-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"

            record = {
                "transfer_id": transfer_id,
                "source_hospital_id": source_hospital_id,
                "source_hospital_name": str(self.engine.hospitals_by_id[source_hospital_id]["name"]),
                "destination_hospital_id": destination_hospital_id,
                "destination_hospital_name": str(self.engine.hospitals_by_id[destination_hospital_id]["name"]),
                "unit_id": unit_id,
                "blood_group": blood_group,
                "component_type": component_type,
                "volume_ml": int(volume_ml),
                "hours_to_expiry": round(float(hours_to_expiry), 2),
                "stage": "RECOMMENDATION_GENERATED",
                "stage_index": 1,
                "next_stage": NEXT_STAGE_MAP["RECOMMENDATION_GENERATED"],
                "feasibility": feasibility,
                "feasibility_status": feasibility["status"],
                "dispatch_prep_minutes": round(float(dispatch_prep_minutes), 1),
                "estimated_transit_minutes": round(transit_min, 1),
                "packaging_verified": bool(packaging_verified),
                "storage_validated": bool(storage_validated),
                "destination_accepted": bool(destination_accepted),
                "temperature_c": temperature_c,
                "delivery_condition": None,
                "dispatch_timestamp": None,
                "estimated_arrival": None,
                "actual_arrival": None,
                "created_by": actor.full_name,
                "approved_by": None,
                "received_by": None,
                "created_at": now_iso,
                "updated_at": now_iso,
                "audit_history": [
                    {
                        "id": f"TEV-{uuid.uuid4().hex[:8].upper()}",
                        "from_stage": None,
                        "to_stage": "RECOMMENDATION_GENERATED",
                        "actor_id": actor.user_id,
                        "actor_name": actor.full_name,
                        "actor_role": actor.role,
                        "notes": notes or "Transfer recommendation initiated; unit reserved atomically.",
                        "temperature_c": temperature_c,
                        "created_at": now_iso,
                    }
                ],
            }

            self._transfers[transfer_id] = record
            self._active_unit_to_transfer[unit_id] = transfer_id

        log_structured_event(
            "transfer_created",
            transfer_id=transfer_id,
            unit_id=unit_id,
            source=source_hospital_id,
            dest=destination_hospital_id,
            actor=actor.user_id,
            role=actor.role,
        )
        return record

    def advance_stage(
        self,
        *,
        transfer_id: str,
        target_stage: str,
        actor: ActorContext,
        notes: str | None = None,
        temperature_c: float | None = None,
        delivery_condition: str | None = None,
        packaging_verified: bool | None = None,
        storage_validated: bool | None = None,
        destination_accepted: bool | None = None,
    ) -> dict[str, Any]:
        """Atomically advance a transfer to the next legal stage with strict RBAC & cold-chain gates."""
        with self._lock:
            trf = self._transfers.get(transfer_id)
            if not trf:
                raise HTTPException(status_code=404, detail=f"Transfer '{transfer_id}' not found.")

            current = trf["stage"]
            if current in TERMINAL_STAGES:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Transfer {transfer_id} is already in terminal stage '{current}'.",
                )

            # Validate state-machine legality
            if target_stage in ("REJECTED", "CANCELLED"):
                if current in ("DISPATCHED", "IN_TRANSIT", "DELIVERY_CONFIRMATION", "INVENTORY_RECONCILIATION"):
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Cannot {target_stage} transfer {transfer_id} after dispatch (current: {current}).",
                    )
            else:
                expected_next = NEXT_STAGE_MAP.get(current)
                if target_stage != expected_next:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            f"Illegal stage transition: {current} -> {target_stage}. "
                            f"Expected next stage: '{expected_next}' (or REJECTED/CANCELLED)."
                        ),
                    )

            # Role-Based Stage Authorisation
            src = trf["source_hospital_id"]
            dst = trf["destination_hospital_id"]
            if target_stage == "AUTHORISED_APPROVAL":
                assert_can_approve_transfer(actor, src)
            elif target_stage in ("SOURCE_REVIEW", "DISPATCH_PREPARATION", "DISPATCHED"):
                if actor.role != "network_admin" and not (
                    actor.role in ("blood_bank_manager", "blood_bank_staff") and actor.hospital_id == src
                ):
                    raise HTTPException(
                        status_code=403,
                        detail=f"Stage {target_stage} requires source blood bank staff/manager at {src} or network_admin.",
                    )
            elif target_stage in ("DESTINATION_CONFIRMATION", "DELIVERY_CONFIRMATION", "INVENTORY_RECONCILIATION"):
                if actor.role != "network_admin" and actor.hospital_id != dst:
                    raise HTTPException(
                        status_code=403,
                        detail=f"Stage {target_stage} requires authorised personnel at destination {dst} or network_admin.",
                    )

            # Apply cold-chain & acceptance telemetry updates
            next_pack = trf["packaging_verified"] if packaging_verified is None else bool(packaging_verified)
            next_stor = trf["storage_validated"] if storage_validated is None else bool(storage_validated)
            next_acc = (
                True
                if target_stage == "DESTINATION_CONFIRMATION" and destination_accepted is None
                else (trf["destination_accepted"] if destination_accepted is None else bool(destination_accepted))
            )
            next_temp = trf["temperature_c"] if temperature_c is None else float(temperature_c)
            next_cond = trf["delivery_condition"] if delivery_condition is None else delivery_condition

            feasibility = evaluate_cold_chain_feasibility(
                hours_to_expiry=trf["hours_to_expiry"],
                estimated_transit_minutes=trf["estimated_transit_minutes"],
                dispatch_prep_minutes=trf["dispatch_prep_minutes"],
                component_type=trf["component_type"],
                receiving_hospital_accepted=next_acc,
                packaging_approved=next_pack,
                storage_conditions_validated=next_stor,
                temperature_c=next_temp,
                delivery_condition=next_cond,
            )

            # Hard safety gate: prevent DISPATCHED if cold-chain feasibility is INFEASIBLE
            if target_stage == "DISPATCHED" and feasibility["status"] == "INFEASIBLE":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Dispatch blocked by cold-chain safety check: {feasibility['summary']}",
                )

            now = datetime.now(timezone.utc)
            now_iso = now.isoformat()

            trf["stage"] = target_stage
            trf["stage_index"] = (
                TRANSFER_STAGES.index(target_stage) + 1 if target_stage in TRANSFER_STAGES else 0
            )
            trf["next_stage"] = NEXT_STAGE_MAP.get(target_stage)
            trf["packaging_verified"] = next_pack
            trf["storage_validated"] = next_stor
            trf["destination_accepted"] = next_acc
            trf["temperature_c"] = next_temp
            trf["delivery_condition"] = next_cond
            trf["feasibility"] = feasibility
            trf["feasibility_status"] = feasibility["status"]
            trf["updated_at"] = now_iso

            if target_stage == "AUTHORISED_APPROVAL":
                trf["approved_by"] = actor.full_name
            elif target_stage == "DISPATCHED":
                trf["dispatch_timestamp"] = now_iso
                trf["estimated_arrival"] = (
                    now + timedelta(minutes=trf["estimated_transit_minutes"])
                ).isoformat()
            elif target_stage == "DELIVERY_CONFIRMATION":
                trf["actual_arrival"] = now_iso
                trf["received_by"] = actor.full_name
            elif target_stage == "INVENTORY_RECONCILIATION":
                trf["received_by"] = actor.full_name

            trf["audit_history"].append(
                {
                    "id": f"TEV-{uuid.uuid4().hex[:8].upper()}",
                    "from_stage": current,
                    "to_stage": target_stage,
                    "actor_id": actor.user_id,
                    "actor_name": actor.full_name,
                    "actor_role": actor.role,
                    "notes": notes or f"Transitioned from {current} to {target_stage}.",
                    "temperature_c": next_temp,
                    "delivery_condition": next_cond,
                    "created_at": now_iso,
                }
            )

            # Release active lock on terminal stages
            if target_stage in TERMINAL_STAGES:
                self._active_unit_to_transfer.pop(trf["unit_id"], None)

        log_structured_event(
            "transfer_stage_advanced",
            transfer_id=transfer_id,
            from_stage=current,
            to_stage=target_stage,
            actor=actor.user_id,
            role=actor.role,
        )
        return trf

    def get_metrics(self) -> dict[str, Any]:
        with self._lock:
            all_t = list(self._transfers.values())
        completed = [t for t in all_t if t["stage"] == "TRANSFER_COMPLETED"]
        rejected = [t for t in all_t if t["stage"] in ("REJECTED", "CANCELLED")]
        approved = [
            t
            for t in all_t
            if t["stage"]
            in (
                "AUTHORISED_APPROVAL",
                "DISPATCH_PREPARATION",
                "DISPATCHED",
                "IN_TRANSIT",
                "DELIVERY_CONFIRMATION",
                "INVENTORY_RECONCILIATION",
                "TRANSFER_COMPLETED",
            )
        ]
        avg_transit = (
            round(sum(t["estimated_transit_minutes"] for t in completed) / len(completed), 1)
            if completed
            else round(
                sum(t["estimated_transit_minutes"] for t in all_t) / len(all_t), 1
            )
            if all_t
            else 0.0
        )
        return {
            "total_recommendations": len(all_t),
            "approved_transfers": len(approved),
            "completed_transfers": len(completed),
            "rejected_transfers": len(rejected),
            "active_in_progress": len(all_t) - len(completed) - len(rejected),
            "avg_transfer_minutes": avg_transit,
        }
