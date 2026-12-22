# PlateletFlow — The Agentic Blood Bank Network

**PlateletFlow** is a risk-aware inter-hospital platelet coordination platform built for the **Cognizant Open Agentic Web Challenge**, implementing the official **World Wide Agentic Web (WWAW) MVP Profile 0.3** specification ([cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web)).

It pairs an authoritative, deterministic **Poisson Stockout-Risk Veto Engine** (`KEEP`, `TRANSFER`, `REROUTE`, `PRIORITIZE`) with **5 specialised agents**, **11 validated website actions**, an independently hosted cross-origin **Partner Hospital Network**, a **publisher-funded free-tier Gemini (`gemini-3.5-flash-lite`) serverless proxy** (requiring **no visitor API key**), and strict human-in-the-loop approval gates.

> **Simulated & Reference Data Disclosure:** The 5 mapped Hyderabad blood centers (NIMS Punjagutta, Osmania Afzalgunj, Gandhi Musheerabad, CARE Banjara Hills, and Yashoda Somajiguda) use real WGS84 coordinates and live OSRM road driving ETAs purely as geospatial reference nodes. All platelet inventory counts, blood-group stock snapshots, expiry timelines, and 180-day demand histories are **simulated demonstration data**. PlateletFlow is a hackathon/research prototype and is **not connected to live hospital Laboratory Information Systems (LIS) or eRaktKosh production feeds**.

---

## Live Public Deployments (Verified HTTPS)

| Deployment | Public Website URL | Published Agent Network URL |
| :--- | :--- | :--- |
| **PlateletFlow Central** *(Primary Tryout)* | https://plateletflow-central.vercel.app | `https://plateletflow-central.vercel.app/plateletflow_central` |
| **Partner Hospital Network** *(CARE & Yashoda)* | https://plateletflow-partner-network.vercel.app | `https://plateletflow-partner-network.vercel.app/partner_hospital_network` |

- **Public Visitor Access (No BYOK Required):** Both sites use a publisher-funded router (`llm_router.publisher_funded: true`) at `https://plateletflow-central.vercel.app/api/llm` backed by server-side free-tier Gemini (`gemini-3.5-flash-lite`). Visitors can immediately chat with the agents without entering an API key; optional BYOK remains available in `⚙ AI model settings`.
- **Official Stage 1 Conformance:** Both URLs pass `conformance/check_site.mjs` (exit code `0`, zero warnings), including **`PASS P2 page.model`**, **`P4 page.asks`**, **`P5 page.partner`**, and **`P6 page.key`**. See [TESTING.md](TESTING.md).

---

## The Problem

Platelets have a 5–7 day shelf life, so conventional blood-bank redistribution policies follow **"Expiry-First"** heuristics: move the soonest-expiring unit whenever a donor hospital sits above a fixed static unit floor (e.g., 2 units).

In practice, that rule can create severe stockout risk at high-demand trauma centers:
- **Proof Scenario (NIMS Punjagutta → CARE Banjara Hills):** NIMS holds **3 units** (1 unit expiring in 10h, 12-hour expected demand λ = 1.5 units) while CARE holds **2 units** (λ = 0.35 units).
- **Baseline "Expiry-First+"** approves `TRANSFER` because NIMS stays at its 2-unit floor and transit time is under 10h.
- **Actual Risk Trade-off:** Removing that unit increases NIMS's 12-hour Poisson stockout probability from **19.1% → 44.2% (+25.1 percentage points)**—breaching the 35% safety ceiling—merely to reduce CARE's risk by **4.3 percentage points**.

---

## The Solution

PlateletFlow replaces blind expiry-first heuristics with two coupled layers:

