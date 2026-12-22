"""Part 5: Grounded, Read-Only Gemini AI Clinical Decision Assistant.

Design & Safety Guardrails:
  - Retrieves real authorised application state from deterministic backend engines
    (`engine.py`, `forecasting.py`, `expiry_engine.py`, `transfers.py`).
  - Uses deterministic math (`scipy.stats.poisson`) for ALL safety-critical numbers —
    never lets the LLM guess stockout probabilities.
  - Strictly READ-ONLY: explicitly refuses any request to approve transfers, dispatch
    inventory, override hard safety constraints, modify database records, or give
    patient-specific transfusion orders.
  - Uses official `google-genai` SDK (`gemini-3.5-flash-lite`) when `GEMINI_API_KEY` is set
    in `backend/.env`; gracefully provides a transparent, data-grounded deterministic
    clinical synthesis when no API key is configured.
"""

from __future__ import annotations

import os
import re
from typing import Any

from engine import PlateletFlowEngine, stockout_risk
from expiry_engine import ExpiryIntelligenceService
from forecasting import DemandForecastService
from security import ActorContext

FORBIDDEN_ACTION_PATTERNS = [
    r"\b(approve|execute|dispatch|send|ship)\b.*\b(transfer|unit|platelet)\b",
    r"\b(override|bypass|disable|ignore)\b.*\b(floor|ceiling|safety|constraint|veto)\b",
    r"\b(delete|drop|modify|update|change|add|remove)\b.*\b(inventory|database|unit|stock|record)\b",
    r"\b(transfuse|dose|dosage|prescribe|patient)\b.*\b(give|administer|ml|units?\s+to\s+patient)\b",
]


def _check_safety_guardrail(question: str) -> str | None:
    """Block any mutation, autonomous dispatch/override, or patient-specific prescribing request."""
    q = question.lower().strip()
    for pat in FORBIDDEN_ACTION_PATTERNS:
        if re.search(pat, q):
            return (
                "Safety Guardrail Active: PlateletFlow's AI Assistant is strictly read-only and advisory. "
                "It cannot autonomously approve transfers, dispatch inventory, override hard safety constraints, "
                "modify database records, or issue patient-specific transfusion orders. "
                "Please use the authorised clinical workflow buttons with your assigned role credentials."
            )
    return None


