# PlateletFlow — 3-Minute Hackathon Demo Script

**Target Duration:** 3 minutes (180 seconds)  
**Primary URL:** https://plateletflow-central.vercel.app  
**Partner Network URL:** https://plateletflow-partner-network.vercel.app  
**Setup Required for Demo:** Zero! Open a fresh incognito browser window—no API key, no sign-in, and no local server needed.

> **Important Presentation Rule:** Clearly state that the 5 Hyderabad blood centers use real coordinates and live OSRM road driving times as geospatial reference nodes, while platelet inventory and demand figures are simulated demonstration data (not connected to live hospital LIS systems).

---

## 0:00 – 0:25 | The Clinical Problem (25 sec)

- **Screen:** Open https://plateletflow-central.vercel.app/ (Command Center, Proof Case already loaded above the fold).
- **Narration:**
  > "Platelets expire in 5 to 7 days, so blood banks commonly use an 'Expiry-First' rule: send the soonest-expiring unit whenever a donor has more than 2 units left. Look at what happens right here on our Hyderabad reference network. NIMS Punjagutta is a Level 1 trauma center holding 3 units—one expiring in 10 hours—with an expected 12-hour demand of 1.5 units. Baseline Expiry-First says **TRANSFER** that unit to CARE Banjara Hills. But exact Poisson math shows that single transfer spikes NIMS's 12-hour stockout risk from **19.1% to 44.2%**—a **+25.1 point jump** breaching our 35% safety ceiling—just to reduce CARE's risk by **4.3 points**."

---

## 0:25 – 0:50 | Authoritative 4-State Veto & Real-Road Rerouting (25 sec)

- **Screen:** Point to the **Baseline (`TRANSFER`) vs PlateletFlow (`REROUTE`)** verdict cards, then scroll briefly over the **Hyderabad Real-Road Blood Network Map** (Leaflet + OSRM static decision polylines).
- **Narration:**
  > "PlateletFlow's deterministic Poisson engine vetoes the unsafe NIMS transfer (**KEEP**), then scans the network using real OpenStreetMap + OSRM driving times and automatically finds a safer alternative donor: **REROUTE** from **Yashoda Somajiguda**, which holds 6 units and drops net network stockout risk by **-4.1 points** without endangering any hospital. And if CARE has a confirmed hemorrhage emergency—watch what happens when I toggle **Confirmed Emergency**—the verdict flips to **PRIORITIZE**, while still preserving NIMS's 2-unit hard floor and requiring human sign-off."
- **Action:** Toggle **Confirmed Emergency** ON (verdict flips to crimson `PRIORITIZE`), then toggle back OFF.

---

## 0:50 – 1:35 | Zero-BYOK Gemini Multi-Agent Delegation & Expiry Query (45 sec)

- **Screen:** Click the top header **AI Assistant** button (smoothly scrolls down to `#oaw-assistant-section`: **"PlateletFlow Open Agentic Web Assistant (WWAW 0.3)"**). Point out the green status strip: **"Shared Gemini AI Ready (no API key required)"** and **"11 website actions connected"**.
- **Narration:**
  > "We upgraded PlateletFlow into a true Open Agentic Web (WWAW 0.3) application with 5 specialised agents and 11 validated tools. Notice I'm in a fresh browser with **zero API key entered**—our server-side Vercel proxy safely powers visitors with free-tier Gemini (`gemini-3.5-flash-lite`) while keeping our key completely off the client."
- **Action:** Type into the chat box and send:
  ```text
  Which platelet units are approaching expiry, and can NIMS safely transfer a unit to CARE Banjara Hills?
  ```
- **Narration while streaming:**
  > "Watch the live delegation trace: `network_coordination_agent` delegates to `expiry_prevention_agent`, calling `website_get_expiring_platelets` and `website_evaluate_transfer`. The LLM never guesses stock numbers or overrides safety rules—it reads the exact deterministic engine output: `PLT-NIMS-01` expires in 10 hours, the NIMS→CARE transfer is **vetoed (`KEEP`, 19.1% → 44.2%)**, and **Yashoda** is recommended for a safe **REROUTE**."

---

## 1:35 – 2:15 | Real Cross-Origin Partner Hospital Consent & Communication (40 sec)

- **Screen:** Stay in the assistant chat.
- **Action:** Send:
  ```text
  Please ask the Partner Hospital Network (CARE & Yashoda) for their current platelet inventory and safe donor surplus.
  ```
- **Narration when Consent Card appears:**
  > "Now watch genuine Open Agentic Web cross-network communication. CARE and Yashoda are hosted on a **completely separate HTTPS origin**: `plateletflow-partner-network.vercel.app`. Before contacting any external hospital network, the runtime stops and asks for explicit visitor consent—showing the partner origin and estimated token usage."
- **Action:** Click **Allow** on the consent card.
- **Narration when Partner responds:**
  > "Our browser fetched the partner's public `agent-manifest.json` over CORS, executed their read-only partner tools across the action bridge, and returned verified telemetry: CARE has 2 units (0 safe donor surplus), while Yashoda has 6 units with **4 safe donor surplus** units."

---

## 2:15 – 2:45 | Safety Veto Enforcement & Human Approval Gate (30 sec)

- **Screen:** Click **"Open Full Agent Control Center →"** (`/agents`). Point to **`200 PUBLIC`** (Central) and **`CORS LIVE`** (Cross-Origin Partner).
- **Action 1 (Safety Veto Proof):** Under the NIMS→CARE vetoed proposal, click **"Test Safety Veto (Try Direct Approve)"** to show the deterministic block: *"Safety Constraint Enforced: Proposal was VETOED (KEEP). Deterministic KEEP vetoes cannot be bypassed."*
- **Action 2 (Human Approval):** Run the **Safe TRANSFER (`Yashoda → CARE`)** workflow and click **Approve Transfer (Human Sign-Off)** to show explicit clinician authorization creating a tracked `TRF-...` record in the 10-stage transfer lifecycle.

---

## 2:45 – 3:00 | Conformance, Impact & Honest Limitations (15 sec)

- **Screen:** Briefly show `/audit` (30-day seeded simulation & 200-scenario kill-test) or return to `/` Command Center.
- **Narration:**
  > "Both PlateletFlow Central and our Partner Hospital Network pass the **official Open Agentic Web Stage 1 conformance checker** with zero warnings—including live Gemini `P2 page.model`, irreversible action dialogs `P4`, partner consent `P5`, and key isolation `P6`. Today this is a prototype using simulated Hyderabad blood-bank data and free-tier Gemini quotas, designed as a safe, interoperable foundation for future hospital pilot validation. Thank you!"
