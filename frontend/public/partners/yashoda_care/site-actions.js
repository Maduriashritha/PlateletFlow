// Partner Hospital Network (CARE & Yashoda) — Site Actions Module
// Provides structured, deterministic simulated partner hospital inventory and exact Poisson risk.

const PARTNER_HOSPITALS = {
  CARE: {
    hospital_id: "CARE",
    name: "CARE Hospitals Blood Centre, Banjara Hills",
    tier: "Private Multi-Specialty",
    lat: 17.4126,
    lng: 78.4482,
    hard_floor: 2,
    risk_ceiling: 0.35,
    lambda_12h: 0.35,
    units: [
      { unit_id: "PLT-CARE-01", hospital_id: "CARE", blood_group: "O+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 54.0, status: "AVAILABLE" },
      { unit_id: "PLT-CARE-02", hospital_id: "CARE", blood_group: "B+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 102.0, status: "AVAILABLE" },
    ],
  },
  YASHODA: {
    hospital_id: "YASHODA",
    name: "Yashoda Hospitals Blood Centre, Somajiguda",
    tier: "Private High-Volume",
    lat: 17.4267,
    lng: 78.4567,
    hard_floor: 2,
    risk_ceiling: 0.35,
    lambda_12h: 0.92,
    units: [
      { unit_id: "PLT-YSH-01", hospital_id: "YASHODA", blood_group: "O-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 12.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-02", hospital_id: "YASHODA", blood_group: "A-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 36.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-03", hospital_id: "YASHODA", blood_group: "O+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 68.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-04", hospital_id: "YASHODA", blood_group: "B-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 88.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-05", hospital_id: "YASHODA", blood_group: "AB-", component_type: "SDP", volume_ml: 250, hours_to_expiry: 104.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-06", hospital_id: "YASHODA", blood_group: "A+", component_type: "RDP", volume_ml: 50, hours_to_expiry: 118.0, status: "AVAILABLE" },
      { unit_id: "PLT-YSH-07", hospital_id: "YASHODA", blood_group: "AB+", component_type: "SDP", volume_ml: 250, hours_to_expiry: 72.0, status: "RESERVED" },
    ],
  },
};

function poissonStockoutRisk(units, lambda) {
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

export function queryPartnerInventory(args = {}) {
  const hid = String(args.hospital_id || "ALL").toUpperCase();
  const bg = args.blood_group || "All";
  if (hid !== "ALL" && !PARTNER_HOSPITALS[hid]) {
    return { ok: false, reason: `Unknown partner hospital '${hid}'. Supported: CARE, YASHODA, ALL.` };
  }
  const keys = hid === "ALL" ? ["CARE", "YASHODA"] : [hid];
  const hospitals = keys.map((k) => {
    const h = PARTNER_HOSPITALS[k];
    const filtered = h.units.filter(
      (u) => u.status === "AVAILABLE" && (bg === "All" || u.blood_group === bg)
    );
    return {
      hospital_id: h.hospital_id,
      name: h.name,
      tier: h.tier,
      available_units: filtered.length,
      approaching_expiry_24h: filtered.filter((u) => u.hours_to_expiry <= 24).length,
      units: filtered,
    };
  });
  return {
    ok: true,
    network: "partner_hospital_network",
    simulated_data_notice: "SIMULATED REFERENCE DATA: Hyderabad partner hospital snapshot for demonstration.",
    hospitals,
  };
}

export function queryPartnerDemandRisk(args = {}) {
  const hid = String(args.hospital_id || "ALL").toUpperCase();
  const mult = Number(args.rate_multiplier || 1.0);
  if (hid !== "ALL" && !PARTNER_HOSPITALS[hid]) {
    return { ok: false, reason: `Unknown partner hospital '${hid}'. Supported: CARE, YASHODA, ALL.` };
  }
  const keys = hid === "ALL" ? ["CARE", "YASHODA"] : [hid];
  const reports = keys.map((k) => {
    const h = PARTNER_HOSPITALS[k];
    const avail = h.units.filter((u) => u.status === "AVAILABLE").length;
    const lam = Number((h.lambda_12h * mult).toFixed(3));
    const rNow = poissonStockoutRisk(avail, lam);
    const rDonate = poissonStockoutRisk(Math.max(0, avail - 1), lam);
    const rReceive = poissonStockoutRisk(avail + 1, lam);
    return {
      hospital_id: h.hospital_id,
      name: h.name,
      available_units: avail,
      hard_floor: h.hard_floor,
      lambda_12h: lam,
      current_stockout_risk_pct: Number((rNow * 100).toFixed(1)),
      stockout_risk_if_donate_1_pct: Number((rDonate * 100).toFixed(1)),
      stockout_risk_if_receive_1_pct: Number((rReceive * 100).toFixed(1)),
      can_safely_donate: avail > h.hard_floor && rDonate <= h.risk_ceiling,
    };
  });
  return {
    ok: true,
    network: "partner_hospital_network",
    simulated_data_notice: "SIMULATED REFERENCE DATA: Exact Poisson stockout probabilities.",
    hospitals: reports,
  };
}

export function registerActions(actions) {
  actions.register({
    name: "get_partner_inventory",
    description: "Read simulated platelet inventory (units, blood group, SDP/RDP, hours to expiry) for CARE Banjara Hills and Yashoda Somajiguda.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "CARE", "YASHODA"], description: "Target partner hospital or ALL." },
        blood_group: { type: "string", description: "Optional blood group filter (e.g. O-, O+, All)." },
      },
    },
    execute: queryPartnerInventory,
  });

  actions.register({
    name: "get_partner_demand_risk",
    description: "Read 12-hour Poisson demand mean (lambda), current stockout risk %, post-donation risk %, and safe donor eligibility for CARE and Yashoda.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "CARE", "YASHODA"], description: "Target partner hospital or ALL." },
        rate_multiplier: { type: "number", minimum: 0.25, maximum: 5.0, description: "Optional demand surge multiplier (default 1.0)." },
      },
    },
    execute: queryPartnerDemandRisk,
  });
}
