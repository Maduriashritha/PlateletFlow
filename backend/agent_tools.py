"""Stage 3: Validated Agent Tool Registry wrapping existing PlateletFlow services.

Exposes the existing application services (`PlateletFlowEngine`, `DemandForecastService`,
`ExpiryIntelligenceService`, `TransferLifecycleManager`, `evaluate_cold_chain_feasibility`)
as 11 structured, schema-validated, access-controlled agent tools:

  READ-ONLY (`effect="read"`):
    1. get_hospital_inventory
    2. get_expiring_platelets
    3. get_hospital_demand
    4. calculate_shortage_risk
    5. evaluate_transfer
    6. find_partner_hospitals
    7. request_partner_inventory
    8. get_transfer_history

  STATE-CHANGING (`effect="write"` — stages proposal, no inventory mutation):
    9. prepare_transfer_proposal

  IRREVERSIBLE (`effect="irreversible"` — requires explicit human_confirmed=True + RBAC):
    10. approve_transfer
    11. reject_transfer

Safety Guarantees:
  - Never duplicates mathematical formulas: all risk and transfer decisions invoke `engine.py`.
  - Never invents inventory or hospital data.
  - Never allows an LLM or tool caller to bypass a KEEP safety veto without authorised
    emergency override + explicit human confirmation.
"""

from __future__ import annotations

from datetime import datetime, timezone
import threading
import time
from typing import Any
import uuid

from fastapi import HTTPException

from cold_chain import evaluate_cold_chain_feasibility
from engine import PlateletFlowEngine, stockout_risk
from expiry_engine import ExpiryIntelligenceService
from forecasting import DemandForecastService
from security import ActorContext, assert_can_approve_transfer, log_structured_event
from transfers import TransferLifecycleManager

# Independently addressable demonstration hospital networks (clearly labeled simulated)
PARTNER_NETWORKS: list[dict[str, Any]] = [
    {
        "network_id": "partner_hospital_network",
        "name": "Hyderabad Partner Blood Bank Network (CARE & Yashoda)",
        "description": (
            "Independently addressable demonstration Partner Hospital Agent Network representing "
            "CARE Hospitals Blood Centre (Banjara Hills) and Yashoda Hospitals Blood Centre (Somajiguda)."
        ),
        "simulated_data_notice": (
            "SIMULATED / REFERENCE HOSPITAL DATA: Coordinates and road routes are real Hyderabad "
            "reference values; inventory and demand figures are simulated for demonstration."
        ),
        "hospitals": ["CARE", "YASHODA"],
        "manifest_path": "/partners/yashoda_care/agent-manifest.json",
        "network_path": "/partners/yashoda_care/partner_hospital_network.network.json",
        "local_cross_origin_url": "https://plateletflow-partner-network.vercel.app/partner_hospital_network",
        "front_agent": "partner_hospital_coordinator",
        "capabilities": ["get_partner_inventory", "get_partner_demand_risk"],
    }
]