1. **Authoritative Deterministic Decision Engine (`backend/engine.py` & mirrored browser fallback `frontend/src/utils/offlineEngineFallback.js`)**
   - Evaluates exact Poisson stockout probabilities $P(\text{Demand} \ge \text{Units})$ before and after transfer, factoring in real OSRM driving lockup time, shelf life, ABO/Rh compatibility, hard safety floor, and configurable risk ceiling (default 35%).
   - Produces four auditable decision states:
     - **`KEEP` (Origin Veto):** Blocks transfers that breach the donor risk ceiling or cause a larger donor risk rise than destination risk drop.
     - **`TRANSFER`:** Approves net-safe transfers when origin stays under its ceiling and hard floor.
     - **`REROUTE`:** Automatically identifies a safer alternative donor hospital across the network (e.g., Yashoda Somajiguda → CARE, net delta `-4.1 pts`) when the primary origin is vetoed.
     - **`PRIORITIZE`:** Supports confirmed destination emergencies while preserving the origin hard floor and explicit clinical sign-off.
2. **Open Agentic Web (WWAW MVP Profile 0.3) Multi-Hospital Layer**
   - Enables independent hospital websites to publish machine-readable manifests (`agent-manifest.json`, `*.network.json`, `links.json`, `.well-known/*`, `bridge/action-bridge.html`) and coordinate over HTTPS with visitor consent.
   - Wraps deterministic application services in 5 specialised agents and 11 validated tools so coordinators can query inventory, expiring stock, forecasts, partner hospitals, and transfer proposals in natural language while keeping all safety-critical math strictly deterministic.

---

## Architecture Summary

See [ARCHITECTURE.md](ARCHITECTURE.md) for full diagrams, data flow, and security controls.

### 5 Specialised Agents (`plateletflow_central`)
1. **`network_coordination_agent` (`front_man`):** Orchestrates user queries, delegates to the 4 internal specialists, discovers partner hospital networks, and requests cross-origin partner collaboration with explicit visitor consent.
2. **`inventory_intelligence_agent`:** Retrieves live/simulated hospital platelet inventory, ABO/Rh blood groups, SDP/RDP types, and approaching-expiry stock without inventing data.
3. **`demand_and_risk_agent`:** Retrieves `PoissonRegressor` 24h/72h/7d demand forecasts and exact 12-hour Poisson stockout risk metrics.
4. **`transfer_decision_agent`:** Invokes the deterministic transfer engine, stages proposals, and gates irreversible approvals/rejections behind browser `<dialog>` confirmation and RBAC checks.
5. **`expiry_prevention_agent`:** Identifies approaching-expiry units and evaluates redistribution against partner hospital demand while prioritising origin patient safety over wastage reduction.

### 11 Validated Website Actions (`frontend/public/site-actions.js`)

| Tool Name | Effect | Human Confirmation | Purpose |
| :--- | :--- | :--- | :--- |
| `get_hospital_inventory` | `read` | No | Retrieve hospital platelet units, ABO/Rh groups, SDP/RDP types, and expiry hours |
| `get_expiring_platelets` | `read` | No | List units approaching expiry with unit-level expiry classification |
| `get_hospital_demand` | `read` | No | Forecast 24h / 72h / 7d hospital platelet demand and uncertainty bands |
| `calculate_shortage_risk` | `read` | No | Compute exact 12-hour Poisson stockout probability and fragility score |
| `evaluate_transfer` | `read` | No | Run authoritative Baseline vs PlateletFlow 4-state evaluation (`KEEP`/`TRANSFER`/`REROUTE`/`PRIORITIZE`) |
| `find_partner_hospitals` | `read` | No | Discover published Open Agentic Web partner hospital networks |
| `request_partner_inventory` | `read` | No | Fetch structured partner inventory & donor surplus telemetry |
| `get_transfer_history` | `read` | No | Inspect staged proposals and 10-stage inter-hospital transfer records |
| `prepare_transfer_proposal` | `write` | No *(staging only)* | Stage a proposal with deterministic verdict and cold-chain feasibility check |
| `approve_transfer` | `irreversible` | **Required (`<dialog>` + RBAC)** | Approve an eligible proposal into the 10-stage transfer lifecycle (refuses `KEEP` vetoes) |
| `reject_transfer` | `irreversible` | **Required (`<dialog>`)** | Formally reject a proposal and record an immutable clinician audit entry |

