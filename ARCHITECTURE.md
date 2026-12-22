# PlateletFlow — System & Agentic Architecture

This document describes the technical architecture of **PlateletFlow — The Agentic Blood Bank Network** as deployed on public HTTPS for the Cognizant Open Agentic Web Challenge (WWAW MVP Profile 0.3).

> **Data Provenance Disclosure:** All 5 Hyderabad blood centers (NIMS Punjagutta, Osmania Afzalgunj, Gandhi Musheerabad, CARE Banjara Hills, Yashoda Somajiguda) serve as geospatial reference nodes using real WGS84 coordinates and live OSRM driving times. Platelet inventory units, blood groups, and historical demand logs are **simulated demonstration fixtures**—not live hospital LIS feeds.

---

## 1. High-Level System Topology

```mermaid
flowchart TB
    Visitor["Public Visitor / Judge Browser<br/>(No API Key Required; Optional BYOK)"]

    subgraph CentralOrigin["Origin 1: https://plateletflow-central.vercel.app"]
        SPA["React 18 + Vite + Tailwind + Leaflet + Recharts<br/>9 Clinical Routes (/, /agents, /forecast, /transfers, /analytics, /network, /dispatch, /scenario-lab, /audit)"]
        OAW["Official WWAW 0.3 Browser Runtime (#agent-app)<br/>frontend/public/runtime/"]
        ManifestC["Published OAW Artifacts<br/>agent-manifest.json · plateletflow_central.network.json<br/>links.json · .well-known/* · bridge/*"]
        ActionsC["11 Validated Site Actions<br/>site-actions.js (read / write / irreversible)"]
        DetEngine["Authoritative Deterministic Engine<br/>Exact Poisson Stockout Risk · 4-State Verdict<br/>(backend/engine.py + browser fallback)"]
        Proxy["Vercel Node.js Serverless Router<br/>/api/llm/chat/completions · /models · /health<br/>Origin Allow-List · Rate Limit · Free-Tier Model Guard"]
        SPA --- OAW
        OAW --- ManifestC
        OAW --- ActionsC
        ActionsC --- DetEngine
        OAW -- "publisher_funded: true<br/>(No visitor key sent)" --> Proxy
    end

    subgraph PartnerOrigin["Origin 2: https://plateletflow-partner-network.vercel.app"]
        ManifestP["Published Partner OAW Artifacts<br/>agent-manifest.json · partner_hospital_network.network.json<br/>bridge/action-bridge.html · bridge/bridge-actions.js"]
        PartnerAgents["2 Partner Agents<br/>partner_hospital_coordinator · partner_inventory_analyst"]
        PartnerTools["2 Read-Only Partner Actions<br/>get_partner_inventory · get_partner_demand_risk"]
        ManifestP --- PartnerAgents --- PartnerTools
    end

    Gemini["Google Gemini API (Free Tier)<br/>generativelanguage.googleapis.com/v1beta/openai<br/>Model: gemini-3.5-flash-lite"]
    DB["Data Layer<br/>Supabase Postgres (RLS) / Local IndexedDB / Manual Mode"]

    Visitor --> SPA
    Proxy -- "Server-side GEMINI_API_KEY<br/>SSE Stream Passthrough" --> Gemini
    OAW -- "Explicit Visitor Consent (P5)<br/>CORS HTTPS + Action Bridge iframe" --> PartnerOrigin
    PartnerOrigin -- "publisher_funded shared router<br/>(CORS-allowed Partner origin)" --> Proxy
    DetEngine --- DB
```

---

## 2. Authoritative Deterministic Decision Engine

The deterministic mathematical engine (`backend/engine.py` for FastAPI and mirrored identically in `frontend/src/utils/offlineEngineFallback.js` for standalone static HTTPS) is the **sole authoritative decision-maker** for clinical transfer safety.