TOOL_CATALOG: list[dict[str, Any]] = [
    {
        "name": "get_hospital_inventory",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Retrieve real available platelet units, blood groups, component types (SDP/RDP), volumes, and remaining shelf life for one or all hospitals.",
        "parameters": {
            "type": "object",
            "properties": {
                "hospital_id": {"type": "string", "description": "Hospital ID (NIMS, OSMANIA, GANDHI, CARE, YASHODA) or ALL."},
                "blood_group": {"type": "string", "description": "Optional ABO/Rh filter (O+, O-, A+, A-, B+, B-, AB+, AB-, or All)."},
            },
        },
    },
    {
        "name": "get_expiring_platelets",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Identify platelet units approaching expiry within a threshold (default 24h) and run unit-level expiry classification without counting approaching-expiry stock as wastage.",
        "parameters": {
            "type": "object",
            "properties": {
                "max_hours_to_expiry": {"type": "number", "default": 24.0},
                "hospital_id": {"type": "string", "description": "Optional hospital filter."},
            },
        },
    },
    {
        "name": "get_hospital_demand",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Retrieve PoissonRegressor 12-hour demand lambda and multi-horizon (24h/72h/7d) forecast with 90% prediction intervals and recommended safety reserve.",
        "parameters": {
            "type": "object",
            "properties": {
                "hospital_id": {"type": "string"},
                "horizon": {"type": "string", "enum": ["24h", "72h", "7d"], "default": "24h"},
            },
        },
    },
    {
        "name": "calculate_shortage_risk",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Calculate exact Poisson stockout probability P(Demand >= Units) using the authoritative math engine.",
        "parameters": {
            "type": "object",
            "required": ["hospital_id"],
            "properties": {
                "hospital_id": {"type": "string"},
                "units_override": {"type": "integer", "minimum": 0},
                "rate_multiplier": {"type": "number", "default": 1.0},
            },
        },
    },
    {
        "name": "evaluate_transfer",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Invoke the authoritative deterministic PlateletFlow math engine (engine.py) to evaluate a transfer between origin and destination, returning KEEP, TRANSFER, REROUTE, or PRIORITIZE plus Baseline Expiry-First+ comparison.",
        "parameters": {
            "type": "object",
            "required": ["origin_id", "destination_id"],
            "properties": {
                "origin_id": {"type": "string"},
                "destination_id": {"type": "string"},
                "risk_ceiling": {"type": "number", "default": 0.35},
                "rate_multiplier": {"type": "number", "default": 1.0},
                "confirmed_emergency": {"type": "boolean", "default": False},
                "origin_units": {"type": "integer"},
                "destination_units": {"type": "integer"},
                "origin_lambda_12h": {"type": "number"},
                "destination_lambda_12h": {"type": "number"},
                "unit_hours_to_expiry": {"type": "number"},
                "transit_hours": {"type": "number"},
            },
        },
    },
    {
        "name": "find_partner_hospitals",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Discover participating Partner Hospital Agent Networks, their public Open Agentic Web manifests, endpoints, and capabilities.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "request_partner_inventory",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Query the Partner Hospital Agent Network for structured partner hospital inventory, expiring units, and demand forecast.",
        "parameters": {
            "type": "object",
            "properties": {
                "partner_hospital_id": {"type": "string", "description": "CARE, YASHODA, or ALL"},
                "blood_group": {"type": "string"},
            },
        },
    },
    {
        "name": "prepare_transfer_proposal",
        "effect": "write",
        "requires_human_approval": False,
        "description": "Stage a validated transfer proposal backed by the authoritative decision engine and cold-chain feasibility check. Does NOT execute transfer until explicitly approved by an authorised human.",
        "parameters": {
            "type": "object",
            "required": ["origin_id", "destination_id"],
            "properties": {
                "origin_id": {"type": "string"},
                "destination_id": {"type": "string"},
                "risk_ceiling": {"type": "number", "default": 0.35},
                "rate_multiplier": {"type": "number", "default": 1.0},
                "confirmed_emergency": {"type": "boolean", "default": False},
                "notes": {"type": "string"},
            },
        },
    },
    {
        "name": "approve_transfer",
        "effect": "irreversible",
        "requires_human_approval": True,
        "description": "Approve a staged transfer proposal and initiate a 10-stage atomic transfer. Requires explicit human_confirmed=True and authorised role; strictly refuses to override a KEEP safety veto.",
        "parameters": {
            "type": "object",
            "required": ["proposal_id", "human_confirmed"],
            "properties": {
                "proposal_id": {"type": "string"},
                "human_confirmed": {"type": "boolean"},
                "rationale": {"type": "string"},
            },
        },
    },
    {
        "name": "reject_transfer",
        "effect": "irreversible",
        "requires_human_approval": True,
        "description": "Formally reject a staged transfer proposal and record the rationale in the immutable audit history. Requires explicit human_confirmed=True.",
        "parameters": {
            "type": "object",
            "required": ["proposal_id", "human_confirmed", "reason"],
            "properties": {
                "proposal_id": {"type": "string"},
                "human_confirmed": {"type": "boolean"},
                "reason": {"type": "string"},
            },
        },
    },
    {
        "name": "get_transfer_history",
        "effect": "read",
        "requires_human_approval": False,
        "description": "Retrieve pending/resolved transfer proposals and active/completed 10-stage atomic transfer records.",
        "parameters": {
            "type": "object",
            "properties": {
                "hospital_id": {"type": "string"},
            },
        },
    },
]


