# PlateletFlow — Testing, QA & Open Agentic Web Conformance Report

This document records the **actual executed tests, build checks, live browser verifications, and official Open Agentic Web (WWAW MVP Profile 0.3) Stage 1 conformance results** for PlateletFlow. No results are fabricated or extrapolated.

> **Simulated Data Notice:** All backend test fixtures, 180-day demand histories, 21 platelet units, and 5 Hyderabad blood-center stock snapshots are simulated demonstration datasets. Real WGS84 coordinates and live OSRM road driving ETAs are used strictly as geospatial references.

---

## 1. Automated Backend Test Suite (`pytest -v`)

Executed in `backend/` on Python 3.14.7 (`pytest 9.2.0`):

- **Result:** **`20 passed in 31.36s`** (0 failed, 0 skipped)
- **Covered Suites:**
  - `test_engine.py` (9 tests):
    - Exact proof scenario (`NIMS → CARE`: Baseline `TRANSFER`, Origin risk `19.1% → 44.2%`, Destination risk drops, PlateletFlow `KEEP` veto).
    - Confirmed emergency at destination flips verdict to `PRIORITIZE` while preserving origin hard floor.
    - Safer alternative donor `REROUTE` discovery.
    - OSRM transit lockup & expiry-in-transit violation checks.
    - `PoissonRegressor` ML forecaster metrics & 5 Hyderabad reference hospitals.
    - 200-scenario Monte Carlo kill-test & 30-day seeded simulation reproducibility.
    - FastAPI endpoints, boundary conditions, determinism, and numerical stability.
  - `test_platform_modules.py` (8 tests):
    - RBAC roles & facility-level isolation.
    - 24h / 72h / 7d demand forecasting & model comparison.
    - Unit-level expiry intelligence & confirmed-disposal wastage RBAC.
    - 3-state cold-chain feasibility (`FEASIBLE`, `REQUIRES_VERIFICATION`, `INFEASIBLE`).
    - 10-stage transfer lifecycle & anti-double-allocation locks.
    - Network analytics KPIs, isolated Scenario Lab save/replay, and grounded read-only assistant guardrails.
  - `test_agentic_web.py` (3 tests):
    - 11-tool catalog & read tool validation.
    - Transfer proposal staging, human approval, and unbypassable `KEEP` safety veto enforcement.
    - Multi-agent orchestrator workflows.

---

## 2. Frontend Production Build & Artifact Validation

- **Frontend Production Build (`cd frontend && npm run build`):** Exit code `0` (`vite v6.4.6`, 2,107 modules transformed, `dist/index.html` + CSS/JS bundles built cleanly).
- **Official OAW Network Compiler (`build_network.mjs --check`):**
  - Central (`plateletflow_central.hocon` + `agent-manifest.json`): **0 errors, 0 warnings** (5 agents, 11 website toolbox actions, 1 HTTPS partner peer).
  - Partner (`partner_hospital_network.hocon` + `agent-manifest.json`): **0 errors, 0 warnings** (2 agents, 2 read-only website toolbox actions).
- **Cross-Origin Peer Verification (`check_partner.mjs`):**
  - `https://plateletflow-partner-network.vercel.app/partner_hospital_network` called from `https://plateletflow-central.vercel.app`: **PASS** (`7/7` public files HTTP `200` with CORS).
  - `https://plateletflow-central.vercel.app/plateletflow_central` called from any origin: **PASS** (`7/7` public files HTTP `200` with CORS).
- **Published Manifest & Secret Hygiene Scan:**
  - Zero `localhost` or `127.0.0.1` references in published Central or Partner manifests, HOCON, network JSON, `.well-known/*`, `bridge/*`, or `site-actions.js`.
  - Zero API keys (`AIza*`, `sk-*`, `otk_*`, `sb_secret_*`) found in tracked source, docs, or published files.

---

## 3. Official Open Agentic Web Stage 1 Conformance Results

Executed using the official checker (`cognizant-ai-labs/agentic-web/conformance/check_site.mjs`) **without `--scripted-only`** against both live production HTTPS URLs. Verbatim logs are archived in [conformance_reports/central_stage1_report.txt](conformance_reports/central_stage1_report.txt) and [conformance_reports/partner_stage1_report.txt](conformance_reports/partner_stage1_report.txt).

### A. PlateletFlow Central — `https://plateletflow-central.vercel.app/`
- **Overall Result:** **`PASS`** (Exit code `0`, Try 1 of 3, `23s`, 0 warnings)
- **Published File Checks (21/21 PASS):**
  - `S1 site.url`: **PASS** (`https://plateletflow-central.vercel.app/agent-manifest.json`)
  - `S2 site.https`: **PASS**
  - `M1 manifest.read` – `M5 manifest.peer_policy`: **PASS** (`Access-Control-Allow-Origin: *`, `default_router: https://plateletflow-central.vercel.app/api/llm`, `publisher_funded: true`, `allowed_peers` = 1 partner origin)
  - `L1 links.read`: **PASS**
  - `N1 network.read` – `N12 network.coded_tools`: **PASS** (5 agents, 11 grounded website actions, HTTPS partner URL, deny-by-default private context)
  - `F1 files.secrets`: **PASS** (0 keys in public files)
  - `R1 runtime.reference`: **PASS**