### Mathematical Formulation
- **Demand Forecast ($\lambda_{12h}$):** Trained via `scikit-learn` `PoissonRegressor` on 180 days of synthetic 12-hour hospital platelet demand logs (weekday/weekend seasonality, surgery flags, trauma spikes), scaled by the operator's live demand stress multiplier (`0.5x–2.5x`).
- **Exact Stockout Probability:** For a hospital with $u$ compatible units and effective 12-hour demand mean $\lambda$, stockout risk is computed via exact Poisson upper tail $P(D \ge u) = 1 - \sum_{k=0}^{u-1} e^{-\lambda}\frac{\lambda^k}{k!}$.
- **In-Transit Lockup & Expiry Check:** Real OSRM road driving duration (`transit_hours`, with Haversine offline fallback) must satisfy `transit_hours < unit_hours_to_expiry`, and donor stock after transfer must satisfy `origin_units - 1 >= hard_floor` (default `2` units).

### Four Authoritative Decision States
1. **`KEEP` (Origin Safety Veto):** Fires if transferring 1 unit breaches `hard_floor`, expires in transit, pushes origin post-transfer stockout risk above `risk_ceiling` (default `35%`), or increases origin risk by at least as much as destination risk drops (`origin_rise >= dest_drop`).
2. **`TRANSFER`:** Fires when ABO/Rh compatibility, shelf life, and hard floor hold, origin post-transfer risk stays `<= risk_ceiling`, and `dest_drop > origin_rise`.
3. **`REROUTE`:** When the requested origin is vetoed (`KEEP`), the network scans all other Hyderabad centers for an alternative donor whose transfer stays under `risk_ceiling` and produces a net system risk reduction (e.g., Yashoda Somajiguda → CARE when NIMS → CARE is vetoed).
4. **`PRIORITIZE`:** Fires only when a confirmed destination emergency is active and the origin maintains its hard floor; still requires explicit human authorization and audit logging.

---

## 3. Five Specialised Agents (`plateletflow_central`)

Compiled from [plateletflow_central.hocon](frontend/public/plateletflow_central.hocon) into [plateletflow_central.network.json](frontend/public/plateletflow_central.network.json) using the official `build_network.mjs` compiler:

| Agent | Role | Assigned Tools | Safety Boundaries |
| :--- | :--- | :--- | :--- |
| **`network_coordination_agent`** *(front_man)* | Entry-point orchestrator; routes user requests to specialists, discovers partners, and coordinates cross-network calls | 4 internal agents, `website_find_partner_hospitals`, `website_request_partner_inventory`, `website_get_transfer_history`, `partner_hospital_network` | Grounding rules forbid inventing data; partner calls require explicit visitor consent (`P5`) |
| **`inventory_intelligence_agent`** | Retrieves hospital platelet stock, blood groups (8 ABO/Rh), SDP/RDP component types, and approaching-expiry inventory | `website_get_hospital_inventory`, `website_get_expiring_platelets` | Read-only; never fabricates unit IDs or counts |
| **`demand_and_risk_agent`** | Analyzes 24h/72h/7d demand forecasts and 12-hour Poisson stockout probabilities | `website_get_hospital_demand`, `website_calculate_shortage_risk` | Read-only; reports exact deterministic calculations |
| **`transfer_decision_agent`** | Evaluates transfer requests via the deterministic engine, stages proposals, and handles human-confirmed approvals/rejections | `website_evaluate_transfer`, `website_prepare_transfer_proposal`, `website_approve_transfer`, `website_reject_transfer` | Cannot override `KEEP` vetoes; irreversible tools trigger browser `<dialog>` confirmation (`P4`) |
| **`expiry_prevention_agent`** | Identifies approaching-expiry units and searches partner hospitals for safe redistribution | `website_get_expiring_platelets`, `website_find_partner_hospitals`, `website_request_partner_inventory`, `website_evaluate_transfer` | Prioritises origin patient safety over wastage reduction |

---

## 4. Eleven Validated Website Actions