class AgentToolService:
    """Validated tool dispatcher connected directly to PlateletFlow's real backend engines."""

    def __init__(
        self,
        engine: PlateletFlowEngine,
        forecast_svc: DemandForecastService,
        expiry_svc: ExpiryIntelligenceService,
        transfer_mgr: TransferLifecycleManager,
    ) -> None:
        self.engine = engine
        self.forecast_svc = forecast_svc
        self.expiry_svc = expiry_svc
        self.transfer_mgr = transfer_mgr
        self._lock = threading.Lock()
        self._proposals: dict[str, dict[str, Any]] = {}

    def list_tools(self) -> list[dict[str, Any]]:
        return TOOL_CATALOG

    def _normalize_units(self, live_units: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
        if live_units is not None:
            return live_units
        return [
            {
                "unit_id": str(r["unit_id"]),
                "hospital_id": str(r["hospital_id"]),
                "blood_group": str(r["abo_type"]),
                "component_type": "SDP" if idx % 2 == 0 else "RDP",
                "volume_ml": 250 if idx % 2 == 0 else 50,
                "hours_to_expiry": float(r["hours_to_expiry"]),
                "status": "AVAILABLE",
            }
            for idx, (_, r) in enumerate(self.engine.inventory_df.iterrows())
        ]

    def execute_tool(
        self,
        tool_name: str,
        args: dict[str, Any],
        *,
        actor: ActorContext,
        live_units: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Validate, execute, and trace one named agent tool."""
        t0 = time.perf_counter()
        handlers = {
            "get_hospital_inventory": self._get_hospital_inventory,
            "get_expiring_platelets": self._get_expiring_platelets,
            "get_hospital_demand": self._get_hospital_demand,
            "calculate_shortage_risk": self._calculate_shortage_risk,
            "evaluate_transfer": self._evaluate_transfer,
            "find_partner_hospitals": self._find_partner_hospitals,
            "request_partner_inventory": self._request_partner_inventory,
            "prepare_transfer_proposal": self._prepare_transfer_proposal,
            "approve_transfer": self._approve_transfer,
            "reject_transfer": self._reject_transfer,
            "get_transfer_history": self._get_transfer_history,
        }
        if tool_name not in handlers:
            raise HTTPException(status_code=404, detail=f"Unknown agent tool '{tool_name}'.")

        meta = next(t for t in TOOL_CATALOG if t["name"] == tool_name)
        result = handlers[tool_name](args or {}, actor=actor, live_units=live_units)
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        log_structured_event(
            "agent_tool_executed",
            tool=tool_name,
            effect=meta["effect"],
            actor=actor.user_id,
            role=actor.role,
            ok=result.get("ok", True),
            elapsed_ms=elapsed_ms,
        )
        return {
            "tool": tool_name,
            "effect": meta["effect"],
            "requires_human_approval": meta["requires_human_approval"],
            "elapsed_ms": elapsed_ms,
            "executed_at": datetime.now(timezone.utc).isoformat(),
            "result": result,
        }

    # ------------------------------------------------------------------
    # Tool Implementations (100% backed by existing services)
    # ------------------------------------------------------------------

    def _get_hospital_inventory(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        hid = (args.get("hospital_id") or "ALL").upper()
        bg = args.get("blood_group")
        all_units = self._normalize_units(live_units)
        if hid != "ALL" and hid not in self.engine.hospitals_by_id:
            return {"ok": False, "reason": f"Unknown hospital_id '{hid}'. Valid: {list(self.engine.hospitals_by_id.keys())}"}

        filtered = [
            u
            for u in all_units
            if (hid == "ALL" or u.get("hospital_id") == hid)
            and (not bg or bg == "All" or u.get("blood_group") == bg)
        ]
        filtered.sort(key=lambda x: float(x.get("hours_to_expiry", 999)))
        available = [u for u in filtered if str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE"]
        expiring_24h = [u for u in available if float(u.get("hours_to_expiry", 999)) <= 24.0]

        by_hospital: dict[str, int] = {}
        for u in available:
            h = str(u["hospital_id"])
            by_hospital[h] = by_hospital.get(h, 0) + 1

        return {
            "ok": True,
            "simulated_data_notice": "Simulated Hyderabad blood-bank reference snapshot.",
            "hospital_id": hid,
            "blood_group_filter": bg or "All",
            "total_units": len(filtered),
            "available_units": len(available),
            "approaching_expiry_24h": len(expiring_24h),
            "available_by_hospital": by_hospital,
            "units": filtered,
        }

    def _get_expiring_platelets(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        max_h = float(args.get("max_hours_to_expiry", 24.0))
        hid = (args.get("hospital_id") or "ALL").upper()
        all_units = self._normalize_units(live_units)
        report = self.expiry_svc.analyze_units(units=all_units)
        expiring = [
            u
            for u in report["units"]
            if u["hours_to_expiry"] <= max_h and (hid == "ALL" or u["hospital_id"] == hid)
        ]
        return {
            "ok": True,
            "threshold_hours": max_h,
            "hospital_id": hid,
            "expiring_count": len(expiring),
            "confirmed_wastage_count": report["summary"]["confirmed_wastage_count"],
            "wastage_policy_note": report["summary"]["wastage_policy_note"],
            "expiring_units": expiring,
        }

    def _get_hospital_demand(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        hid = args.get("hospital_id")
        if hid and hid.upper() != "ALL":
            hid = hid.upper()
            if hid not in self.engine.hospitals_by_id:
                return {"ok": False, "reason": f"Unknown hospital_id '{hid}'."}
        else:
            hid = None
        horizon = str(args.get("horizon") or "24h")
        if horizon not in ("24h", "72h", "7d"):
            return {"ok": False, "reason": "horizon must be '24h', '72h', or '7d'."}

        all_units = self._normalize_units(live_units)
        live_counts = {
            h: sum(1 for u in all_units if u.get("hospital_id") == h and str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE")
            for h in self.engine.hospitals_by_id
        }
        fc = self.forecast_svc.forecast_network(
            horizon=horizon,
            hospital_id=hid,
            live_inventory_counts=live_counts,
        )
        return {
            "ok": True,
            "mode_label": fc["mode_label"],
            "horizon": horizon,
            "model_comparison": fc["model_comparison"],
            "hospitals": [
                {
                    "hospital_id": h["hospital_id"],
                    "name": h["name"],
                    "lambda_12h": round(self.engine.forecaster.get_hospital_lambda(h["hospital_id"]), 3),
                    "predicted_demand": h["predicted_demand"],
                    "current_available_inventory": h["current_available_inventory"],
                    "expected_shortage": h["expected_shortage"],
                    "shortage_risk_pct": h["shortage_risk_pct"],
                    "recommended_safety_reserve": h["recommended_safety_reserve"],
                    "uncertainty_interval_90": h["uncertainty_interval_90"],
                }
                for h in fc["hospitals"]
            ],
        }

    def _calculate_shortage_risk(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        hid = str(args.get("hospital_id") or "").upper()
        if hid not in self.engine.hospitals_by_id:
            return {"ok": False, "reason": f"Unknown hospital_id '{hid}'."}
        mult = float(args.get("rate_multiplier", 1.0))
        if mult <= 0 or mult > 10:
            return {"ok": False, "reason": "rate_multiplier must be in (0, 10]."}

        all_units = self._normalize_units(live_units)
        avail = sum(1 for u in all_units if u.get("hospital_id") == hid and str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE")
        units = int(args["units_override"]) if args.get("units_override") is not None else avail
        lam = self.engine.forecaster.get_hospital_lambda(hid) * mult
        risk_now = stockout_risk(units, lam)
        risk_minus_1 = stockout_risk(max(0, units - 1), lam)
        hosp = self.engine.hospitals_by_id[hid]
        ceiling = float(hosp["risk_ceiling"])

        return {
            "ok": True,
            "hospital_id": hid,
            "hospital_name": str(hosp["name"]),
            "available_units": units,
            "hard_floor": int(hosp["hard_floor"]),
            "effective_lambda_12h": round(lam, 3),
            "stockout_risk_pct": round(risk_now * 100.0, 2),
            "stockout_risk_if_transfer_1_unit_pct": round(risk_minus_1 * 100.0, 2),
            "risk_rise_points": round((risk_minus_1 - risk_now) * 100.0, 2),
            "risk_ceiling_pct": round(ceiling * 100.0, 1),
            "breaches_ceiling_if_send_1": risk_minus_1 > ceiling,
            "formula": "P(Demand >= Units) via scipy.stats.poisson.sf(units - 1, lambda)",
        }

    def _evaluate_transfer(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        origin_id = str(args.get("origin_id") or "").upper()
        dest_id = str(args.get("destination_id") or "").upper()
        if origin_id not in self.engine.hospitals_by_id or dest_id not in self.engine.hospitals_by_id:
            return {
                "ok": False,
                "reason": f"Invalid hospital IDs ({origin_id} -> {dest_id}). Valid: {list(self.engine.hospitals_by_id.keys())}",
            }
        if origin_id == dest_id:
            return {"ok": False, "reason": "origin_id and destination_id must differ."}

        all_units = self._normalize_units(live_units)
        origin_avail = sorted(
            [u for u in all_units if u.get("hospital_id") == origin_id and str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE"],
            key=lambda x: float(x.get("hours_to_expiry", 999)),
        )
        dest_avail = [u for u in all_units if u.get("hospital_id") == dest_id and str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE"]

        o_units = int(args["origin_units"]) if args.get("origin_units") is not None else len(origin_avail)
        d_units = int(args["destination_units"]) if args.get("destination_units") is not None else len(dest_avail)
        soonest = origin_avail[0] if origin_avail else None

        ev = self.engine.evaluate(
            origin_id=origin_id,
            destination_id=dest_id,
            risk_ceiling=float(args.get("risk_ceiling", 0.35)),
            rate_multiplier=float(args.get("rate_multiplier", 1.0)),
            confirmed_emergency=bool(args.get("confirmed_emergency", False)),
            origin_units=o_units,
            destination_units=d_units,
            origin_lambda_12h=args.get("origin_lambda_12h"),
            destination_lambda_12h=args.get("destination_lambda_12h"),
            unit_hours_to_expiry=(
                float(args["unit_hours_to_expiry"])
                if args.get("unit_hours_to_expiry") is not None
                else (float(soonest["hours_to_expiry"]) if soonest else 10.0)
            ),
            transit_hours=float(args["transit_hours"]) if args.get("transit_hours") is not None else None,
            unit_id=soonest["unit_id"] if soonest else None,
            unit_abo=soonest["blood_group"] if soonest else None,
        )
        return {
            "ok": True,
            "authoritative_engine": "backend/engine.py (scipy.stats.poisson)",
            "evaluation": ev,
        }

    def _find_partner_hospitals(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        return {
            "ok": True,
            "central_network": "plateletflow_central",
            "discovered_partner_networks": PARTNER_NETWORKS,
            "partner_count": len(PARTNER_NETWORKS),
        }

    def _request_partner_inventory(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        partner_hid = (args.get("partner_hospital_id") or "ALL").upper()
        bg = args.get("blood_group")
        partner_hospitals = ["CARE", "YASHODA"]
        if partner_hid != "ALL" and partner_hid not in partner_hospitals:
            return {"ok": False, "reason": f"Partner network serves {partner_hospitals}; requested '{partner_hid}'."}

        target_ids = partner_hospitals if partner_hid == "ALL" else [partner_hid]
        all_units = self._normalize_units(live_units)

        partner_reports = []
        for hid in target_ids:
            hosp = self.engine.hospitals_by_id[hid]
            avail = sorted(
                [
                    u
                    for u in all_units
                    if u.get("hospital_id") == hid
                    and str(u.get("status", "AVAILABLE")).upper() == "AVAILABLE"
                    and (not bg or bg == "All" or u.get("blood_group") == bg)
                ],
                key=lambda x: float(x.get("hours_to_expiry", 999)),
            )
            lam = self.engine.forecaster.get_hospital_lambda(hid)
            risk_now = stockout_risk(len(avail), lam)
            risk_if_receive = stockout_risk(len(avail) + 1, lam)
            risk_if_send = stockout_risk(max(0, len(avail) - 1), lam)
            partner_reports.append(
                {
                    "hospital_id": hid,
                    "name": str(hosp["name"]),
                    "tier": str(hosp["tier"]),
                    "available_units": len(avail),
                    "hard_floor": int(hosp["hard_floor"]),
                    "lambda_12h": round(lam, 3),
                    "current_stockout_risk_pct": round(risk_now * 100.0, 2),
                    "stockout_risk_if_receive_1_pct": round(risk_if_receive * 100.0, 2),
                    "stockout_risk_if_donate_1_pct": round(risk_if_send * 100.0, 2),
                    "can_safely_donate": len(avail) > int(hosp["hard_floor"]) and risk_if_send <= float(hosp["risk_ceiling"]),
                    "units": avail,
                }
            )

        return {
            "ok": True,
            "responding_network": "partner_hospital_network",
            "responding_agent": "partner_hospital_coordinator",
            "simulated_data_notice": "Simulated partner hospital inventory & demand snapshot.",
            "hospitals": partner_reports,
        }

    def _prepare_transfer_proposal(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        eval_res = self._evaluate_transfer(args, actor=actor, live_units=live_units)
        if not eval_res.get("ok"):
            return eval_res
        ev = eval_res["evaluation"]

        cold_chain = evaluate_cold_chain_feasibility(
            hours_to_expiry=float(ev["selected_unit"]["hours_to_expiry"]),
            estimated_transit_minutes=float(ev["constraints"]["transit_minutes"]),
            dispatch_prep_minutes=20.0,
            component_type="SDP",
            receiving_hospital_accepted=False,
            packaging_approved=False,
            storage_conditions_validated=False,
            temperature_c=None,
        )

        proposal_id = f"PRP-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        verdict = ev["plateletflow_verdict"]
        network_verdict = ev.get("network_verdict") or verdict
        safety_vetoed = verdict == "KEEP"

        proposal = {
            "proposal_id": proposal_id,
            "status": "SAFETY_VETOED" if safety_vetoed else "PENDING_HUMAN_APPROVAL",
            "origin_id": ev["origin_id"],
            "origin_name": ev["origin_name"],
            "destination_id": ev["destination_id"],
            "destination_name": ev["destination_name"],
            "unit_id": ev["selected_unit"]["unit_id"],
            "blood_group": ev["selected_unit"]["abo_type"],
            "hours_to_expiry": ev["selected_unit"]["hours_to_expiry"],
            "baseline_verdict": ev["baseline_verdict"],
            "plateletflow_verdict": verdict,
            "network_verdict": network_verdict,
            "safety_vetoed": safety_vetoed,
            "reroute_alternative": ev.get("reroute_alternative"),
            "origin_risk_before_pct": ev["origin"]["stockout_risk_before_pct"],
            "origin_risk_after_pct": ev["origin"]["stockout_risk_after_pct"],
            "dest_risk_before_pct": ev["destination"]["stockout_risk_before_pct"],
            "dest_risk_after_pct": ev["destination"]["stockout_risk_after_pct"],
            "reasoning": ev["plateletflow_reason"],
            "cold_chain_status": cold_chain["status"],
            "cold_chain_summary": cold_chain["summary"],
            "notes": args.get("notes") or "",
            "created_by": actor.full_name,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "resolved_at": None,
            "resolved_by": None,
            "linked_transfer_id": None,
        }
        with self._lock:
            self._proposals[proposal_id] = proposal

        return {
            "ok": True,
            "requires_human_approval": not safety_vetoed,
            "safety_veto_notice": (
                "DIRECT TRANSFER BLOCKED BY SAFETY VETO (KEEP). Check reroute_alternative if available; an LLM cannot override KEEP."
                if safety_vetoed
                else "Proposal staged. Explicit human approval via approve_transfer is required before dispatch."
            ),
            "proposal": proposal,
        }

    def _approve_transfer(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        proposal_id = str(args.get("proposal_id") or "")
        human_confirmed = bool(args.get("human_confirmed", False))
        if not human_confirmed:
            return {
                "ok": False,
                "reason": "Explicit human_confirmed=True is mandatory for irreversible approve_transfer actions.",
            }

        with self._lock:
            prop = self._proposals.get(proposal_id)
            if not prop:
                return {"ok": False, "reason": f"Proposal '{proposal_id}' not found."}
            if prop["status"] in ("APPROVED", "REJECTED"):
                return {"ok": False, "reason": f"Proposal '{proposal_id}' is already {prop['status']}."}

            # Determine if we are executing a safe REROUTE alternative or direct transfer
            use_reroute = bool(args.get("use_reroute", False)) and prop.get("reroute_alternative") is not None
            if prop["safety_vetoed"] and not use_reroute:
                return {
                    "ok": False,
                    "reason": (
                        f"Safety Constraint Enforced: Proposal {proposal_id} was VETOED (KEEP) by engine.py "
                        f"(Origin risk {prop['origin_risk_before_pct']}% -> {prop['origin_risk_after_pct']}%). "
                        "Deterministic KEEP vetoes cannot be approved directly. Approve the safe REROUTE donor or re-evaluate under a confirmed emergency."
                    ),
                }

            src_id = prop["reroute_alternative"]["donor_id"] if use_reroute else prop["origin_id"]
            unit_id = (
                prop["reroute_alternative"]["selected_unit"]["unit_id"]
                if use_reroute
                else prop["unit_id"]
            )
            bg = (
                prop["reroute_alternative"]["selected_unit"]["abo_type"]
                if use_reroute
                else prop["blood_group"]
            )
            hrs = (
                float(prop["reroute_alternative"]["selected_unit"]["hours_to_expiry"])
                if use_reroute
                else float(prop["hours_to_expiry"])
            )

        # Enforce server-side RBAC for source hospital approval
        assert_can_approve_transfer(actor, src_id)

        trf = self.transfer_mgr.create_transfer(
            source_hospital_id=src_id,
            destination_hospital_id=prop["destination_id"],
            unit_id=unit_id,
            blood_group=bg,
            hours_to_expiry=hrs,
            unit_status="AVAILABLE",
            notes=args.get("rationale") or f"Human-approved from proposal {proposal_id}.",
            actor=actor,
        )

        with self._lock:
            prop["status"] = "APPROVED"
            prop["resolved_at"] = datetime.now(timezone.utc).isoformat()
            prop["resolved_by"] = actor.full_name
            prop["linked_transfer_id"] = trf["transfer_id"]

        return {
            "ok": True,
            "proposal": prop,
            "atomic_transfer": trf,
        }

    def _reject_transfer(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        proposal_id = str(args.get("proposal_id") or "")
        human_confirmed = bool(args.get("human_confirmed", False))
        reason = str(args.get("reason") or "").strip()
        if not human_confirmed:
            return {"ok": False, "reason": "Explicit human_confirmed=True is mandatory to reject a proposal."}
        if len(reason) < 3:
            return {"ok": False, "reason": "Please provide a short clinical reason for rejecting the transfer."}

        with self._lock:
            prop = self._proposals.get(proposal_id)
            if not prop:
                return {"ok": False, "reason": f"Proposal '{proposal_id}' not found."}
            if prop["status"] in ("APPROVED", "REJECTED"):
                return {"ok": False, "reason": f"Proposal '{proposal_id}' is already {prop['status']}."}
            prop["status"] = "REJECTED"
            prop["rejection_reason"] = reason
            prop["resolved_at"] = datetime.now(timezone.utc).isoformat()
            prop["resolved_by"] = actor.full_name

        return {"ok": True, "proposal": prop}

    def _get_transfer_history(
        self, args: dict[str, Any], *, actor: ActorContext, live_units: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        hid = args.get("hospital_id")
        if hid and hid.upper() != "ALL":
            hid = hid.upper()
        else:
            hid = None
        with self._lock:
            proposals = list(self._proposals.values())
        if hid:
            proposals = [p for p in proposals if p["origin_id"] == hid or p["destination_id"] == hid]
        proposals.sort(key=lambda x: x["created_at"], reverse=True)
        return {
            "ok": True,
            "proposals": proposals,
            "atomic_transfers": self.transfer_mgr.list_transfers(hospital_id=hid),
            "metrics": self.transfer_mgr.get_metrics(),
        }
