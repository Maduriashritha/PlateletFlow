"""PlateletFlow FastAPI Service (Production-Oriented Healthcare Intelligence Platform).

Preserves all existing endpoints:
  - GET  /api/health
  - GET  /api/presets
  - POST /api/evaluate
  - GET  /api/network-scan
  - GET  /api/kill-test
  - GET  /api/simulation-30d

Adds platform modules with server-side RBAC, rate limiting & structured logging:
  - Module 1: GET/POST /api/forecast                 (24h / 72h / 7d demand forecasting)
  - Module 2: GET/POST /api/expiry-intelligence      (unit-level expiry classifier)
              POST     /api/wastage/dispose          (confirmed authorised wastage only)
  - Module 3: POST     /api/cold-chain/evaluate      (3-state cold-chain feasibility)
  - Module 4: GET/POST /api/transfers                (10-stage atomic transfer lifecycle)
              POST     /api/transfers/{id}/advance
  - Module 5: GET/POST /api/analytics/network        (network-wide intelligence KPIs & charts)
  - Module 6: GET      /api/auth/roles               (RBAC personas & facility permissions)
  - Part 4:   POST     /api/scenario-lab/run         (isolated sandbox + uncertainty bands)
              POST/GET /api/scenario-lab/save|saved|replay/{id}
  - Part 5:   POST     /api/assistant/ask            (grounded read-only Gemini assistant)
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from agent_orchestrator import MultiAgentOrchestrator
from agent_tools import AgentToolService
from cold_chain import evaluate_cold_chain_feasibility
from engine import DATA_DIR, PlateletFlowEngine
from expiry_engine import ExpiryIntelligenceService
from forecasting import DemandForecastService
from gemini_assistant import GeminiAssistantService
from generate_data import generate_all
from scenario_lab import ScenarioLabService
from security import (
    DEMO_PERSONAS,
    ActorContext,
    assert_can_dispose_wastage,
    extract_client_ip,
    get_role_permissions_matrix,
    log_structured_event,
    rate_limiter,
    resolve_actor,
)
from transfers import TRANSFER_STAGES, TransferLifecycleManager

load_dotenv(Path(__file__).resolve().parent / ".env")

_engine: PlateletFlowEngine | None = None
_forecast_svc: DemandForecastService | None = None
_expiry_svc: ExpiryIntelligenceService | None = None
_transfer_mgr: TransferLifecycleManager | None = None
_scenario_lab: ScenarioLabService | None = None
_assistant_svc: GeminiAssistantService | None = None
_agent_tools: AgentToolService | None = None
_agent_orchestrator: MultiAgentOrchestrator | None = None


def get_engine() -> PlateletFlowEngine:
    """Return singleton PlateletFlowEngine and initialize dependent platform services."""
    global _engine, _forecast_svc, _expiry_svc, _transfer_mgr, _scenario_lab, _assistant_svc, _agent_tools, _agent_orchestrator
    if _engine is None:
        required_files = [
            DATA_DIR / "hospitals.csv",
            DATA_DIR / "historical_demand.csv",
            DATA_DIR / "inventory.csv",
        ]
        if not all(p.exists() for p in required_files):
            generate_all(DATA_DIR)
        _engine = PlateletFlowEngine(data_dir=DATA_DIR, verbose=True)
        _forecast_svc = DemandForecastService(_engine)
        _expiry_svc = ExpiryIntelligenceService(_engine)
        _transfer_mgr = TransferLifecycleManager(_engine)
        _scenario_lab = ScenarioLabService(_engine)
        _assistant_svc = GeminiAssistantService(_engine, _forecast_svc, _expiry_svc)
        _agent_tools = AgentToolService(_engine, _forecast_svc, _expiry_svc, _transfer_mgr)
        _agent_orchestrator = MultiAgentOrchestrator(_agent_tools)
    return _engine


def get_agent_services() -> tuple[AgentToolService, MultiAgentOrchestrator]:
    get_engine()
    assert _agent_tools and _agent_orchestrator
    return _agent_tools, _agent_orchestrator


def get_services() -> tuple[
    PlateletFlowEngine,
    DemandForecastService,
    ExpiryIntelligenceService,
    TransferLifecycleManager,
    ScenarioLabService,
    GeminiAssistantService,
]:
    eng = get_engine()
    assert _forecast_svc and _expiry_svc and _transfer_mgr and _scenario_lab and _assistant_svc
    return eng, _forecast_svc, _expiry_svc, _transfer_mgr, _scenario_lab, _assistant_svc


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_engine()
    log_structured_event("plateletflow_api_started", version="3.0.0")
    yield


app = FastAPI(
    title="PlateletFlow API",
    description="Inter-Hospital Platelet Intelligence, Forecasting, Cold-Chain & Atomic Transfer Platform",
    version="3.0.0",
    lifespan=lifespan,
)

# Configurable CORS (defaults to local Vite dev ports + wildcard if ALLOWED_ORIGINS="*")
raw_origins = os.getenv(
    "ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173",
)
allowed_origins = ["*"] if raw_origins.strip() == "*" else [o.strip() for o in raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_rate_limit_middleware(request: Request, call_next):
    client_ip = extract_client_ip(request)
    if request.url.path.startswith("/api/") and not rate_limiter.check(client_ip):
        log_structured_event("rate_limit_exceeded", ip=client_ip, path=request.url.path)
        return JSONResponse(
            status_code=429,
            content={"detail": "Rate limit exceeded. Please wait before retrying."},
        )
    response = await call_next(request)
    return response


# =========================================================================
# Request Models
# =========================================================================

class EvaluateRequest(BaseModel):
    origin_id: str | None = Field(default=None)
    destination_id: str | None = Field(default=None)
    origin: str | None = Field(default=None)
    destination: str | None = Field(default=None)

    risk_ceiling: float = Field(default=0.35, gt=0.0, le=1.0)
    rate_multiplier: float = Field(default=1.0, gt=0.0, le=10.0)
    confirmed_emergency: bool = Field(default=False)

    origin_units: int | None = Field(default=None, ge=0)
    destination_units: int | None = Field(default=None, ge=0)
    origin_lambda_12h: float | None = Field(default=None, ge=0.0)
    destination_lambda_12h: float | None = Field(default=None, ge=0.0)
    unit_hours_to_expiry: float | None = Field(default=None, ge=0.0, le=120.0)
    transit_hours: float | None = Field(default=None, ge=0.0)
    alt_transit_hours_map: dict[str, float] | None = Field(default=None)
    alt_donors_snapshot: dict[str, dict[str, Any]] | None = Field(default=None)
    unit_id: str | None = Field(default=None)
    unit_abo: str | None = Field(default=None)
    dest_abo: str | None = Field(default=None)
    hard_floor: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def resolve_ids(self) -> "EvaluateRequest":
        self.origin_id = self.origin_id or self.origin
        self.destination_id = self.destination_id or self.destination
        if not self.origin_id or not self.destination_id:
            raise ValueError("Both origin_id and destination_id are required.")
        return self


class ForecastRequest(BaseModel):
    horizon: str = Field(default="24h")
    hospital_id: str | None = Field(default=None)
    blood_group: str | None = Field(default=None)
    component_type: str | None = Field(default=None)
    live_inventory_counts: dict[str, int] | None = Field(default=None)


class ExpiryAnalysisRequest(BaseModel):
    units: list[dict[str, Any]] | None = Field(default=None)
    risk_ceiling: float = Field(default=0.35, gt=0.0, le=1.0)
    rate_multiplier: float = Field(default=1.0, gt=0.0, le=10.0)


class WastageDisposeRequest(BaseModel):
    unit_id: str
    hospital_id: str
    blood_group: str
    component_type: str = Field(default="SDP")
    volume_ml: int = Field(default=250, ge=10)
    disposal_reason: str = Field(min_length=4)


class ColdChainRequest(BaseModel):
    hours_to_expiry: float = Field(ge=0.0, le=120.0)
    estimated_transit_minutes: float = Field(ge=0.0)
    dispatch_prep_minutes: float = Field(default=20.0, ge=0.0)
    component_type: str = Field(default="SDP")
    receiving_hospital_accepted: bool = Field(default=False)
    packaging_approved: bool = Field(default=False)
    storage_conditions_validated: bool = Field(default=False)
    temperature_c: float | None = Field(default=None)
    delivery_condition: str | None = Field(default=None)


class CreateTransferRequest(BaseModel):
    source_hospital_id: str
    destination_hospital_id: str
    unit_id: str
    blood_group: str
    component_type: str = Field(default="SDP")
    volume_ml: int = Field(default=250, ge=10)
    hours_to_expiry: float = Field(ge=0.0, le=120.0)
    unit_status: str = Field(default="AVAILABLE")
    dispatch_prep_minutes: float = Field(default=20.0, ge=0.0)
    estimated_transit_minutes: float | None = Field(default=None, ge=0.0)
    packaging_verified: bool = Field(default=False)
    storage_validated: bool = Field(default=False)
    destination_accepted: bool = Field(default=False)
    temperature_c: float | None = Field(default=None)
    notes: str | None = Field(default=None)


class AdvanceTransferRequest(BaseModel):
    target_stage: str
    notes: str | None = Field(default=None)
    temperature_c: float | None = Field(default=None)
    delivery_condition: str | None = Field(default=None)
    packaging_verified: bool | None = Field(default=None)
    storage_validated: bool | None = Field(default=None)
    destination_accepted: bool | None = Field(default=None)


class NetworkAnalyticsRequest(BaseModel):
    units: list[dict[str, Any]] | None = Field(default=None)
    hospital_id: str | None = Field(default=None)
    blood_group: str | None = Field(default=None)
    component_type: str | None = Field(default=None)
    days: int = Field(default=14, ge=1, le=180)
    decision_logs: list[dict[str, Any]] | None = Field(default=None)


class ScenarioLabRunRequest(BaseModel):
    origin_id: str = Field(default="NIMS")
    destination_id: str = Field(default="CARE")
    origin_units: int = Field(default=3, ge=0, le=50)
    destination_units: int = Field(default=2, ge=0, le=50)
    origin_lambda_12h: float = Field(default=1.5, ge=0.0, le=20.0)
    destination_lambda_12h: float = Field(default=0.35, ge=0.0, le=20.0)
    unit_hours_to_expiry: float = Field(default=10.0, ge=0.0, le=120.0)
    transit_hours: float = Field(default=0.25, ge=0.0, le=48.0)
    hard_floor: int = Field(default=2, ge=0, le=20)
    risk_ceiling: float = Field(default=0.35, gt=0.0, le=1.0)
    confirmed_emergency: bool = Field(default=False)
    uncertainty_pct: float = Field(default=20.0, ge=0.0, le=80.0)
    unit_abo: str = Field(default="O-")
    dest_abo: str | None = Field(default=None)


class ScenarioLabSaveRequest(BaseModel):
    name: str = Field(min_length=2)
    description: str = Field(default="")
    scenario: ScenarioLabRunRequest


class AssistantAskRequest(BaseModel):
    question: str = Field(min_length=2)
    active_evaluation: dict[str, Any] | None = Field(default=None)
    live_units: list[dict[str, Any]] | None = Field(default=None)
    risk_ceiling: float = Field(default=0.35, gt=0.0, le=1.0)
    rate_multiplier: float = Field(default=1.0, gt=0.0, le=10.0)


class AgentToolInvokeRequest(BaseModel):
    arguments: dict[str, Any] = Field(default_factory=dict)
    live_units: list[dict[str, Any]] | None = Field(default=None)


class AgentWorkflowRunRequest(BaseModel):
    query: str = Field(min_length=2)
    origin_id: str | None = Field(default=None)
    destination_id: str | None = Field(default=None)
    risk_ceiling: float = Field(default=0.35, gt=0.0, le=1.0)
    rate_multiplier: float = Field(default=1.0, gt=0.0, le=10.0)
    confirmed_emergency: bool = Field(default=False)
    stage_proposal: bool = Field(default=False)
    live_units: list[dict[str, Any]] | None = Field(default=None)


# =========================================================================
# Existing Core Endpoints (100% Preserved)
# =========================================================================

@app.get("/api/health")
def health() -> dict[str, Any]:
    engine = get_engine()
    return {
        "status": "ok",
        "service": "PlateletFlow",
        "version": "3.0.0",
        "hospitals_loaded": len(engine.hospitals_by_id),
        "inventory_units_loaded": len(engine.inventory_df),
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "demo_mode_allowed": os.getenv("ALLOW_DEMO_MODE", "true").lower() in ("1", "true", "yes"),
        "model": "PoissonRegressor",
        "model_metrics": {
            "mae": engine.metrics.mae,
            "rmse": engine.metrics.rmse,
            "train_rows": engine.metrics.train_rows,
            "test_rows": engine.metrics.test_rows,
        },
    }


@app.get("/api/presets")
def presets() -> dict[str, Any]:
    return get_engine().get_presets()


@app.post("/api/evaluate")
def evaluate(req: EvaluateRequest) -> dict[str, Any]:
    engine = get_engine()
    assert req.origin_id is not None and req.destination_id is not None
    try:
        return engine.evaluate(
            origin_id=req.origin_id,
            destination_id=req.destination_id,
            risk_ceiling=req.risk_ceiling,
            rate_multiplier=req.rate_multiplier,
            confirmed_emergency=req.confirmed_emergency,
            origin_units=req.origin_units,
            destination_units=req.destination_units,
            origin_lambda_12h=req.origin_lambda_12h,
            destination_lambda_12h=req.destination_lambda_12h,
            unit_hours_to_expiry=req.unit_hours_to_expiry,
            transit_hours=req.transit_hours,
            alt_transit_hours_map=req.alt_transit_hours_map,
            alt_donors_snapshot=req.alt_donors_snapshot,
            unit_id=req.unit_id,
            unit_abo=req.unit_abo,
            dest_abo=req.dest_abo,
            hard_floor=req.hard_floor,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/network-scan")
def network_scan(
    risk_ceiling: float = Query(default=0.35, gt=0.0, le=1.0),
    rate_multiplier: float = Query(default=1.0, gt=0.0, le=10.0),
) -> dict[str, Any]:
    try:
        return get_engine().scan_network(risk_ceiling=risk_ceiling, rate_multiplier=rate_multiplier)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/kill-test")
def kill_test(
    n_scenarios: int = Query(default=200, ge=10, le=2000),
    seed: int = Query(default=42),
) -> dict[str, Any]:
    return get_engine().run_kill_test(n_scenarios=n_scenarios, seed=seed)


@app.get("/api/simulation-30d")
def simulation_30d(
    days: int = Query(default=30, ge=7, le=90),
    seed: int = Query(default=42),
    risk_ceiling: float = Query(default=0.35, gt=0.0, le=1.0),
    rate_multiplier: float = Query(default=1.0, gt=0.0, le=10.0),
) -> dict[str, Any]:
    return get_engine().run_30day_simulation(
        days=days,
        seed=seed,
        risk_ceiling=risk_ceiling,
        rate_multiplier=rate_multiplier,
    )


# =========================================================================
# Module 6: RBAC Roles & Current Actor Context
# =========================================================================

@app.get("/api/auth/roles")
def auth_roles(actor: ActorContext = Depends(resolve_actor)) -> dict[str, Any]:
    return {
        "active_actor": {
            "user_id": actor.user_id,
            "full_name": actor.full_name,
            "role": actor.role,
            "hospital_id": actor.hospital_id,
            "app_mode": actor.app_mode,
            "authenticated": actor.authenticated,
        },
        "permissions_matrix": get_role_permissions_matrix(),
        "demo_personas": list(DEMO_PERSONAS.values()),
    }


# =========================================================================
# Module 1: Intelligent Demand Forecasting (24h / 72h / 7d)
# =========================================================================

@app.get("/api/forecast")
def forecast_get(
    horizon: str = Query(default="24h"),
    hospital_id: str | None = Query(default=None),
    blood_group: str | None = Query(default=None),
    component_type: str | None = Query(default=None),
) -> dict[str, Any]:
    _, forecast_svc, _, _, _, _ = get_services()
    try:
        return forecast_svc.forecast_network(
            horizon=horizon,
            hospital_id=hospital_id,
            blood_group=blood_group,
            component_type=component_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/forecast")
def forecast_post(req: ForecastRequest) -> dict[str, Any]:
    _, forecast_svc, _, _, _, _ = get_services()
    try:
        return forecast_svc.forecast_network(
            horizon=req.horizon,
            hospital_id=req.hospital_id,
            blood_group=req.blood_group,
            component_type=req.component_type,
            live_inventory_counts=req.live_inventory_counts,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# =========================================================================
# Module 2: Advanced Expiry Optimisation & Confirmed Wastage Ledger
# =========================================================================

@app.get("/api/expiry-intelligence")
def expiry_intelligence_get(
    risk_ceiling: float = Query(default=0.35, gt=0.0, le=1.0),
    rate_multiplier: float = Query(default=1.0, gt=0.0, le=10.0),
) -> dict[str, Any]:
    _, _, expiry_svc, _, _, _ = get_services()
    return expiry_svc.analyze_units(risk_ceiling=risk_ceiling, rate_multiplier=rate_multiplier)


@app.post("/api/expiry-intelligence")
def expiry_intelligence_post(req: ExpiryAnalysisRequest) -> dict[str, Any]:
    _, _, expiry_svc, _, _, _ = get_services()
    return expiry_svc.analyze_units(
        units=req.units,
        risk_ceiling=req.risk_ceiling,
        rate_multiplier=req.rate_multiplier,
    )


@app.post("/api/wastage/dispose")
def dispose_wastage(
    req: WastageDisposeRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    assert_can_dispose_wastage(actor, req.hospital_id)
    _, _, expiry_svc, _, _, _ = get_services()
    try:
        event = expiry_svc.record_confirmed_wastage(
            unit_id=req.unit_id,
            hospital_id=req.hospital_id,
            blood_group=req.blood_group,
            component_type=req.component_type,
            volume_ml=req.volume_ml,
            disposal_reason=req.disposal_reason,
            authorised_by=actor.full_name,
            authorised_role=actor.role,
        )
        log_structured_event(
            "wastage_disposal_confirmed",
            wastage_id=event["id"],
            unit_id=req.unit_id,
            hospital_id=req.hospital_id,
            actor=actor.user_id,
            role=actor.role,
        )
        return event
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# =========================================================================
# Module 3: Cold-Chain & Transport Feasibility
# =========================================================================

@app.post("/api/cold-chain/evaluate")
def cold_chain_evaluate(req: ColdChainRequest) -> dict[str, Any]:
    return evaluate_cold_chain_feasibility(
        hours_to_expiry=req.hours_to_expiry,
        estimated_transit_minutes=req.estimated_transit_minutes,
        dispatch_prep_minutes=req.dispatch_prep_minutes,
        component_type=req.component_type,
        receiving_hospital_accepted=req.receiving_hospital_accepted,
        packaging_approved=req.packaging_approved,
        storage_conditions_validated=req.storage_conditions_validated,
        temperature_c=req.temperature_c,
        delivery_condition=req.delivery_condition,
    )


# =========================================================================
# Module 4: Complete 10-Stage Atomic Transfer Lifecycle
# =========================================================================

@app.get("/api/transfers")
def list_transfers(
    hospital_id: str | None = Query(default=None),
) -> dict[str, Any]:
    _, _, _, transfer_mgr, _, _ = get_services()
    return {
        "stages": TRANSFER_STAGES,
        "metrics": transfer_mgr.get_metrics(),
        "transfers": transfer_mgr.list_transfers(hospital_id=hospital_id),
    }


@app.post("/api/transfers")
def create_transfer(
    req: CreateTransferRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    _, _, _, transfer_mgr, _, _ = get_services()
    return transfer_mgr.create_transfer(
        source_hospital_id=req.source_hospital_id,
        destination_hospital_id=req.destination_hospital_id,
        unit_id=req.unit_id,
        blood_group=req.blood_group,
        component_type=req.component_type,
        volume_ml=req.volume_ml,
        hours_to_expiry=req.hours_to_expiry,
        unit_status=req.unit_status,
        dispatch_prep_minutes=req.dispatch_prep_minutes,
        estimated_transit_minutes=req.estimated_transit_minutes,
        packaging_verified=req.packaging_verified,
        storage_validated=req.storage_validated,
        destination_accepted=req.destination_accepted,
        temperature_c=req.temperature_c,
        notes=req.notes,
        actor=actor,
    )


@app.post("/api/transfers/{transfer_id}/advance")
def advance_transfer(
    transfer_id: str,
    req: AdvanceTransferRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    _, _, _, transfer_mgr, _, _ = get_services()
    return transfer_mgr.advance_stage(
        transfer_id=transfer_id,
        target_stage=req.target_stage,
        actor=actor,
        notes=req.notes,
        temperature_c=req.temperature_c,
        delivery_condition=req.delivery_condition,
        packaging_verified=req.packaging_verified,
        storage_validated=req.storage_validated,
        destination_accepted=req.destination_accepted,
    )


# =========================================================================
# Module 5: Network-Wide Intelligence Analytics
# =========================================================================

def _compute_network_analytics(
    *,
    units: list[dict[str, Any]] | None,
    hospital_id: str | None,
    blood_group: str | None,
    component_type: str | None,
    days: int,
) -> dict[str, Any]:
    eng, forecast_svc, expiry_svc, transfer_mgr, _, _ = get_services()

    if units is None:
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
            for _, r in eng.inventory_df.iterrows()
        ]

    # Filter live inventory slice
    filtered_units = []
    for u in units:
        if hospital_id and hospital_id != "ALL" and u.get("hospital_id") != hospital_id:
            continue
        if blood_group and blood_group != "All" and u.get("blood_group") != blood_group:
            continue
        if component_type and component_type != "All" and u.get("component_type") != component_type:
            continue
        filtered_units.append(u)

    by_blood_group: dict[str, int] = {}
    by_component: dict[str, int] = {"SDP": 0, "RDP": 0}
    by_hospital: dict[str, dict[str, Any]] = {}
    for hid, row in eng.hospitals_by_id.items():
        if hospital_id and hospital_id != "ALL" and hid != hospital_id:
            continue
        by_hospital[hid] = {
            "hospital_id": hid,
            "name": str(row.get("short_name", row["name"])),
            "available_units": 0,
            "reserved_or_transit": 0,
            "approaching_expiry_24h": 0,
            "predicted_24h_demand": round(eng.forecaster.get_hospital_lambda(hid) * 2.0, 2),
        }

    approaching_expiry = 0
    expiry_buckets = {"0-12h": 0, "12-24h": 0, "24-48h": 0, "48-72h": 0, "72-120h+": 0}

    for u in filtered_units:
        bg = str(u.get("blood_group", "O-"))
        comp = str(u.get("component_type", "SDP"))
        st = str(u.get("status", "AVAILABLE")).upper()
        hrs = float(u.get("hours_to_expiry", 0.0))
        hid = str(u.get("hospital_id", ""))

        by_blood_group[bg] = by_blood_group.get(bg, 0) + 1
        by_component[comp] = by_component.get(comp, 0) + 1

        if hrs <= 12:
            expiry_buckets["0-12h"] += 1
        elif hrs <= 24:
            expiry_buckets["12-24h"] += 1
        elif hrs <= 48:
            expiry_buckets["24-48h"] += 1
        elif hrs <= 72:
            expiry_buckets["48-72h"] += 1
        else:
            expiry_buckets["72-120h+"] += 1

        if st == "AVAILABLE" and hrs <= 24.0:
            approaching_expiry += 1

        if hid in by_hospital:
            if st == "AVAILABLE":
                by_hospital[hid]["available_units"] += 1
                if hrs <= 24.0:
                    by_hospital[hid]["approaching_expiry_24h"] += 1
            else:
                by_hospital[hid]["reserved_or_transit"] += 1

    # Historical demand observations over requested `days` window
    hist_df = eng.demand_df.copy()
    if hospital_id and hospital_id != "ALL":
        hist_df = hist_df[hist_df["hospital_id"] == hospital_id]
    unique_dates = sorted(hist_df["date"].unique())[-days:]
    hist_window = hist_df[hist_df["date"].isin(unique_dates)]
    daily_demand = hist_window.groupby("date", as_index=False)["demand_units"].sum()
    shortage_threshold_daily = sum(
        by_hospital[h]["available_units"] for h in by_hospital
    )
    historical_supply_vs_demand = [
        {
            "date": str(r["date"])[5:],
            "observed_demand": int(r["demand_units"]),
            "current_supply_ref": shortage_threshold_daily,
        }
        for _, r in daily_demand.iterrows()
    ]

    # Forecast projection (next 24h) cleanly separated from historical observations
    fc = forecast_svc.forecast_network(
        horizon="24h",
        hospital_id=None if hospital_id in (None, "ALL") else hospital_id,
        blood_group=None if blood_group in (None, "All") else blood_group,
        component_type=None if component_type in (None, "All") else component_type,
        live_inventory_counts={h: d["available_units"] for h, d in by_hospital.items()},
    )
    identified_shortage_hospitals = sum(1 for h in fc["hospitals"] if h["expected_shortage"] > 0.25)

    trf_metrics = transfer_mgr.get_metrics()
    confirmed_wastage = len(expiry_svc.wastage_events)
    total_recorded = len(filtered_units)
    total_hist_demand = int(daily_demand["demand_units"].sum()) if len(daily_demand) > 0 else 0
    utilisation_pct = (
        round((total_hist_demand / max(1, total_hist_demand + confirmed_wastage)) * 100.0, 1)
        if total_hist_demand > 0
        else 100.0
    )

    return {
        "provenance_separation": {
            "historical_observations": f"Last {len(unique_dates)} days of synthetic 12-hour Hyderabad logs",
            "current_inventory": f"Live eRaktKosh-style snapshot ({total_recorded} filtered units)",
            "forecast_projections": fc["mode_label"],
        },
        "kpis": {
            "participating_facilities": len(eng.hospitals_by_id),
            "total_recorded_inventory": total_recorded,
            "approaching_expiry_24h": approaching_expiry,
            "actual_recorded_wastage": confirmed_wastage,
            "identified_shortage_events": identified_shortage_hospitals,
            "transfer_recommendations": trf_metrics["total_recommendations"],
            "approved_transfers": trf_metrics["approved_transfers"],
            "completed_transfers": trf_metrics["completed_transfers"],
            "rejected_transfers": trf_metrics["rejected_transfers"],
            "avg_transfer_minutes": trf_metrics["avg_transfer_minutes"],
            "inventory_utilisation_pct": utilisation_pct,
        },
        "inventory_by_blood_group": [
            {"blood_group": bg, "units": cnt} for bg, cnt in sorted(by_blood_group.items())
        ],
        "inventory_by_component": [
            {"component_type": c, "units": cnt} for c, cnt in by_component.items()
        ],
        "hospital_distribution": list(by_hospital.values()),
        "expiry_trend_buckets": [
            {"bucket": k, "units": v} for k, v in expiry_buckets.items()
        ],
        "historical_supply_vs_demand": historical_supply_vs_demand,
        "forecast_24h_summary": fc["hospitals"],
    }


@app.get("/api/analytics/network")
def network_analytics_get(
    hospital_id: str | None = Query(default=None),
    blood_group: str | None = Query(default=None),
    component_type: str | None = Query(default=None),
    days: int = Query(default=14, ge=1, le=180),
) -> dict[str, Any]:
    return _compute_network_analytics(
        units=None,
        hospital_id=hospital_id,
        blood_group=blood_group,
        component_type=component_type,
        days=days,
    )


@app.post("/api/analytics/network")
def network_analytics_post(req: NetworkAnalyticsRequest) -> dict[str, Any]:
    return _compute_network_analytics(
        units=req.units,
        hospital_id=req.hospital_id,
        blood_group=req.blood_group,
        component_type=req.component_type,
        days=req.days,
    )


# =========================================================================
# Part 4: Isolated Scenario Lab (Zero Impact on Production Inventory)
# =========================================================================

@app.post("/api/scenario-lab/run")
def scenario_lab_run(req: ScenarioLabRunRequest) -> dict[str, Any]:
    _, _, _, _, lab, _ = get_services()
    try:
        return lab.run_sandbox(**req.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/scenario-lab/save")
def scenario_lab_save(
    req: ScenarioLabSaveRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    _, _, _, _, lab, _ = get_services()
    result = lab.run_sandbox(**req.scenario.model_dump())
    saved = lab.save_scenario(
        name=req.name,
        description=req.description,
        sandbox_result=result,
        created_by=actor.full_name,
    )
    return {"saved": saved, "result": result}


@app.get("/api/scenario-lab/saved")
def scenario_lab_list() -> dict[str, Any]:
    _, _, _, _, lab, _ = get_services()
    return {"scenarios": lab.list_saved()}


@app.get("/api/scenario-lab/replay/{scenario_id}")
def scenario_lab_replay(scenario_id: str) -> dict[str, Any]:
    _, _, _, _, lab, _ = get_services()
    try:
        return lab.replay_scenario(scenario_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# =========================================================================
# Part 5: Grounded Read-Only Gemini AI Clinical Assistant
# =========================================================================

@app.post("/api/assistant/ask")
def assistant_ask(
    req: AssistantAskRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    _, _, _, _, _, assistant = get_services()
    try:
        return assistant.ask(
            question=req.question,
            actor=actor,
            active_evaluation=req.active_evaluation,
            live_units=req.live_units,
            risk_ceiling=req.risk_ceiling,
            rate_multiplier=req.rate_multiplier,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# =========================================================================
# Open Agentic Web: Validated Agent Tools, 5-Agent Orchestrator & Partner API
# =========================================================================

@app.get("/api/agent-tools")
def list_agent_tools() -> dict[str, Any]:
    tool_svc, orch = get_agent_services()
    return {
        "network": "plateletflow_central",
        "spec_profile": "World Wide Agentic Web MVP 0.3",
        "agents": orch.get_agents(),
        "tools": tool_svc.list_tools(),
    }


@app.post("/api/agent-tools/{tool_name}")
def invoke_agent_tool(
    tool_name: str,
    req: AgentToolInvokeRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    tool_svc, _ = get_agent_services()
    return tool_svc.execute_tool(
        tool_name,
        req.arguments,
        actor=actor,
        live_units=req.live_units,
    )


@app.post("/api/agents/run")
def run_agent_workflow(
    req: AgentWorkflowRunRequest,
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    _, orch = get_agent_services()
    return orch.run_workflow(
        query=req.query,
        actor=actor,
        origin_id=req.origin_id,
        destination_id=req.destination_id,
        risk_ceiling=req.risk_ceiling,
        rate_multiplier=req.rate_multiplier,
        confirmed_emergency=req.confirmed_emergency,
        stage_proposal=req.stage_proposal,
        live_units=req.live_units,
    )


@app.get("/api/partner-network/status")
def partner_network_status(
    partner_hospital_id: str = Query(default="ALL"),
    blood_group: str | None = Query(default=None),
    actor: ActorContext = Depends(resolve_actor),
) -> dict[str, Any]:
    tool_svc, _ = get_agent_services()
    return tool_svc.execute_tool(
        "request_partner_inventory",
        {"partner_hospital_id": partner_hospital_id, "blood_group": blood_group},
        actor=actor,
    )["result"]


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