Implemented in [frontend/public/site-actions.js](frontend/public/site-actions.js) and registered with the WWAW 0.3 browser runtime:
- **8 Read-Only Tools (`effect: "read"`):** `get_hospital_inventory`, `get_expiring_platelets`, `get_hospital_demand`, `calculate_shortage_risk`, `evaluate_transfer`, `find_partner_hospitals`, `request_partner_inventory`, `get_transfer_history`.
- **1 Staging Tool (`effect: "write"`):** `prepare_transfer_proposal` (evaluates via the deterministic engine and creates a `PENDING_APPROVAL` or `SAFETY_VETOED` proposal without mutating live stock).
- **2 Irreversible Tools (`effect: "irreversible"`):** `approve_transfer` and `reject_transfer`. Both invoke `openClinicalConfirmDialog()` in [OpenAgenticWebRuntime.jsx](frontend/src/components/OpenAgenticWebRuntime.jsx) before execution. Even if confirmed in UI, `approve_transfer` rejects any proposal whose authoritative verdict is `KEEP` (`SAFETY_VETOED`).

---

## 5. Publisher-Funded Serverless Gemini Proxy (`/api/llm/*`)

To allow any public visitor or hackathon judge to use PlateletFlow without entering an API key, both Central and Partner publish:
```json
"llm_router": {
  "base_url": "https://plateletflow-central.vercel.app/api/llm",
  "publisher_funded": true,
  "mock": false,
  "byok_router": "https://generativelanguage.googleapis.com/v1beta/openai"
}
```

Implemented as Node.js Vercel Functions under [frontend/api/llm/](frontend/api/llm/):
- **`POST /api/llm/chat/completions`** ([completions.js](frontend/api/llm/chat/completions.js)):
  - Reads `process.env.GEMINI_API_KEY` server-side only; never logs or returns keys; scrubs `AIza...` / `AQ....` patterns from error messages.
  - Validates `Origin` against an explicit allow-list (`plateletflow-central.vercel.app`, `plateletflow-partner-network.vercel.app`, project preview URLs, and localhost dev ports); rejects unauthorized third-party sites with HTTP `403`.
  - Enforces a free-tier-only model allow-list (`gemini-3.5-flash-lite` default; maps unknown/paid model names back to the free-tier default).
  - Enforces per-IP sliding-window rate limits (`24 req/min`, `150 req/hr`), `128 KB` payload cap, `36`-message cap, `1,024`-token cap, and `45s` upstream abort timeout.
  - Streams OpenAI-compatible SSE directly from Google (`https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`), preserving `delta.tool_calls` and Gemini `extra_content` thought signatures.
  - Returns transparent `text/plain` error messages on `429`/`503`/`504` so the runtime displays actionable fallback guidance rather than faking completion.
- **`GET /api/llm/models`** ([models.js](frontend/api/llm/models.js)): Returns the allowed free-tier model list in OpenAI `/models` format.
- **`GET /api/llm/health`** ([health.js](frontend/api/llm/health.js)): Non-secret readiness check returning `{ ok, provider, publisher_funded, configured, model }`.
- **Optional BYOK Preservation:** If a visitor enters their own provider key in `⚙ AI model settings`, `runtime/engine.js` automatically switches to `byok_router` (or the visitor's selected provider) and never sends their key to `/api/llm`.

---

## 6. Cross-Origin Partner Hospital Communication

- **Independent Origin:** `partner_hospital_network` is deployed separately at `https://plateletflow-partner-network.vercel.app` with its own `agent-manifest.json`, compiled `partner_hospital_network.network.json`, `links.json`, `.well-known/*`, `site-actions.js`, and `bridge/action-bridge.html` + `bridge/bridge-actions.js`.
- **Discovery & Policy:** Central declares `peer_policy.mode: "closed"` with `allowed_peers: ["https://plateletflow-partner-network.vercel.app"]`.
- **Runtime Execution Flow:**
  1. Visitor asks Central to coordinate with Partner Hospital Network.
  2. `network_coordination_agent` invokes `partner_hospital_network`.
  3. The WWAW 0.3 runtime displays a consent card showing the partner origin and estimated token cost (`P5`).
  4. Upon visitor approval (`Allow`), the runtime fetches the partner's public manifest and network over CORS HTTPS, runs `partner_hospital_coordinator` / `partner_inventory_analyst` within Central's step limit on the shared Gemini router, and executes read-only partner actions (`get_partner_inventory`, `get_partner_demand_risk`) inside a hidden cross-origin bridge iframe on `plateletflow-partner-network.vercel.app`.
  5. Structured partner telemetry returns to Central, where `transfer_decision_agent` evaluates transfer safety using the deterministic Poisson engine.
