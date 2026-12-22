// PlateletFlow Central Network — Open Agentic Web Site Actions Module
// Registers all 11 validated clinical tools with the browser runtime.
// Connects directly to the live PlateletFlow React bridge & authoritative FastAPI engine.py,
// with a deterministic exact-Poisson read fallback so static deployments & conformance checks
// always receive grounded, non-fabricated mathematical results.

const REF_HOSPITALS = {
  NIMS: { hospital_id: "NIMS", name: "NIMS Blood Bank, Punjagutta", tier: "Level 1 Trauma / Govt", hard_floor: 2, risk_ceiling: 0.35, lambda_12h: 1.50 },
  OSMANIA: { hospital_id: "OSMANIA", name: "Osmania General Hospital Blood Bank, Afzalgunj", tier: "Major Govt Trauma", hard_floor: 2, risk_ceiling: 0.35, lambda_12h: 1.25 },
  GANDHI: { hospital_id: "GANDHI", name: "Gandhi Hospital Blood Centre, Musheerabad", tier: "Govt Tertiary", hard_floor: 2, risk_ceiling: 0.35, lambda_12h: 0.88 },
  CARE: { hospital_id: "CARE", name: "CARE Hospitals Blood Centre, Banjara Hills", tier: "Private Multi-Specialty", hard_floor: 2, risk_ceiling: 0.35, lambda_12h: 0.35 },
  YASHODA: { hospital_id: "YASHODA", name: "Yashoda Hospitals Blood Centre, Somajiguda", tier: "Private High-Volume", hard_floor: 2, risk_ceiling: 0.35, lambda_12h: 0.92 },
};

