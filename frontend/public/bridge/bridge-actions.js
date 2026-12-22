// PlateletFlow Central Network — Action Bridge Module
// Shares read-only simulated Hyderabad hospital inventory, demand, and transfer evaluation
// with external Open Agentic Web callers via the official hidden iframe bridge.
// Never exposes write or irreversible approval actions across origins.
import { registerActions as registerSiteActions } from "../site-actions.js";

const SHARED_READ_NAMES = new Set([
  "get_hospital_inventory",
  "get_expiring_platelets",
  "get_hospital_demand",
  "calculate_shortage_risk",
  "evaluate_transfer",
  "find_partner_hospitals",
]);

export function registerActions(actions) {
  const collector = {
    register(def) {
      if (def.effect === "read" && SHARED_READ_NAMES.has(def.name)) {
        actions.register({
          ...def,
          availability: "bridge",
          callerOrigins: ["*"],
        });
      }
    },
  };
  registerSiteActions(collector);
}
