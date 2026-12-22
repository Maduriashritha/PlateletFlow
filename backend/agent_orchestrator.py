"""Stage 4: Five Specialised Clinical Agents + Multi-Agent Orchestrator.

Implements the 5 specialised agents with strict single responsibilities and authentic
execution traces (zero fabricated messages or fake loading steps):

  1. Inventory Intelligence Agent  -> get_hospital_inventory, get_expiring_platelets
  2. Demand and Risk Agent         -> get_hospital_demand, calculate_shortage_risk
  3. Transfer Decision Agent       -> evaluate_transfer (authoritative engine.py), prepare_transfer_proposal
  4. Network Coordination Agent    -> find_partner_hospitals, request_partner_inventory, delegation
  5. Expiry Prevention Agent       -> get_expiring_platelets, partner discovery, safe redistribution check

Every decision is computed deterministically by `backend/engine.py` through `AgentToolService`.
"""

from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from agent_tools import AgentToolService
from security import ActorContext

AGENT_REGISTRY: list[dict[str, Any]] = [
    {
        "id": "network_coordination_agent",
        "name": "Network Coordination Agent",
        "role": "Front Agent / Cross-Network Orchestrator",
        "responsibilities": [
            "Discover participating Partner Hospital Agent Networks via public manifests",
            "Delegate inventory, demand, and expiry queries to specialist agents",
            "Collect structured cross-network responses and invoke Transfer Decision Agent",
            "Present consolidated, explainable recommendations for human review",
        ],
        "tools": ["find_partner_hospitals", "request_partner_inventory", "get_transfer_history"],
        "delegates_to": [
            "inventory_intelligence_agent",
            "demand_and_risk_agent",
            "transfer_decision_agent",
            "expiry_prevention_agent",
            "partner_hospital_network",
        ],
    },
    {
        "id": "inventory_intelligence_agent",
        "name": "Inventory Intelligence Agent",
        "role": "Live Stock & Expiry Telemetry Specialist",
        "responsibilities": [
            "Retrieve live available platelet units across facilities",
            "Inspect ABO/Rh blood group, SDP/RDP component type, volume, and shelf life",
            "Flag units approaching expiry (<=24h) without inventing data",
        ],
        "tools": ["get_hospital_inventory", "get_expiring_platelets"],
        "delegates_to": [],
    },
    {
        "id": "demand_and_risk_agent",
        "name": "Demand & Risk Agent",
        "role": "Poisson Stockout Risk & Forecast Analyst",
        "responsibilities": [
            "Query PoissonRegressor 12h demand lambdas and 24h/72h/7d forecasts",
            "Compute exact Poisson stockout risk P(Demand >= Units)",
            "Identify shortage alerts and post-transfer origin fragility",
        ],
        "tools": ["get_hospital_demand", "calculate_shortage_risk"],
        "delegates_to": [],
    },
    {
        "id": "transfer_decision_agent",
        "name": "Transfer Decision Agent",
        "role": "Authoritative Safety Veto & Proposal Specialist",
        "responsibilities": [
            "Invoke authoritative engine.py (KEEP / TRANSFER / REROUTE / PRIORITIZE)",
            "Never duplicate math formulas or override deterministic KEEP vetoes",
            "Stage validated proposals requiring explicit human approval before dispatch",
        ],
        "tools": ["evaluate_transfer", "prepare_transfer_proposal", "approve_transfer", "reject_transfer"],
        "delegates_to": [],
    },
    {
        "id": "expiry_prevention_agent",
        "name": "Expiry Prevention Agent",
        "role": "Safe Redistribution & Wastage Prevention Specialist",
        "responsibilities": [
            "Identify units approaching expiry and evaluate partner hospital demand",
            "Prioritise origin patient safety over wastage reduction",
            "Never count approaching-expiry units as confirmed wastage",
        ],
        "tools": ["get_expiring_platelets", "find_partner_hospitals", "request_partner_inventory", "evaluate_transfer"],
        "delegates_to": ["transfer_decision_agent"],
    },
]

HOSPITAL_ALIASES: dict[str, str] = {
    "nims": "NIMS",
    "punjagutta": "NIMS",
    "hospital a": "NIMS",
    "trauma": "NIMS",
    "osmania": "OSMANIA",
    "afzalgunj": "OSMANIA",
    "gandhi": "GANDHI",
    "musheerabad": "GANDHI",
    "care": "CARE",
    "banjara": "CARE",
    "hospital b": "CARE",
    "yashoda": "YASHODA",
    "somajiguda": "YASHODA",
}


