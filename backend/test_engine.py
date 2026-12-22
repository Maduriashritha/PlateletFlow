"""Unit and integration tests for PlateletFlow ML + Exact Poisson Engine & API (5 Real Hyderabad Blood Centers)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from engine import DATA_DIR, PlateletFlowEngine, evaluate_scenario, stockout_risk
from generate_data import generate_all
from main import app


@pytest.fixture(scope="session")
def engine() -> PlateletFlowEngine:
    """Regenerate real 5-hospital Hyderabad datasets and return a fitted PlateletFlowEngine."""
    generate_all(DATA_DIR)
    return PlateletFlowEngine(data_dir=DATA_DIR, verbose=True)


def test_proof_scenario_baseline_transfer_vs_plateletflow_keep() -> None:
    """Proof scenario:
    NIMS Punjagutta (Trauma, 3 units, 1 expiring in 10h, 12h demand mean = 1.5)
    vs CARE Banjara Hills (2 units, 2h transit, 12h demand mean = 0.35).
    """
    result = evaluate_scenario(
        origin_id="NIMS",
        origin_name="NIMS Blood Bank, Punjagutta",
        destination_id="CARE",
        destination_name="CARE Hospitals Blood Centre, Banjara Hills",
        origin_units=3,
        destination_units=2,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=2.0,
        unit_id="PLT-NIMS-01",
        unit_abo="O",
        dest_abo=None,
        hard_floor=2,
        risk_ceiling=0.35,
        rate_multiplier=1.0,
        confirmed_emergency=False,
    )

    assert result["baseline_verdict"] == "TRANSFER"
    assert round(result["origin"]["stockout_risk_before_pct"], 1) == 19.1
    assert round(result["origin"]["stockout_risk_after_pct"], 1) == 44.2
    assert result["origin"]["exceeds_risk_ceiling"] is True

    assert result["destination"]["stockout_risk_before_pct"] == pytest.approx(4.87, abs=0.05)
    assert result["destination"]["stockout_risk_after_pct"] == pytest.approx(0.55, abs=0.05)

    assert result["plateletflow_verdict"] == "KEEP"
    assert result["diverged"] is True
    assert result["in_transit_lockup"]["expiry_in_transit_ok"] is True
    assert result["in_transit_lockup"]["arrival_remaining_shelf_hours"] == pytest.approx(8.0, abs=0.05)
    assert result["fragility"]["after_score"] >= 80


def test_confirmed_emergency_at_b_flips_verdict_to_prioritize() -> None:
    """Setting confirmed_emergency=True flips PlateletFlow to PRIORITIZE while keeping hard floor."""
    result = evaluate_scenario(
        origin_id="NIMS",
        origin_name="NIMS Blood Bank, Punjagutta",
        destination_id="CARE",
        destination_name="CARE Hospitals Blood Centre, Banjara Hills",
        origin_units=3,
        destination_units=2,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=0.22,
        unit_id="PLT-NIMS-01",
        unit_abo="O",
        hard_floor=2,
        risk_ceiling=0.35,
        rate_multiplier=1.0,
        confirmed_emergency=True,
    )

    assert result["plateletflow_verdict"] == "PRIORITIZE"
    assert result["origin"]["units_after"] == 2
    assert result["constraints"]["origin_stays_above_hard_floor"] is True


def test_reroute_finds_safe_alternative_donor(engine: PlateletFlowEngine) -> None:
    """When NIMS -> CARE is vetoed (KEEP), PlateletFlow finds a safe REROUTE alternative donor."""
    result = engine.evaluate(
        origin_id="NIMS",
        destination_id="CARE",
        origin_units=3,
        destination_units=2,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=0.22,
        risk_ceiling=0.35,
        rate_multiplier=1.0,
        confirmed_emergency=False,
    )

    assert result["plateletflow_verdict"] == "KEEP"
    assert result["network_verdict"] == "REROUTE"
    assert result["reroute_alternative"] is not None
    assert result["reroute_alternative"]["donor_id"] in ("YASHODA", "GANDHI", "OSMANIA")
    assert result["reroute_alternative"]["net_system_risk_delta_points"] < 0


def test_osrm_transit_expiry_lockup_violation() -> None:
    """If real OSRM driving duration >= unit expiry, both policies block due to expiry-in-transit."""
    result = evaluate_scenario(
        origin_id="YASHODA",
        origin_name="Yashoda Hospitals Blood Centre, Somajiguda",
        destination_id="OSMANIA",
        destination_name="Osmania General Hospital Blood Bank, Afzalgunj",
        origin_units=6,
        destination_units=2,
        origin_lambda_12h=0.45,
        destination_lambda_12h=1.25,
        unit_hours_to_expiry=0.40,
        transit_hours=0.55,
        unit_abo="O",
    )
    assert result["baseline_verdict"] == "KEEP"
    assert result["plateletflow_verdict"] == "KEEP"
    assert result["in_transit_lockup"]["expiry_in_transit_ok"] is False


def test_ml_forecaster_and_5_real_hospitals(engine: PlateletFlowEngine) -> None:
    """Verify 5 real Hyderabad blood centers and PoissonRegressor held-out metrics."""
    expected_ids = {"NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"}
    assert set(engine.hospitals_by_id.keys()) == expected_ids
    assert len(engine.demand_df) == 180 * 2 * 5
    assert engine.metrics.mae > 0
    assert engine.metrics.rmse > 0

    lambdas = engine.forecaster.hospital_mean_lambdas
    assert lambdas["NIMS"] > lambdas["GANDHI"] > lambdas["CARE"]


def test_monte_carlo_kill_test_and_30day_simulation(engine: PlateletFlowEngine) -> None:
    """Verify 200-scenario kill-test and 30-day seeded simulation scoreboard."""
    kt = engine.run_kill_test(n_scenarios=200, seed=42)
    assert kt["total_scenarios"] == 200
    assert 0.0 < kt["divergence_pct"] <= 100.0
    assert kt["harmful_transfers_blocked"] > 0

    sim = engine.run_30day_simulation(days=30, seed=42)
    assert sim["days"] == 30
    assert sim["shifts"] == 60
    assert len(sim["daily_series"]) == 30
    assert sim["scoreboard"]["vetoed_harmful_transfers"] >= 0


def test_fastapi_endpoints_5_hospitals() -> None:
    """Verify all FastAPI endpoints work end-to-end with the 5 real Hyderabad centers."""
    with TestClient(app) as client:
        health_resp = client.get("/api/health")
        assert health_resp.status_code == 200
        assert health_resp.json()["hospitals_loaded"] == 5

        presets_resp = client.get("/api/presets")
        assert presets_resp.status_code == 200
        hospitals = presets_resp.json()["hospitals"]
        assert len(hospitals) == 5
        for h in hospitals:
            assert 17.3 <= h["lat"] <= 17.6
            assert 78.3 <= h["lng"] <= 78.7

        eval_resp = client.post(
            "/api/evaluate",
            json={
                "origin_id": "NIMS",
                "destination_id": "CARE",
                "origin_units": 3,
                "destination_units": 2,
                "origin_lambda_12h": 1.5,
                "destination_lambda_12h": 0.35,
                "unit_hours_to_expiry": 10.0,
                "transit_hours": 0.25,
                "risk_ceiling": 0.35,
                "rate_multiplier": 1.0,
                "confirmed_emergency": False,
            },
        )
        assert eval_resp.status_code == 200
        ev = eval_resp.json()
        assert ev["plateletflow_verdict"] == "KEEP"
        assert ev["network_verdict"] == "REROUTE"
        assert ev["reroute_alternative"] is not None

        scan_resp = client.get("/api/network-scan?risk_ceiling=0.35&rate_multiplier=1.0")
        assert scan_resp.status_code == 200
        scan = scan_resp.json()
        assert len(scan["hospitals"]) == 5
        assert scan["summary"]["total_pairs"] == 20  # 5 x 4 directed pairs

        sim_resp = client.get("/api/simulation-30d?days=30&seed=42")
        assert sim_resp.status_code == 200
        assert sim_resp.json()["days"] == 30

        kt_resp = client.get("/api/kill-test")
        assert kt_resp.status_code == 200
        assert kt_resp.json()["total_scenarios"] == 200


def test_stockout_risk_edge_cases() -> None:
    from engine import is_abo_compatible

    assert stockout_risk(0, 1.5) == 1.0
    assert stockout_risk(3, 0.0) == 0.0
    assert stockout_risk(3, 1.5) == pytest.approx(0.191153, abs=1e-5)
    assert stockout_risk(2, 1.5) == pytest.approx(0.442175, abs=1e-5)

    # Full 8-group ABO/Rh compatibility checks
    assert is_abo_compatible("O-", "O-") is True
    assert is_abo_compatible("O-", "AB+") is True
    assert is_abo_compatible("O+", "O-") is False
    assert is_abo_compatible("A+", "AB+") is True
    assert is_abo_compatible("A+", "AB-") is False
    assert is_abo_compatible("A-", "AB-") is True
    assert is_abo_compatible("B-", "A+") is False


def test_math_audit_determinism_and_numerical_stability(engine: PlateletFlowEngine) -> None:
    """Part 3 mathematical audit: determinism, NaN/Inf guards, clamping, lockup monotonicity, compatibility tiers."""
    from engine import assess_platelet_compatibility, lockup_adjusted_dest_risk

    # Non-finite and negative demand guards
    with pytest.raises(ValueError):
        stockout_risk(3, float("nan"))
    with pytest.raises(ValueError):
        stockout_risk(3, float("inf"))
    with pytest.raises(ValueError):
        stockout_risk(3, -0.5)
    assert stockout_risk(0, 0.0) == 0.0
    assert stockout_risk(1000, 500.0) >= 0.0

    # units_after clamped at 0 when origin has 0 units
    zero_res = evaluate_scenario(
        origin_id="NIMS",
        origin_name="NIMS",
        destination_id="CARE",
        destination_name="CARE",
        origin_units=0,
        destination_units=2,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=0.2,
    )
    assert zero_res["origin"]["units_after"] == 0
    assert zero_res["plateletflow_verdict"] == "KEEP"

    # Two-phase lockup monotonicity: longer transit yields higher lockup-adjusted destination risk
    r_short = lockup_adjusted_dest_risk(2, 1.0, 0.2)
    r_long = lockup_adjusted_dest_risk(2, 1.0, 8.0)
    assert r_long > r_short

    # Platelet clinical compatibility tier metadata
    assert assess_platelet_compatibility("O-", "O-")["tier"] == "ABO_IDENTICAL"
    assert assess_platelet_compatibility("O-", "A+")["tier"] == "MINOR_INCOMPATIBLE_REVIEW"
    assert assess_platelet_compatibility("O+", "O-")["tier"] == "INCOMPATIBLE"

    # Determinism: 5 identical runs yield bit-for-bit identical evaluation results
    runs = [
        engine.evaluate(
            origin_id="NIMS",
            destination_id="CARE",
            origin_units=3,
            destination_units=2,
            origin_lambda_12h=1.5,
            destination_lambda_12h=0.35,
            unit_hours_to_expiry=10.0,
            transit_hours=0.22,
        )
        for _ in range(5)
    ]
    for r in runs[1:]:
        assert r == runs[0]

    # Emergency at hard floor still discovers safe REROUTE donor
    emg_floor = engine.evaluate(
        origin_id="NIMS",
        destination_id="CARE",
        origin_units=2,
        destination_units=1,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=0.22,
        confirmed_emergency=True,
    )
    assert emg_floor["plateletflow_verdict"] == "KEEP"
    assert emg_floor["network_verdict"] == "REROUTE"
    assert emg_floor["reroute_alternative"] is not None

    # 30-day simulation tracks emergency_delays
    sim = engine.run_30day_simulation(days=30, seed=42)
    assert "baseline_emergency_delays" in sim["scoreboard"]
    assert "plateletflow_emergency_delays" in sim["scoreboard"]