---

## Clinical Safety & Security Mechanisms

- **Deterministic Authority:** Gemini interprets natural language, coordinates agents, invokes tools, and explains results—it **cannot** override a `KEEP` safety veto, modify inventory directly, bypass blood-group or expiry rules, or issue patient-specific transfusion prescriptions.
- **Irreversible Action Confirmation:** `approve_transfer` and `reject_transfer` are declared `effect: "irreversible"` and require an explicit browser `<dialog>` confirmation (`P4 page.asks: PASS`).
- **Cross-Origin Partner Consent:** Calling `partner_hospital_network` triggers a consent prompt naming the partner origin and estimated token payload (`P5 page.partner: PASS`).
- **Zero Key Exposure:** `GEMINI_API_KEY` is stored solely as a server-side Vercel environment variable, never bundled into frontend JS or public manifests (`F1 files.secrets: PASS`, `P6 page.key: PASS`), protected by origin allow-listing, free-tier model allow-listing, per-IP rate limiting (24 req/min, 150 req/hr), 128 KB payload limits, and 45s timeouts.
- **Graceful Degradation:** If Gemini free-tier quota is temporarily exhausted (`HTTP 429`) or unavailable, the proxy returns an honest plain-text error while every deterministic dashboard route (`/`, `/agents`, `/forecast`, `/transfers`, `/analytics`, `/network`, `/dispatch`, `/scenario-lab`, `/audit`) remains fully operational.

---

## Local Setup & Development

### Prerequisites
- Python 3.11+ (tested on Python 3.14)
- Node.js 22+ and npm

### 1. Backend (FastAPI + Deterministic `engine.py`)
```bash
cd backend
cp .env.example .env
pip install -r requirements.txt
python generate_data.py
pytest -v
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### 2. Frontend (`PlateletFlow Central`)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

### 3. Production Build & Rebuilding Official OAW Artifacts
```bash
cd frontend && npm run build

# Rebuild & verify official WWAW 0.3 manifests (requires cognizant-ai-labs/agentic-web)
node /path/to/agentic-web/skills/agentify-website/scripts/build_network.mjs frontend/public/plateletflow_central.hocon --manifest frontend/public/agent-manifest.json
node /path/to/agentic-web/skills/agentify-website/scripts/build_network.mjs frontend/public/partners/yashoda_care/partner_hospital_network.hocon --manifest frontend/public/partners/yashoda_care/agent-manifest.json
```

---

## Limitations & Disclaimer

1. **Simulated Hospital Data:** Inventory counts, expiry schedules, and demand histories are synthetic demonstration data modeled around 5 Hyderabad reference coordinates. Do not use for real clinical or transfusion decisions.
2. **Free-Tier Gemini Quotas:** Shared public visitor access runs on Google AI Studio Free Tier (`gemini-3.5-flash-lite`), which enforces per-project RPM/TPM/RPD limits and Google's free-tier data policy. Never enter real patient PHI.
3. **Static Production Mode:** On Vercel, the frontend operates with its exact deterministic Poisson engine fallback plus `/api/llm/*` serverless functions and optional Supabase Postgres persistence (with local IndexedDB fallback). Full Python FastAPI services (`backend/`) can optionally be hosted separately and wired via `VITE_API_URL`.

---

## Additional Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — Detailed system, agent, proxy, and cross-origin architecture
- [DEMO_SCRIPT.md](DEMO_SCRIPT.md) — 3-minute hackathon judge walkthrough script
- [TESTING.md](TESTING.md) — Automated test suite, live browser QA, and official Stage 1 conformance results
- [LICENSE](LICENSE) — MIT License (bundled `frontend/public/runtime/` under Apache 2.0; see `frontend/public/runtime/LICENSE.txt`)