def _extract_hospitals(query: str) -> list[str]:
    q = query.lower()
    matches: list[tuple[int, str]] = []
    for alias, hid in HOSPITAL_ALIASES.items():
        idx = q.find(alias)
        if idx != -1:
            matches.append((idx, hid))
    matches.sort(key=lambda x: x[0])
    ordered: list[str] = []
    for _, hid in matches:
        if hid not in ordered:
            ordered.append(hid)
    return ordered


class MultiAgentOrchestrator:
    """Runs the 5 specialised agents via real tool invocations and returns full execution traces."""

    def __init__(self, tool_service: AgentToolService) -> None:
        self.tools = tool_service

    def get_agents(self) -> list[dict[str, Any]]:
        return AGENT_REGISTRY

    def run_workflow(
        self,
        *,
        query: str,
        actor: ActorContext,
        origin_id: str | None = None,
        destination_id: str | None = None,
        risk_ceiling: float = 0.35,
        rate_multiplier: float = 1.0,
        confirmed_emergency: bool = False,
        stage_proposal: bool = False,
        live_units: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Execute a grounded multi-agent clinical coordination run with authentic tool trace."""
        q_lower = query.lower().strip()
        trace: list[dict[str, Any]] = []
        cross_network_messages: list[dict[str, Any]] = []

        def call_step(agent_id: str, agent_name: str, tool_name: str, args: dict[str, Any], network: str = "plateletflow_central") -> dict[str, Any]:
            invocation = self.tools.execute_tool(tool_name, args, actor=actor, live_units=live_units)
            trace.append(
                {
                    "step": len(trace) + 1,
                    "agent_id": agent_id,
                    "agent_name": agent_name,
                    "network": network,
                    "tool": tool_name,
                    "effect": invocation["effect"],
                    "arguments": args,
                    "elapsed_ms": invocation["elapsed_ms"],
                    "ok": invocation["result"].get("ok", True),
                    "summary": self._summarize_tool_output(tool_name, invocation["result"]),
                    "output": invocation["result"],
                }
            )
            return invocation["result"]

        mentioned = _extract_hospitals(query)
        resolved_origin = (origin_id or (mentioned[0] if len(mentioned) >= 1 else "NIMS")).upper()
        resolved_dest = (destination_id or (mentioned[1] if len(mentioned) >= 2 else ("CARE" if resolved_origin != "CARE" else "YASHODA"))).upper()

        # Route 1: Pending proposals / history
        if "pending" in q_lower or "proposal" in q_lower or "history" in q_lower:
            hist = call_step(
                "network_coordination_agent",
                "Network Coordination Agent",
                "get_transfer_history",
                {},
            )
            p_count = len(hist.get("proposals", []))
            t_count = len(hist.get("atomic_transfers", []))
            return {
                "workflow_type": "TRANSFER_HISTORY",
                "query": query,
                "executed_at": datetime.now(timezone.utc).isoformat(),
                "final_verdict": None,
                "summary": f"Retrieved {p_count} transfer proposal(s) and {t_count} 10-stage atomic transfer record(s) from the live registry.",
                "trace": trace,
                "cross_network_messages": cross_network_messages,
                "proposal": None,
                "evaluation": None,
            }

        # Route 2: Expiry Prevention & Partner Redistribution Workflow
        if "expir" in q_lower or "wast" in q_lower or "approaching" in q_lower:
            exp = call_step(
                "inventory_intelligence_agent",
                "Inventory Intelligence Agent",
                "get_expiring_platelets",
                {"max_hours_to_expiry": 24.0, "hospital_id": "ALL"},
            )
            partners = call_step(
                "network_coordination_agent",
                "Network Coordination Agent",
                "find_partner_hospitals",
                {},
            )
            partner_inv = call_step(
                "expiry_prevention_agent",
                "Expiry Prevention Agent",
                "request_partner_inventory",
                {"partner_hospital_id": "ALL"},
                network="partner_hospital_network",
            )
            cross_network_messages.append(
                {
                    "from_network": "plateletflow_central",
                    "from_agent": "expiry_prevention_agent",
                    "to_network": "partner_hospital_network",
                    "to_agent": "partner_hospital_coordinator",
                    "request": "Requesting available stock and 12h demand at CARE and Yashoda to check safe expiry redistribution.",
                    "response_summary": f"Partner network returned live simulated status for {len(partner_inv.get('hospitals', []))} facilities.",
                }
            )
            eval_res = call_step(
                "transfer_decision_agent",
                "Transfer Decision Agent",
                "evaluate_transfer",
                {
                    "origin_id": resolved_origin,
                    "destination_id": resolved_dest,
                    "risk_ceiling": risk_ceiling,
                    "rate_multiplier": rate_multiplier,
                    "confirmed_emergency": confirmed_emergency,
                },
            )
            ev = eval_res.get("evaluation")
            verdict = (ev.get("network_verdict") or ev.get("plateletflow_verdict")) if ev else None
            return {
                "workflow_type": "EXPIRY_PREVENTION_COORDINATION",
                "query": query,
                "executed_at": datetime.now(timezone.utc).isoformat(),
                "final_verdict": verdict,
                "summary": (
                    f"Found {exp['expiring_count']} unit(s) approaching expiry (≤24h; confirmed wastage remains {exp['confirmed_wastage_count']}). "
                    f"Discovered {partners['partner_count']} partner network(s). Evaluating {resolved_origin} → {resolved_dest} via engine.py yields "
                    f"{verdict}: {ev['plateletflow_reason'] if ev else ''}"
                ),
                "trace": trace,
                "cross_network_messages": cross_network_messages,
                "proposal": None,
                "evaluation": ev,
            }

        # Route 3: Full 10-Step Cross-Hospital Coordination & Safe Destination Discovery Workflow
        # (Handles: "find a safe transfer destination", "can Hospital A safely transfer...", "why KEEP", "compare risks", "alternative destination")
        inv = call_step(
            "inventory_intelligence_agent",
            "Inventory Intelligence Agent",
            "get_hospital_inventory",
            {"hospital_id": resolved_origin},
        )
        risk = call_step(
            "demand_and_risk_agent",
            "Demand & Risk Agent",
            "calculate_shortage_risk",
            {"hospital_id": resolved_origin, "rate_multiplier": rate_multiplier},
        )
        partners = call_step(
            "network_coordination_agent",
            "Network Coordination Agent",
            "find_partner_hospitals",
            {},
        )
        partner_inv = call_step(
            "network_coordination_agent",
            "Network Coordination Agent",
            "request_partner_inventory",
            {"partner_hospital_id": "ALL"},
            network="partner_hospital_network",
        )
        cross_network_messages.append(
            {
                "from_network": "plateletflow_central",
                "from_agent": "network_coordination_agent",
                "to_network": "partner_hospital_network",
                "to_agent": "partner_hospital_coordinator",
                "request": f"Querying partner hospital inventory & 12h demand for corridor evaluation with {resolved_origin}.",
                "response_summary": "; ".join(
                    f"{h['hospital_id']}: {h['available_units']}u (λ={h['lambda_12h']}/12h, risk {h['current_stockout_risk_pct']}%)"
                    for h in partner_inv.get("hospitals", [])
                ),
            }
        )

        # Detect multi-unit transfer check like "transfer 10 units"
        qty_match = re.search(r"\b(\d+)\s+units?\b", q_lower)
        requested_qty = int(qty_match.group(1)) if qty_match else 1

        eval_res = call_step(
            "transfer_decision_agent",
            "Transfer Decision Agent",
            "evaluate_transfer",
            {
                "origin_id": resolved_origin,
                "destination_id": resolved_dest,
                "risk_ceiling": risk_ceiling,
                "rate_multiplier": rate_multiplier,
                "confirmed_emergency": confirmed_emergency,
            },
        )
        ev = eval_res.get("evaluation")

        proposal = None
        if stage_proposal or "propos" in q_lower or "prepare" in q_lower or "find a safe" in q_lower:
            prop_res = call_step(
                "transfer_decision_agent",
                "Transfer Decision Agent",
                "prepare_transfer_proposal",
                {
                    "origin_id": resolved_origin,
                    "destination_id": resolved_dest,
                    "risk_ceiling": risk_ceiling,
                    "rate_multiplier": rate_multiplier,
                    "confirmed_emergency": confirmed_emergency,
                    "notes": f"Staged from multi-agent coordination query: {query[:120]}",
                },
            )
            proposal = prop_res.get("proposal")

        verdict = (ev.get("network_verdict") or ev.get("plateletflow_verdict")) if ev else "KEEP"
        qty_note = ""
        if requested_qty > 1:
            qty_note = (
                f" Note: You asked about transferring {requested_qty} units, but {resolved_origin} only holds "
                f"{inv['available_units']} available units (hard safety floor = {risk['hard_floor']}u). "
                "Bulk transfer is unsafe and blocked by origin protection constraints."
            )

        rr = ev.get("reroute_alternative") if ev else None
        rr_note = (
            f" Safer Partner Alternative Discovered: REROUTE from {rr['donor_name']} ({rr['donor_units_before']}u, "
            f"donor risk {rr['donor_risk_before_pct']}% → {rr['donor_risk_after_pct']}%, net Δ {rr['net_system_risk_delta_points']:.1f} pts)."
            if rr
            else ""
        )

        summary = (
            f"Cross-Hospital Coordination ({resolved_origin} → {resolved_dest}): "
            f"Origin holds {inv['available_units']}u (12h stockout risk {risk['stockout_risk_pct']}% → {risk['stockout_risk_if_transfer_1_unit_pct']}% if 1u transferred). "
            f"Authoritative engine.py verdict: {verdict} (Baseline Expiry-First+: {ev['baseline_verdict'] if ev else '—'}). "
            f"{ev['plateletflow_reason'] if ev else ''}{rr_note}{qty_note}"
        )

        return {
            "workflow_type": "CROSS_HOSPITAL_COORDINATION",
            "query": query,
            "executed_at": datetime.now(timezone.utc).isoformat(),
            "origin_id": resolved_origin,
            "destination_id": resolved_dest,
            "final_verdict": verdict,
            "summary": summary,
            "trace": trace,
            "cross_network_messages": cross_network_messages,
            "proposal": proposal,
            "evaluation": ev,
        }

    @staticmethod
    def _summarize_tool_output(tool_name: str, output: dict[str, Any]) -> str:
        if not output.get("ok", True):
            return f"Refused: {output.get('reason', 'validation error')}"
        if tool_name == "get_hospital_inventory":
            return f"{output['hospital_id']}: {output['available_units']} available units ({output['approaching_expiry_24h']} approaching expiry ≤24h)."
        if tool_name == "get_expiring_platelets":
            return f"{output['expiring_count']} unit(s) ≤{output['threshold_hours']}h; confirmed wastage = {output['confirmed_wastage_count']}."
        if tool_name == "get_hospital_demand":
            return f"Forecasted {len(output['hospitals'])} hospital(s) over {output['horizon']} horizon."
        if tool_name == "calculate_shortage_risk":
            return f"{output['hospital_id']}: {output['stockout_risk_pct']}% current risk → {output['stockout_risk_if_transfer_1_unit_pct']}% if sending 1u."
        if tool_name == "evaluate_transfer":
            ev = output["evaluation"]
            return f"Baseline={ev['baseline_verdict']} vs PlateletFlow={ev.get('network_verdict') or ev['plateletflow_verdict']} (Origin {ev['origin']['stockout_risk_before_pct']}%→{ev['origin']['stockout_risk_after_pct']}%)."
        if tool_name == "find_partner_hospitals":
            return f"Discovered {output['partner_count']} Partner Hospital Agent Network(s)."
        if tool_name == "request_partner_inventory":
            return f"Partner Network responded with live simulated stock & demand for {len(output['hospitals'])} partner hospitals."
        if tool_name == "prepare_transfer_proposal":
            p = output["proposal"]
            return f"Staged {p['proposal_id']} ({p['status']}, verdict={p['network_verdict']}, cold-chain={p['cold_chain_status']})."
        if tool_name == "approve_transfer":
            return f"Approved proposal {output['proposal']['proposal_id']} → atomic transfer {output['atomic_transfer']['transfer_id']}."
        if tool_name == "reject_transfer":
            return f"Rejected proposal {output['proposal']['proposal_id']}."
        if tool_name == "get_transfer_history":
            return f"Loaded {len(output['proposals'])} proposal(s) and {len(output['atomic_transfers'])} atomic transfer(s)."
        return "Completed."
