"""Regression tests for QA Priorities 1 & 2 (expiry consistency & 0-120h shelf-life validation)."""

from fastapi.testclient import TestClient
import pytest

from engine import evaluate_scenario
from main import app

client = TestClient(app)


def test_expiry_lockup_consistency_4min_vs_10h():
    """Priority 1: 4 min (0.067h) transit vs 10h expiry must be consistently shelf-life sufficient."""
    res = evaluate_scenario(
        origin_id="NIMS",
        origin_name="NIMS Blood Bank, Punjagutta",
        destination_id="CARE",
        destination_name="CARE Hospitals Blood Centre, Banjara Hills",
        origin_units=3,
        destination_units=2,
        origin_lambda_12h=1.5,
        destination_lambda_12h=0.35,
        unit_hours_to_expiry=10.0,
        transit_hours=4.0 / 60.0,
        unit_id="PLT-NIMS-01",
        unit_abo="O-",
    )
    assert res["constraints"]["shelf_life_sufficient"] is True
    assert res["in_transit_lockup"]["expiry_in_transit_ok"] is True
    assert res["in_transit_lockup"]["arrival_remaining_shelf_hours"] > 9.8
    # Still vetoed (KEEP) due to origin stockout risk ceiling, NOT expiry-in-transit!
    assert res["plateletflow_verdict"] == "KEEP"
    assert res["origin"]["exceeds_risk_ceiling"] is True


@pytest.mark.parametrize(
    "expiry_h,transit_h,expected_ok",
    [
        (10.0, 0.067, True),
        (10.0, 10.0, False),  # equal: meets expiry -> unsafe
        (2.0, 2.5, False),    # transit > expiry -> unsafe
        (0.0, 0.0, False),    # 0h expired unit -> never safe
        (0.0, 0.25, False),   # 0h expired unit -> never safe
    ],
)
def test_expiry_boundary_conditions(expiry_h: float, transit_h: float, expected_ok: bool):
    """Priority 1 boundary conditions: transit < expiry AND expiry > 0."""
    res = evaluate_scenario(
        origin_id="YASHODA",
        origin_name="Yashoda",
        destination_id="CARE",
        destination_name="CARE",
        origin_units=6,
        destination_units=1,
        origin_lambda_12h=0.92,
        destination_lambda_12h=0.85,
        unit_hours_to_expiry=expiry_h,
        transit_hours=transit_h,
    )
    assert res["constraints"]["shelf_life_sufficient"] is expected_ok
    assert res["in_transit_lockup"]["expiry_in_transit_ok"] is expected_ok
    if not expected_ok:
        assert res["plateletflow_verdict"] == "KEEP"


@pytest.mark.parametrize("valid_hours", [0, 0.0, 0.5, 24, 120, 120.0])
def test_api_shelf_life_accepts_valid_0_to_120(valid_hours):
    """Priority 2: Backend Pydantic accepts valid boundary values 0 and 120 hours."""
    resp = client.post(
        "/api/evaluate",
        json={
            "origin_id": "NIMS",
            "destination_id": "CARE",
            "unit_hours_to_expiry": valid_hours,
        },
    )
    assert resp.status_code == 200


@pytest.mark.parametrize("invalid_hours", [-1, -0.5, 120.1, 121, 200, "abc"])
def test_api_shelf_life_rejects_out_of_range_and_non_numeric(invalid_hours):
    """Priority 2: Backend Pydantic rejects negative, >120h (121, 200), and non-numeric values."""
    resp = client.post(
        "/api/evaluate",
        json={
            "origin_id": "NIMS",
            "destination_id": "CARE",
            "unit_hours_to_expiry": invalid_hours,
        },
    )
    assert resp.status_code == 422

    cc_resp = client.post(
        "/api/cold-chain/evaluate",
        json={
            "hours_to_expiry": invalid_hours,
            "estimated_transit_minutes": 15.0,
        },
    )
    assert cc_resp.status_code == 422