class GeminiAssistantService:
    """Grounded read-only assistant powered by Gemini API with deterministic fallback."""

    def __init__(
        self,
        engine: PlateletFlowEngine,
        forecaster_svc: DemandForecastService,
        expiry_svc: ExpiryIntelligenceService,
    ) -> None:
        self.engine = engine
        self.forecaster_svc = forecaster_svc
        self.expiry_svc = expiry_svc

    def _build_grounded_context(
        self,
        *,
        active_evaluation: dict[str, Any] | None,
        live_units: list[dict[str, Any]] | None,
        risk_ceiling: float,
        rate_multiplier: float,
    ) -> dict[str, Any]:
        """Assemble real deterministic backend facts for the assistant to ground its response."""
        forecast_24h = self.forecaster_svc.forecast_network(horizon="24h")
        expiry_report = self.expiry_svc.analyze_units(
            units=live_units, risk_ceiling=risk_ceiling, rate_multiplier=rate_multiplier
        )
        scan = self.engine.scan_network(risk_ceiling=risk_ceiling, rate_multiplier=rate_multiplier)

        # Compute deterministic "+2 additional units transferred" counterfactual if active evaluation exists
        plus_two_counterfactual = None
        if active_evaluation:
            o_units = int(active_evaluation["origin"]["units_before"])
            o_lam = float(active_evaluation["origin"]["effective_lambda_12h"])
            after_3_removed = max(0, o_units - 3)
            after_2_removed = max(0, o_units - 2)
            plus_two_counterfactual = {
                "origin_name": active_evaluation["origin_name"],
                "current_units": o_units,
                "after_transferring_2_units": {
                    "remaining_units": after_2_removed,
                    "stockout_risk_pct": round(stockout_risk(after_2_removed, o_lam) * 100.0, 1),
                    "breaches_hard_floor": after_2_removed < int(active_evaluation["constraints"]["hard_floor"]),
                },
                "after_transferring_3_units_total": {
                    "remaining_units": after_3_removed,
                    "stockout_risk_pct": round(stockout_risk(after_3_removed, o_lam) * 100.0, 1),
                    "breaches_hard_floor": after_3_removed < int(active_evaluation["constraints"]["hard_floor"]),
                },
            }

        return {
            "active_evaluation": active_evaluation,
            "plus_two_counterfactual": plus_two_counterfactual,
            "forecast_24h_top_shortages": [
                {
                    "hospital": h["short_name"],
                    "predicted_24h": h["predicted_demand"],
                    "inventory": h["current_available_inventory"],
                    "expected_shortage": h["expected_shortage"],
                    "shortage_risk_pct": h["shortage_risk_pct"],
                    "recommended_reserve": h["recommended_safety_reserve"],
                }
                for h in forecast_24h["hospitals"]
            ],
            "expiry_summary": expiry_report["summary"],
            "top_expiry_units": expiry_report["units"][:5],
            "network_summary": scan["summary"],
        }

    def _deterministic_grounded_answer(self, question: str, ctx: dict[str, Any]) -> str:
        """Deterministic data-grounded synthesis using exact engine calculations."""
        q = question.lower()
        ev = ctx.get("active_evaluation")
        cf = ctx.get("plus_two_counterfactual")
        top_shortages = ctx.get("forecast_24h_top_shortages", [])
        exp_sum = ctx.get("expiry_summary", {})

        # 1. Counterfactual: "two additional units"
        if ("two" in q or "2" in q) and ("additional" in q or "more" in q or "transfer" in q) and cf:
            b2 = cf["after_transferring_2_units"]
            b3 = cf["after_transferring_3_units_total"]
            return (
                f"**Deterministic Counterfactual ({cf['origin_name']}):**\n"
                f"- Current stock: **{cf['current_units']} units**.\n"
                f"- Transferring **2 units total** leaves **{b2['remaining_units']} units**, raising 12h stockout risk to "
                f"**{b2['stockout_risk_pct']}%** (hard floor breached: **{b2['breaches_hard_floor']}**).\n"
                f"- Transferring **2 additional units** (3 total) leaves **{b3['remaining_units']} units**, raising 12h stockout risk to "
                f"**{b3['stockout_risk_pct']}%** (hard floor breached: **{b3['breaches_hard_floor']}**).\n"
                "PlateletFlow enforces the origin hard floor and risk ceiling deterministically and will veto this transfer."
            )

        # 2. Explain REROUTE
        if "reroute" in q and ev:
            rr = ev.get("reroute_alternative")
            if rr:
                return (
                    f"**Why PlateletFlow selected REROUTE:**\n"
                    f"1. **Origin Veto (`{ev['origin_name']}`):** Sending 1 unit raises origin stockout risk from "
                    f"**{ev['origin']['stockout_risk_before_pct']:.1f}% → {ev['origin']['stockout_risk_after_pct']:.1f}%** "
                    f"(+{ev['comparison']['origin_risk_rise_points']:.1f} pts), exceeding the "
                    f"**{ev['constraints']['risk_ceiling_pct']:.0f}%** ceiling while only reducing "
                    f"`{ev['destination_name']}` risk by **-{ev['comparison']['destination_risk_drop_points']:.1f} pts**.\n"
                    f"2. **Safer Alternative Donor (`{rr['donor_name']}`):** Holds **{rr['donor_units_before']} units**; "
                    f"sending unit `{rr['selected_unit']['unit_id']}` increases donor risk by only "
                    f"**+{rr['donor_risk_rise_points']:.1f} pts** ({rr['donor_risk_before_pct']:.1f}% → {rr['donor_risk_after_pct']:.1f}%), "
                    f"yielding a net system risk change of **{rr['net_system_risk_delta_points']:.1f} pts**."
                )
            return (
                f"No safe REROUTE donor is currently available for `{ev['destination_name']}` under the "
                f"{ev['constraints']['risk_ceiling_pct']:.0f}% risk ceiling."
            )

        # 3. Why rejected / vetoed / KEEP
        if ("why" in q or "reject" in q or "veto" in q or "keep" in q) and ev:
            return (
                f"**Decision Explanation (`{ev['origin_name']} → {ev['destination_name']}`):**\n"
                f"- **Baseline Expiry-First+:** `{ev['baseline_verdict']}` ({ev['baseline_reason']})\n"
                f"- **PlateletFlow Verdict:** `{ev.get('network_verdict') or ev['plateletflow_verdict']}` — {ev['plateletflow_reason']}\n"
                f"- **Exact Poisson Risk Delta:** Origin **{ev['origin']['stockout_risk_before_pct']:.1f}% → "
                f"{ev['origin']['stockout_risk_after_pct']:.1f}%** (+{ev['comparison']['origin_risk_rise_points']:.1f} pts) vs. "
                f"Destination **{ev['destination']['stockout_risk_before_pct']:.1f}% → "
                f"{ev['destination']['stockout_risk_after_pct']:.1f}%** (-{ev['comparison']['destination_risk_drop_points']:.1f} pts).\n"
                f"- **Origin Fragility:** `{ev['fragility']['before_score']} → {ev['fragility']['after_score']}/100 ({ev['fragility']['after_tier']})`."
            )

        # 4. Shortage / Forecast risk
        if "shortage" in q or "forecast" in q or "demand" in q or "highest risk" in q:
            lines = ["**Top Predicted 24-Hour Shortage Risks (Experimental Demo Forecast):**"]
            for row in top_shortages[:3]:
                lines.append(
                    f"- **{row['hospital']}**: predicted **{row['predicted_24h']}u** vs **{row['inventory']}u** on hand "
                    f"(expected shortage **{row['expected_shortage']}u**, 24h shortage probability **{row['shortage_risk_pct']}%**, "
                    f"recommended reserve **{row['recommended_reserve']}u**)."
                )
            return "\n".join(lines)

        # 5. Expiry / wastage
        if "expir" in q or "wast" in q:
            cls_counts = exp_sum.get("by_classification", {})
            return (
                f"**Expiry Intelligence Summary:**\n"
                f"- Units analyzed: **{exp_sum.get('total_units_analyzed', 0)}** | "
                f"Approaching expiry (≤24h): **{exp_sum.get('approaching_expiry_24h', 0)}** | "
                f"Confirmed authorised wastage: **{exp_sum.get('confirmed_wastage_count', 0)}**.\n"
                f"- Classifications: Review Required={cls_counts.get('AUTHORISED_REVIEW_REQUIRED', 0)}, "
                f"High Expiry Risk={cls_counts.get('HIGH_EXPIRY_RISK', 0)}, "
                f"Redistribution Eligible={cls_counts.get('REDISTRIBUTION_ELIGIBLE', 0)}, "
                f"Local Utilisation={cls_counts.get('LOCAL_UTILISATION', 0)}.\n"
                f"- Note: Approaching-expiry stock is never counted as wastage until confirmed authorised disposal."
            )

        # General network overview fallback
        top = top_shortages[0] if top_shortages else None
        summary = (
            f"**PlateletFlow Grounded Network Brief:**\n"
            f"- Network scan: **{ctx['network_summary']['transfer_count']} safe TRANSFER**, "
            f"**{ctx['network_summary']['reroute_count']} REROUTE**, and "
            f"**{ctx['network_summary']['keep_count']} Origin Veto** corridors across 5 Hyderabad centers.\n"
        )
        if ev:
            summary += (
                f"- Active corridor (`{ev['origin_id']} → {ev['destination_id']}`): Baseline `{ev['baseline_verdict']}` vs. "
                f"PlateletFlow `{ev.get('network_verdict') or ev['plateletflow_verdict']}` "
                f"(Origin {ev['origin']['stockout_risk_before_pct']:.1f}% → {ev['origin']['stockout_risk_after_pct']:.1f}%).\n"
            )
        if top:
            summary += (
                f"- Highest 24h shortage risk: **{top['hospital']}** "
                f"(predicted {top['predicted_24h']}u vs {top['inventory']}u available, {top['shortage_risk_pct']}% risk)."
            )
        return summary

    def ask(
        self,
        *,
        question: str,
        actor: ActorContext,
        active_evaluation: dict[str, Any] | None = None,
        live_units: list[dict[str, Any]] | None = None,
        risk_ceiling: float = 0.35,
        rate_multiplier: float = 1.0,
    ) -> dict[str, Any]:
        """Answer a clinical operations question strictly grounded in authorised backend data."""
        if not question or not question.strip():
            raise ValueError("Question cannot be empty.")

        guardrail_msg = _check_safety_guardrail(question)
        if guardrail_msg:
            return {
                "answer": guardrail_msg,
                "blocked_by_guardrail": True,
                "provider": "safety-guardrail",
                "actor_role": actor.role,
                "grounded_facts": {},
            }

        ctx = self._build_grounded_context(
            active_evaluation=active_evaluation,
            live_units=live_units,
            risk_ceiling=risk_ceiling,
            rate_multiplier=rate_multiplier,
        )

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if api_key:
            try:
                from google import genai  # type: ignore

                client = genai.Client(api_key=api_key)
                system_instruction = (
                    "You are the PLATELETFLOW Clinical Operations Assistant. "
                    "Use ONLY the exact deterministic numbers provided in GROUNDED_CONTEXT. "
                    "Never invent numbers, never approve or dispatch transfers, never override safety constraints, "
                    "never modify inventory, and never give patient-specific transfusion orders. "
                    "Be concise, structured, and clinically transparent."
                )
                prompt = (
                    f"{system_instruction}\n\n"
                    f"ACTOR_ROLE: {actor.role} (Facility: {actor.hospital_id or 'All Hyderabad'})\n"
                    f"GROUNDED_CONTEXT:\n{ctx}\n\n"
                    f"USER_QUESTION: {question}"
                )
                resp = client.models.generate_content(
                    model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
                    contents=prompt,
                )
                text = getattr(resp, "text", None)
                if text:
                    return {
                        "answer": text,
                        "blocked_by_guardrail": False,
                        "provider": f"gemini ({os.getenv('GEMINI_MODEL', 'gemini-3.5-flash-lite')})",
                        "actor_role": actor.role,
                        "grounded_facts": {
                            "network_summary": ctx["network_summary"],
                            "expiry_summary": ctx["expiry_summary"],
                        },
                    }
            except Exception:
                # Fall through transparently to deterministic grounded synthesis
                pass

        return {
            "answer": self._deterministic_grounded_answer(question, ctx),
            "blocked_by_guardrail": False,
            "provider": "deterministic-grounded-engine (set GEMINI_API_KEY in backend/.env for Gemini LLM)",
            "actor_role": actor.role,
            "grounded_facts": {
                "network_summary": ctx["network_summary"],
                "expiry_summary": ctx["expiry_summary"],
            },
        }