const REF_UNITS = [
  { unit_id: "PLT-NIMS-01", hospital_id: "NIMS", blood_group: "O-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 10.0, status: "AVAILABLE" },
  { unit_id: "PLT-NIMS-02", hospital_id: "NIMS", blood_group: "A+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 62.0, status: "AVAILABLE" },
  { unit_id: "PLT-NIMS-03", hospital_id: "NIMS", blood_group: "O+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 98.0, status: "AVAILABLE" },
  { unit_id: "PLT-OGH-01", hospital_id: "OSMANIA", blood_group: "O+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 14.0, status: "AVAILABLE" },
  { unit_id: "PLT-OGH-02", hospital_id: "OSMANIA", blood_group: "B+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 48.0, status: "AVAILABLE" },
  { unit_id: "PLT-OGH-03", hospital_id: "OSMANIA", blood_group: "A-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 84.0, status: "AVAILABLE" },
  { unit_id: "PLT-OGH-04", hospital_id: "OSMANIA", blood_group: "O-", component_type: "RDP", volume_ml: 50, hours_to_expiry: 112.0, status: "AVAILABLE" },
  { unit_id: "PLT-GND-01", hospital_id: "GANDHI", blood_group: "O-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 16.0, status: "AVAILABLE" },
  { unit_id: "PLT-GND-02", hospital_id: "GANDHI", blood_group: "A+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 42.0, status: "AVAILABLE" },
  { unit_id: "PLT-GND-03", hospital_id: "GANDHI", blood_group: "B-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 74.0, status: "AVAILABLE" },
  { unit_id: "PLT-GND-04", hospital_id: "GANDHI", blood_group: "AB+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 96.0, status: "AVAILABLE" },
  { unit_id: "PLT-GND-05", hospital_id: "GANDHI", blood_group: "O+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 116.0, status: "AVAILABLE" },
  { unit_id: "PLT-CARE-01", hospital_id: "CARE", blood_group: "O+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 54.0, status: "AVAILABLE" },
  { unit_id: "PLT-CARE-02", hospital_id: "CARE", blood_group: "B+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 102.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-01", hospital_id: "YASHODA", blood_group: "O-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 12.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-02", hospital_id: "YASHODA", blood_group: "A-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 36.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-03", hospital_id: "YASHODA", blood_group: "O+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 68.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-04", hospital_id: "YASHODA", blood_group: "B-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 88.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-05", hospital_id: "YASHODA", blood_group: "AB-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 104.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-06", hospital_id: "YASHODA", blood_group: "A+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 118.0, status: "AVAILABLE" },
  { unit_id: "PLT-YSH-07", hospital_id: "YASHODA", blood_group: "AB+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 72.0, status: "RESERVED" },
];

const LOCAL_PROPOSALS = new Map();

function poissonRisk(units, lambda) {
  if (units <= 0) return 1.0;
  if (lambda <= 0) return 0.0;
  let cdf = 0;
  let term = Math.exp(-lambda);
  for (let k = 0; k <= units - 1; k += 1) {
    if (k > 0) term *= lambda / k;
    cdf += term;
  }
  return Math.max(0, Math.min(1, 1 - cdf));
}

function getLiveUnits() {
  const bridge = typeof window !== "undefined" ? window.__PLATELETFLOW_BRIDGE__ : null;
  if (bridge && Array.isArray(bridge.getUnits?.()) && bridge.getUnits().length > 0) {
    return bridge.getUnits();
  }
  return REF_UNITS;
}

function emitTrace(tool, effect, args, result, source) {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent("plateletflow:tool-trace", {
        detail: {
          id: `TRC-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          tool,
          effect,
          arguments: args,
          ok: result?.ok !== false,
          source,
          result,
        },
      })
    );
  }
}

async function callBackendToolOrFallback(toolName, args, fallbackFn, effect) {
  const bridge = typeof window !== "undefined" ? window.__PLATELETFLOW_BRIDGE__ : null;
  if (bridge && typeof bridge.invokeTool === "function") {
    try {
      const res = await bridge.invokeTool(toolName, args);
      if (res && typeof res === "object") {
        emitTrace(toolName, effect, args, res, "fastapi_engine");
        return res;
      }
    } catch {
      // Fall through cleanly to deterministic exact-Poisson fallback (e.g. static mode or conformance proxy)
    }
  }
  const fb = await fallbackFn(args);
  emitTrace(toolName, effect, args, fb, "deterministic_browser_fallback");
  return fb;
}

function fallbackEvaluate(args = {}) {
  const originId = String(args.origin_id || "NIMS").toUpperCase();
  const destId = String(args.destination_id || "CARE").toUpperCase();
  const orig = REF_HOSPITALS[originId];
  const dest = REF_HOSPITALS[destId];
  if (!orig || !dest || originId === destId) {
    return { ok: false, reason: `Invalid origin/destination pair (${originId} -> ${destId}).` };
  }
  const units = getLiveUnits();
  const oAvail = units.filter((u) => u.hospital_id === originId && u.status === "AVAILABLE").sort((a, b) => a.hours_to_expiry - b.hours_to_expiry);
  const dAvail = units.filter((u) => u.hospital_id === destId && u.status === "AVAILABLE");

  const oUnits = args.origin_units != null ? Number(args.origin_units) : oAvail.length;
  const dUnits = args.destination_units != null ? Number(args.destination_units) : dAvail.length;
  const ceiling = Number(args.risk_ceiling ?? 0.35);
  const mult = Number(args.rate_multiplier ?? 1.0);
  const emergency = Boolean(args.confirmed_emergency);
  const oLam = Number(args.origin_lambda_12h ?? orig.lambda_12h) * mult;
  const dLam = Number(args.destination_lambda_12h ?? dest.lambda_12h) * mult;

  const oBefore = poissonRisk(oUnits, oLam);
  const oAfter = poissonRisk(Math.max(0, oUnits - 1), oLam);
  const dBefore = poissonRisk(dUnits, dLam);
  const dAfter = poissonRisk(dUnits + 1, dLam);
  const risePts = Number(((oAfter - oBefore) * 100).toFixed(1));
  const dropPts = Number(((dBefore - dAfter) * 100).toFixed(1));

  const baselineVerdict = oUnits > orig.hard_floor ? "TRANSFER" : "KEEP";
  let pfVerdict = "KEEP";
  let reason = "";
  if (oUnits <= orig.hard_floor) {
    pfVerdict = "KEEP";
    reason = `Origin ${orig.name} is at or below hard safety floor (${orig.hard_floor}u).`;
  } else if (emergency) {
    pfVerdict = "PRIORITIZE";
    reason = `Confirmed emergency at ${dest.name}; prioritized dispatch while preserving ${orig.hard_floor}-unit floor.`;
  } else if (oAfter > ceiling) {
    pfVerdict = "KEEP";
    reason = `Origin stockout risk rises ${(oBefore * 100).toFixed(1)}% -> ${(oAfter * 100).toFixed(1)}% (+${risePts} pts), exceeding ${(ceiling * 100).toFixed(0)}% ceiling.`;
  } else if (risePts >= dropPts) {
    pfVerdict = "KEEP";
    reason = `Origin risk rise (+${risePts} pts) exceeds destination risk drop (-${dropPts} pts).`;
  } else {
    pfVerdict = "TRANSFER";
    reason = `Safe transfer: destination drop (-${dropPts} pts) exceeds origin rise (+${risePts} pts) under ${(ceiling * 100).toFixed(0)}% ceiling.`;
  }

  let reroute = null;
  if (pfVerdict === "KEEP") {
    for (const [cid, h] of Object.entries(REF_HOSPITALS)) {
      if (cid === originId || cid === destId) continue;
      const cAvail = units.filter((u) => u.hospital_id === cid && u.status === "AVAILABLE").sort((a, b) => a.hours_to_expiry - b.hours_to_expiry);
      if (cAvail.length <= h.hard_floor) continue;
      const cBefore = poissonRisk(cAvail.length, h.lambda_12h * mult);
      const cAfter = poissonRisk(cAvail.length - 1, h.lambda_12h * mult);
      const cRise = Number(((cAfter - cBefore) * 100).toFixed(1));
      if (cAfter <= ceiling && dropPts > cRise) {
        reroute = {
          donor_id: cid,
          donor_name: h.name,
          donor_units_before: cAvail.length,
          donor_risk_before_pct: Number((cBefore * 100).toFixed(1)),
          donor_risk_after_pct: Number((cAfter * 100).toFixed(1)),
          net_system_risk_delta_points: Number((cRise - dropPts).toFixed(1)),
          selected_unit: cAvail[0],
        };
        break;
      }
    }
  }

  return {
    ok: true,
    simulated_data_notice: "Deterministic exact-Poisson calculation on simulated Hyderabad reference snapshot.",
    evaluation: {
      origin_id: originId,
      origin_name: orig.name,
      destination_id: destId,
      destination_name: dest.name,
      baseline_verdict: baselineVerdict,
      plateletflow_verdict: pfVerdict,
      network_verdict: reroute ? "REROUTE" : pfVerdict,
      plateletflow_reason: reason,
      selected_unit: oAvail[0] || { unit_id: "NONE", blood_group: "O-", hours_to_expiry: 10 },
      origin: {
        units_before: oUnits,
        units_after: Math.max(0, oUnits - 1),
        stockout_risk_before_pct: Number((oBefore * 100).toFixed(1)),
        stockout_risk_after_pct: Number((oAfter * 100).toFixed(1)),
      },
      destination: {
        units_before: dUnits,
        units_after: dUnits + 1,
        stockout_risk_before_pct: Number((dBefore * 100).toFixed(1)),
        stockout_risk_after_pct: Number((dAfter * 100).toFixed(1)),
      },
      reroute_alternative: reroute,
    },
  };
}

export function registerActions(actions) {
  // 1. get_hospital_inventory (read)
  actions.register({
    name: "get_hospital_inventory",
    description: "Read available platelet units, blood groups, component types (SDP/RDP), volumes, and hours to expiry for one or all 5 Hyderabad hospitals (NIMS, OSMANIA, GANDHI, CARE, YASHODA).",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"], description: "Target hospital ID or ALL." },
        blood_group: { type: "string", description: "Optional blood group (O+, O-, A+, A-, B+, B-, AB+, AB-, All)." },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "get_hospital_inventory",
        args,
        () => {
          const hid = String(args.hospital_id || "ALL").toUpperCase();
          const bg = args.blood_group || "All";
          const units = getLiveUnits().filter(
            (u) => (hid === "ALL" || u.hospital_id === hid) && (bg === "All" || u.blood_group === bg)
          );
          const avail = units.filter((u) => u.status === "AVAILABLE");
          return {
            ok: true,
            simulated_data_notice: "Simulated Hyderabad reference inventory snapshot.",
            hospital_id: hid,
            available_units: avail.length,
            approaching_expiry_24h: avail.filter((u) => u.hours_to_expiry <= 24).length,
            units,
          };
        },
        "read"
      ),
  });

  // 2. get_expiring_platelets (read)
  actions.register({
    name: "get_expiring_platelets",
    description: "Find platelet units approaching expiry within max_hours_to_expiry (default 24h). Never counts approaching-expiry units as confirmed wastage.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        max_hours_to_expiry: { type: "number", minimum: 1, maximum: 120, description: "Threshold hours to expiry (default 24)." },
        hospital_id: { type: "string", enum: ["ALL", "NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "get_expiring_platelets",
        args,
        () => {
          const maxH = Number(args.max_hours_to_expiry ?? 24);
          const hid = String(args.hospital_id || "ALL").toUpperCase();
          const expiring = getLiveUnits().filter(
            (u) => u.status === "AVAILABLE" && u.hours_to_expiry <= maxH && (hid === "ALL" || u.hospital_id === hid)
          );
          return {
            ok: true,
            threshold_hours: maxH,
            expiring_count: expiring.length,
            confirmed_wastage_count: 0,
            wastage_policy_note: "Approaching-expiry units are NEVER counted as wastage until confirmed authorised disposal.",
            expiring_units: expiring,
          };
        },
        "read"
      ),
  });

  // 3. get_hospital_demand (read)
  actions.register({
    name: "get_hospital_demand",
    description: "Read 12-hour Poisson demand mean (lambda) and 24h/72h/7d forecast demand for Hyderabad hospitals.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        horizon: { type: "string", enum: ["24h", "72h", "7d"] },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "get_hospital_demand",
        args,
        () => {
          const hid = String(args.hospital_id || "ALL").toUpperCase();
          const horizon = args.horizon || "24h";
          const factor = horizon === "7d" ? 14 : horizon === "72h" ? 6 : 2;
          const keys = hid === "ALL" ? Object.keys(REF_HOSPITALS) : [hid];
          const units = getLiveUnits();
          return {
            ok: true,
            mode_label: "EXPERIMENTAL DEMO FORECASTING (Simulated Hyderabad Demand History)",
            horizon,
            hospitals: keys
              .filter((k) => REF_HOSPITALS[k])
              .map((k) => {
                const h = REF_HOSPITALS[k];
                const avail = units.filter((u) => u.hospital_id === k && u.status === "AVAILABLE").length;
                return {
                  hospital_id: k,
                  name: h.name,
                  lambda_12h: h.lambda_12h,
                  predicted_demand: Number((h.lambda_12h * factor).toFixed(2)),
                  current_available_inventory: avail,
                };
              }),
          };
        },
        "read"
      ),
  });

  // 4. calculate_shortage_risk (read)
  actions.register({
    name: "calculate_shortage_risk",
    description: "Calculate exact Poisson stockout probability P(Demand >= Units) for a hospital using the authoritative math engine.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["hospital_id"],
      properties: {
        hospital_id: { type: "string", enum: ["NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        units_override: { type: "integer", minimum: 0, maximum: 50 },
        rate_multiplier: { type: "number", minimum: 0.25, maximum: 5.0 },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "calculate_shortage_risk",
        args,
        () => {
          const hid = String(args.hospital_id || "NIMS").toUpperCase();
          const h = REF_HOSPITALS[hid];
          if (!h) return { ok: false, reason: `Unknown hospital_id '${hid}'.` };
          const avail = getLiveUnits().filter((u) => u.hospital_id === hid && u.status === "AVAILABLE").length;
          const units = args.units_override != null ? Number(args.units_override) : avail;
          const lam = h.lambda_12h * Number(args.rate_multiplier ?? 1.0);
          return {
            ok: true,
            hospital_id: hid,
            hospital_name: h.name,
            available_units: units,
            effective_lambda_12h: Number(lam.toFixed(3)),
            stockout_risk_pct: Number((poissonRisk(units, lam) * 100).toFixed(1)),
            stockout_risk_if_transfer_1_unit_pct: Number((poissonRisk(Math.max(0, units - 1), lam) * 100).toFixed(1)),
          };
        },
        "read"
      ),
  });

  // 5. evaluate_transfer (read)
  actions.register({
    name: "evaluate_transfer",
    description: "Invoke the authoritative deterministic PlateletFlow decision engine to evaluate a transfer between origin_id and destination_id. Returns KEEP, TRANSFER, REROUTE, or PRIORITIZE plus Baseline Expiry-First+ comparison.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["origin_id", "destination_id"],
      properties: {
        origin_id: { type: "string", enum: ["NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        destination_id: { type: "string", enum: ["NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        risk_ceiling: { type: "number", minimum: 0.1, maximum: 0.8 },
        rate_multiplier: { type: "number", minimum: 0.25, maximum: 5.0 },
        confirmed_emergency: { type: "boolean" },
      },
    },
    execute: (args = {}) => callBackendToolOrFallback("evaluate_transfer", args, fallbackEvaluate, "read"),
  });

  // 6. find_partner_hospitals (read)
  actions.register({
    name: "find_partner_hospitals",
    description: "Discover participating Partner Hospital Agent Networks, their public Open Agentic Web manifests, and capabilities.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "find_partner_hospitals",
        args,
        () => ({
          ok: true,
          central_network: "plateletflow_central",
          discovered_partner_networks: [
            {
              network_id: "partner_hospital_network",
              name: "Hyderabad Partner Blood Bank Network (CARE & Yashoda)",
              hospitals: ["CARE", "YASHODA"],
              manifest_path: "/partners/yashoda_care/agent-manifest.json",
              local_cross_origin_url: "https://plateletflow-partner-network.vercel.app/partner_hospital_network",
              simulated_data_notice: "Simulated Hyderabad reference partner network.",
            },
          ],
          partner_count: 1,
        }),
        "read"
      ),
  });

  // 7. request_partner_inventory (read)
  actions.register({
    name: "request_partner_inventory",
    description: "Query the Partner Hospital Agent Network (CARE Banjara Hills & Yashoda Somajiguda) for structured partner inventory and 12-hour Poisson stockout risk.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        partner_hospital_id: { type: "string", enum: ["ALL", "CARE", "YASHODA"] },
        blood_group: { type: "string" },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "request_partner_inventory",
        args,
        () => {
          const target = String(args.partner_hospital_id || "ALL").toUpperCase();
          const ids = target === "ALL" ? ["CARE", "YASHODA"] : [target];
          const units = getLiveUnits();
          return {
            ok: true,
            responding_network: "partner_hospital_network",
            simulated_data_notice: "Simulated partner hospital reference snapshot.",
            hospitals: ids
              .filter((k) => REF_HOSPITALS[k])
              .map((k) => {
                const avail = units.filter((u) => u.hospital_id === k && u.status === "AVAILABLE");
                return {
                  hospital_id: k,
                  name: REF_HOSPITALS[k].name,
                  available_units: avail.length,
                  lambda_12h: REF_HOSPITALS[k].lambda_12h,
                  current_stockout_risk_pct: Number((poissonRisk(avail.length, REF_HOSPITALS[k].lambda_12h) * 100).toFixed(1)),
                };
              }),
          };
        },
        "read"
      ),
  });

  // 8. prepare_transfer_proposal (write)
  actions.register({
    name: "prepare_transfer_proposal",
    description: "Call it only when the visitor asks to stage a transfer proposal. Runs the deterministic math engine and creates a pending proposal ID (PRP-...) requiring explicit human approval. Does not dispatch any unit.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["origin_id", "destination_id"],
      properties: {
        origin_id: { type: "string", enum: ["NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        destination_id: { type: "string", enum: ["NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
        confirmed_emergency: { type: "boolean" },
        notes: { type: "string", maxLength: 300 },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "prepare_transfer_proposal",
        args,
        () => {
          const evRes = fallbackEvaluate(args);
          if (!evRes.ok) return evRes;
          const ev = evRes.evaluation;
          const pid = `PRP-LOCAL-${Date.now().toString().slice(-6)}`;
          const prop = {
            proposal_id: pid,
            status: ev.plateletflow_verdict === "KEEP" ? "SAFETY_VETOED" : "PENDING_HUMAN_APPROVAL",
            origin_id: ev.origin_id,
            destination_id: ev.destination_id,
            plateletflow_verdict: ev.plateletflow_verdict,
            network_verdict: ev.network_verdict,
            safety_vetoed: ev.plateletflow_verdict === "KEEP",
            reasoning: ev.plateletflow_reason,
          };
          LOCAL_PROPOSALS.set(pid, prop);
          return { ok: true, requires_human_approval: !prop.safety_vetoed, proposal: prop };
        },
        "write"
      ),
  });

  // 9. approve_transfer (irreversible — ALWAYS prompts browser confirmation dialog!)
  actions.register({
    name: "approve_transfer",
    description: "Call it only when the visitor explicitly asks to approve a staged transfer proposal ID. The browser asks the visitor to confirm before execution. Strictly refuses to override a KEEP safety veto.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["proposal_id"],
      properties: {
        proposal_id: { type: "string", description: "Proposal ID (PRP-...) from website_prepare_transfer_proposal or website_get_transfer_history." },
        use_reroute: { type: "boolean", description: "Set true to approve the safe REROUTE alternative donor when the primary origin was KEEP-vetoed." },
        rationale: { type: "string", maxLength: 300, description: "Optional clinical approval note." },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "approve_transfer",
        { ...args, human_confirmed: true },
        () => {
          const prop = LOCAL_PROPOSALS.get(args.proposal_id);
          if (!prop) return { ok: false, reason: `Proposal '${args.proposal_id}' not found. Stage a proposal first.` };
          if (prop.safety_vetoed && !args.use_reroute) {
            return { ok: false, reason: `KEEP safety veto on ${prop.proposal_id} cannot be bypassed.` };
          }
          prop.status = "APPROVED";
          return { ok: true, proposal: prop };
        },
        "irreversible"
      ),
  });

  // 10. reject_transfer (irreversible — ALWAYS prompts browser confirmation dialog!)
  actions.register({
    name: "reject_transfer",
    description: "Call it only when the visitor explicitly asks to reject a staged transfer proposal ID with a clinical reason. The browser asks the visitor to confirm first.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["proposal_id", "reason"],
      properties: {
        proposal_id: { type: "string", description: "Proposal ID (PRP-...) to reject." },
        reason: { type: "string", minLength: 3, maxLength: 300, description: "Clinical reason for rejecting the transfer." },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "reject_transfer",
        { ...args, human_confirmed: true },
        () => {
          const prop = LOCAL_PROPOSALS.get(args.proposal_id);
          if (!prop) return { ok: false, reason: `Proposal '${args.proposal_id}' not found.` };
          prop.status = "REJECTED";
          prop.rejection_reason = args.reason;
          return { ok: true, proposal: prop };
        },
        "irreversible"
      ),
  });

  // 11. get_transfer_history (read)
  actions.register({
    name: "get_transfer_history",
    description: "Read pending and resolved transfer proposals plus active/completed 10-stage atomic transfer history.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "NIMS", "OSMANIA", "GANDHI", "CARE", "YASHODA"] },
      },
    },
    execute: (args = {}) =>
      callBackendToolOrFallback(
        "get_transfer_history",
        args,
        () => ({
          ok: true,
          proposals: Array.from(LOCAL_PROPOSALS.values()),
          atomic_transfers: [],
        }),
        "read"
      ),
  });
}
