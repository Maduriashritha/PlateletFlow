// Partner Hospital Network — Action Bridge Module
// Shares read-only simulated partner inventory and Poisson demand telemetry with verified Open Agentic Web callers.
import { queryPartnerDemandRisk, queryPartnerInventory } from "../site-actions.js";

export function registerActions(actions) {
  actions.register({
    name: "get_partner_inventory",
    description: "Read simulated platelet inventory for CARE Banjara Hills and Yashoda Somajiguda.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "CARE", "YASHODA"] },
        blood_group: { type: "string" },
      },
    },
    execute: queryPartnerInventory,
  });

  actions.register({
    name: "get_partner_demand_risk",
    description: "Read 12-hour Poisson demand and stockout risk for CARE Banjara Hills and Yashoda Somajiguda.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hospital_id: { type: "string", enum: ["ALL", "CARE", "YASHODA"] },
        rate_multiplier: { type: "number", minimum: 0.25, maximum: 5.0 },
      },
    },
    execute: queryPartnerDemandRisk,
  });
}