- **Live Browser Page Checks (6/6 PASS):**
  - `P1 page.runs`: **PASS** (14 model requests via `network_coordination_agent` & `transfer_decision_agent`, no visitor key typed)
  - `P2 page.model`: **PASS** (`https://plateletflow-central.vercel.app` answered HTTP `200` with live `gemini-3.5-flash-lite` reply)
  - `P3 page.grounded`: **PASS** (`website_find_partner_hospitals` offered, called, and returned)
  - `P4 page.asks`: **PASS** (both `website_approve_transfer` and `website_reject_transfer` opened confirmation `<dialog>` prompts first; declining sent nothing)
  - `P5 page.partner`: **PASS** (prompted visitor before contacting `partner_hospital_network`; declining sent nothing)
  - `P6 page.key`: **PASS** (no key typed; no key leaked)
- **INFO Notes Reported Separately from PASS:**
  - `M4` INFO: *"The site pays for the default model (publisher_funded), so a visitor needs no key."*
  - `P3` INFO: The automated checker's scripted turns reached `network_coordination_agent` and `transfer_decision_agent` and did not need to invoke the other 3 specialists during Stage 1's turn budget (does not affect `PASS`).

### B. Partner Hospital Network — `https://plateletflow-partner-network.vercel.app/`
- **Overall Result:** **`PASS`** (Exit code `0`, Try 1 of 3, 0 warnings)
- **Published File Checks (21/21 PASS):** `S1–S2`, `M1–M5`, `L1`, `N1–N12`, `F1`, `R1` all **PASS**.
- **Live Browser Page Checks:**
  - `P1 page.runs`: **PASS** (5 model requests via `partner_hospital_coordinator`, no visitor key typed)
  - `P2 page.model`: **PASS** (`https://plateletflow-central.vercel.app` answered HTTP `200` to the Partner site's request via shared router)
  - `P3 page.grounded`: **PASS** (`website_get_partner_demand_risk` offered, called, and returned)
  - `P5 page.partner`: **PASS** (no downstream partner)
  - `P6 page.key`: **PASS** (no key typed; no key leaked)
- **INFO Checks Reported Separately from PASS:**
  - `P4 page.asks`: **INFO** (Partner network exposes only read-only actions—no irreversible actions to prompt for).

---

## 4. Serverless Gemini Proxy & Live No-BYOK Visitor Browser QA

### Serverless Proxy Verification (`https://plateletflow-central.vercel.app/api/llm/*`)
- `GET /api/llm/health`: HTTP `200` → `{"ok":true,"provider":"google-gemini-free-tier","publisher_funded":true,"configured":true,"model":"gemini-3.5-flash-lite"}`
- `GET /api/llm/models`: HTTP `200` → OpenAI-compatible model list restricted to free-tier Gemini models.
- `POST /api/llm/chat/completions` (`stream: false`, Central origin): HTTP `200`, `X-Nsdeploy-LLM-Route: publisher-funded-gemini`, live `gemini-3.5-flash-lite` response.
- `POST /api/llm/chat/completions` (`stream: true`, Partner origin): HTTP `200`, `Content-Type: text/event-stream`, `Access-Control-Allow-Origin: https://plateletflow-partner-network.vercel.app`, live streamed SSE chunks.
- Unauthorized origin (`https://evil-scraper.example`): HTTP **`403`** blocked.

### Fresh-Session Public Visitor QA (Zero API Key Entered)
- **PlateletFlow Central (`/`):**
  - Loaded HTTP `200`, `0` console errors, `0` failed requests, `0` localhost requests.
  - All 4 deterministic states verified (`REROUTE`, `KEEP`, `PRIORITIZE`, `TRANSFER`) and all 4 Scenario Preset dropdown options verified.
  - Live natural-language expiry + transfer query executed with **zero API key** (`network_coordination_agent` → `expiry_prevention_agent` → `website_get_expiring_platelets` & `website_evaluate_transfer`), returning exact grounded metrics (`PLT-NIMS-01` 10h, `KEEP` veto `19.1% → 44.2%`, recommended Yashoda `REROUTE` `-4.1 pts`).
  - Live Partner Hospital Network query triggered explicit Partner Consent card; clicking **Allow** executed cross-origin `partner_hospital_network` tools and returned CARE (2u, `4.9%`, 0 safe surplus) and Yashoda (6u, `0.0%`, 4 safe surplus).
- **Agent Control Center (`/agents`):**
  - Central `200 PUBLIC`, Cross-Origin Partner `CORS LIVE`, `KEEP` safety veto refused bypass (`Safety Constraint Enforced`), Safe `TRANSFER` human approval created `TRF-...`.
- **All Secondary SPA Routes (`/forecast`, `/transfers`, `/analytics`, `/network`, `/dispatch`, `/scenario-lab`, `/audit`):**
  - All verified HTTP `200` on direct load and SPA navigation with `0` console errors and `0` HTTP 4xx/5xx errors (including `/network` rendering all 5 center cards, Leaflet map, and 20 ranked corridors).
- **Partner Hospital Network (`https://plateletflow-partner-network.vercel.app/`):**
  - Loaded HTTP `200`, `0` console errors, `0` failed requests; direct no-BYOK query returned CARE & Yashoda inventory in `10.3s` via `website_get_partner_inventory`.
- **Key Isolation:** `0` occurrences of `GEMINI_API_KEY` or `AIza` observed in DOM, execution logs, or outgoing browser network headers across both origins.
