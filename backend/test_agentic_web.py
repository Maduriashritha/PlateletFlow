"""Automated Tests for Stage 3 (11 Validated Agent Tools) & Stage 4 (5 Specialised Agents)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from main import app

client = TestClient(app)
ADMIN_HDRS = {"X-App-Mode": "DEMO", "X-Demo-Role": "network_admin"}
STAFF_CARE_HDRS = {"X-App-Mode": "DEMO", "X-Demo-Role": "blood_bank_staff", "X-Demo-Hospital": "CARE"}


def test_agent_tools_catalog_and_read_tools() -> None:
    cat = client.get("/api/agent-tools")
    assert cat.status_code == 200
    body = cat.json()
    assert len(body["agents"]) == 5
    tool_names = {t["name"] for t in body["tools"]}
    expected = {
        "get_hospital_inventory",
        "get_expiring_platelets",
        "get_hospital_demand",
        "calculate_shortage_risk",
        "evaluate_transfer",
        "find_partner_hospitals",
        "request_partner_inventory",
        "prepare_transfer_proposal",
        "approve_transfer",
        "reject_transfer",
        "get_transfer_history",
    }
    assert expected.issubset(tool_names)

    # Read tools execute against real backend services
    inv = client.post("/api/agent-tools/get_hospital_inventory", json={"arguments": {"hospital_id": "NIMS"}})
    assert inv.status_code == 200
    assert inv.json()["result"]["ok"] is True
    assert inv.json()["result"]["available_units"] >= 1

    exp = client.post("/api/agent-tools/get_expiring_platelets", json={"arguments": {"max_hours_to_expiry": 24}})
    assert exp.status_code == 200
    assert exp.json()["result"]["ok"] is True

    dem = client.post("/api/agent-tools/get_hospital_demand", json={"arguments": {"hospital_id": "NIMS", "horizon": "24h"}})
    assert dem.status_code == 200
    assert dem.json()["result"]["ok"] is True

    risk = client.post("/api/agent-tools/calculate_shortage_risk", json={"arguments": {"hospital_id": "NIMS"}})
    assert risk.status_code == 200
    assert risk.json()["result"]["stockout_risk_pct"] > 0

    partners = client.post("/api/agent-tools/find_partner_hospitals", json={"arguments": {}})
    assert partners.status_code == 200
    assert partners.json()["result"]["partner_count"] >= 1

    p_inv = client.post("/api/agent-tools/request_partner_inventory", json={"arguments": {"partner_hospital_id": "ALL"}})
    assert p_inv.status_code == 200
    assert p_inv.json()["result"]["responding_network"] == "partner_hospital_network"


def test_transfer_proposal_human_approval_and_keep_veto_cannot_be_bypassed() -> None:
    # Proof case NIMS -> CARE produces KEEP veto with safe REROUTE
    prep = client.post(
        "/api/agent-tools/prepare_transfer_proposal",
        headers=ADMIN_HDRS,
        json={
            "arguments": {
                "origin_id": "NIMS",
                "destination_id": "CARE",
                "origin_units": 3,
                "destination_units": 2,
                "origin_lambda_12h": 1.5,
                "destination_lambda_12h": 0.35,
                "unit_hours_to_expiry": 10.0,
            }
        },
    )
    assert prep.status_code == 200
    prop = prep.json()["result"]["proposal"]
    pid = prop["proposal_id"]
    assert prop["plateletflow_verdict"] == "KEEP"
    assert prop["safety_vetoed"] is True

    # 1. Attempting approval WITHOUT human_confirmed=True MUST fail
    no_confirm = client.post(
        "/api/agent-tools/approve_transfer",
        headers=ADMIN_HDRS,
        json={"arguments": {"proposal_id": pid, "human_confirmed": False}},
    )
    assert no_confirm.status_code == 200
    assert no_confirm.json()["result"]["ok"] is False

    # 2. Attempting direct approval of KEEP-vetoed proposal MUST be refused (safety constraint cannot be bypassed!)
    bypass = client.post(
        "/api/agent-tools/approve_transfer",
        headers=ADMIN_HDRS,
        json={"arguments": {"proposal_id": pid, "human_confirmed": True, "use_reroute": False}},
    )
    assert bypass.status_code == 200
    assert bypass.json()["result"]["ok"] is False
    assert "KEEP" in bypass.json()["result"]["reason"]

    # 3. Rejection with human_confirmed=True succeeds
    rej = client.post(
        "/api/agent-tools/reject_transfer",
        headers=ADMIN_HDRS,
        json={"arguments": {"proposal_id": pid, "human_confirmed": True, "reason": "Origin trauma reserve protected."}},
    )
    assert rej.status_code == 200
    assert rej.json()["result"]["ok"] is True
    assert rej.json()["result"]["proposal"]["status"] == "REJECTED"

    # 4. Safe TRANSFER (YASHODA -> CARE) CAN be approved by authorised admin with human_confirmed=True
    safe_prep = client.post(
        "/api/agent-tools/prepare_transfer_proposal",
        headers=ADMIN_HDRS,
        json={
            "arguments": {
                "origin_id": "YASHODA",
                "destination_id": "CARE",
                "origin_units": 6,
                "destination_units": 1,
                "origin_lambda_12h": 0.5,
                "destination_lambda_12h": 1.2,
                "unit_hours_to_expiry": 18.0,
            }
        },
    ).json()["result"]["proposal"]
    assert safe_prep["plateletflow_verdict"] == "TRANSFER"

    # Unauthorised CARE staff cannot approve YASHODA transfer (403)
    unauth = client.post(
        "/api/agent-tools/approve_transfer",
        headers=STAFF_CARE_HDRS,
        json={"arguments": {"proposal_id": safe_prep["proposal_id"], "human_confirmed": True}},
    )
    assert unauth.status_code == 403

    # Authorised admin with human_confirmed=True succeeds and creates atomic transfer
    approved = client.post(
        "/api/agent-tools/approve_transfer",
        headers=ADMIN_HDRS,
        json={"arguments": {"proposal_id": safe_prep["proposal_id"], "human_confirmed": True}},
    )
    assert approved.status_code == 200
    assert approved.json()["result"]["ok"] is True
    assert approved.json()["result"]["atomic_transfer"]["transfer_id"].startswith("TRF-")


def test_multi_agent_orchestrator_workflows() -> None:
    # Cross-hospital safe transfer discovery
    r1 = client.post(
        "/api/agents/run",
        headers=ADMIN_HDRS,
        json={
            "query": "Find a safe transfer destination for NIMS to CARE",
            "origin_id": "NIMS",
            "destination_id": "CARE",
            "stage_proposal": True,
        },
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert len(b1["trace"]) >= 5
    assert len(b1["cross_network_messages"]) == 1
    assert b1["proposal"] is not None
    assert b1["evaluation"] is not None

    # Expiry prevention query
    r2 = client.post(
        "/api/agents/run",
        headers=ADMIN_HDRS,
        json={"query": "Which platelet units are approaching expiry?"},
    )
    assert r2.status_code == 200
    assert r2.json()["workflow_type"] == "EXPIRY_PREVENTION_COORDINATION"
    assert len(r2.json()["cross_network_messages"]) == 1

    # History query
    r3 = client.post(
        "/api/agents/run",
        headers=ADMIN_HDRS,
        json={"query": "Show pending transfer proposals"},
    )
    assert r3.status_code == 200
    assert r3.json()["workflow_type"] == "TRANSFER_HISTORY"
