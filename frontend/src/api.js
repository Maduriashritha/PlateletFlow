/**
 * PlateletFlow API client, OSRM real road-routing client, and geospatial utilities.
 * Connects to the FastAPI backend via VITE_API_URL (default http://localhost:8000).
 */

import { handleOfflineFallback } from './utils/offlineEngineFallback';

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

function isStaticRemoteHost() {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return !isLocal && API_BASE_URL.includes('localhost');
}

// Graceful fallback coordinates when browser GPS is denied or unavailable
export const SNIST_FALLBACK_LOCATION = {
  lat: 17.4553,
  lng: 78.6665,
  label: 'SNIST Ghatkesar / Secunderabad',
  isFallback: true,
};

let actorHeaders = {
  'X-App-Mode': 'DEMO',
  'X-Demo-Role': 'network_admin',
  'X-Demo-Hospital': '',
  'X-Demo-Actor': 'Dr. Kavitha Rao (Network Admin)',
};

export function setApiActorHeaders({ appMode, role, hospitalId, fullName, bearerToken } = {}) {
  const next = {
    'X-App-Mode': appMode || 'DEMO',
    'X-Demo-Role': role || 'network_admin',
    'X-Demo-Actor': fullName || '',
  };
  if (hospitalId) {
    next['X-Demo-Hospital'] = hospitalId;
  }
  if (bearerToken) {
    next.Authorization = `Bearer ${bearerToken}`;
  }
  actorHeaders = next;
}

async function requestJson(path, options = {}) {
  if (isStaticRemoteHost()) {
    return handleOfflineFallback(path, options);
  }
  const url = `${API_BASE_URL}${path}`;
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...actorHeaders,
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return handleOfflineFallback(path, options);
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const errBody = await response.json();
      if (errBody?.detail) {
        detail = typeof errBody.detail === 'string'
          ? errBody.detail
          : JSON.stringify(errBody.detail);
      }
    } catch {
      // ignore JSON parse error on non-JSON error responses
    }
    throw new Error(detail);
  }

  return response.json();
}

export function fetchHealth() {
  return requestJson('/api/health');
}

export function fetchPresets() {
  return requestJson('/api/presets');
}

export function evaluateTransfer(payload, signal) {
  return requestJson('/api/evaluate', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export function fetchKillTest(nScenarios = 200, seed = 42) {
  return requestJson(`/api/kill-test?n_scenarios=${nScenarios}&seed=${seed}`);
}

export function fetchNetworkScan(riskCeiling = 0.35, rateMultiplier = 1.0, signal) {
  const params = new URLSearchParams({
    risk_ceiling: String(riskCeiling),
    rate_multiplier: String(rateMultiplier),
  });
  return requestJson(`/api/network-scan?${params.toString()}`, { signal });
}

export function fetchSimulation30d(riskCeiling = 0.35, rateMultiplier = 1.0, seed = 42) {
  const params = new URLSearchParams({
    days: '30',
    seed: String(seed),
    risk_ceiling: String(riskCeiling),
    rate_multiplier: String(rateMultiplier),
  });
  return requestJson(`/api/simulation-30d?${params.toString()}`);
}

// =========================================================================
// Platform v3.0 Modules (Forecasting, Expiry, Cold-Chain, Transfers,
// Network Analytics, RBAC, Scenario Lab, Read-Only Gemini Assistant)
// =========================================================================

export function fetchAuthRoles() {
  return requestJson('/api/auth/roles');
}

export function fetchDemandForecast(payload = {}) {
  return requestJson('/api/forecast', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchExpiryIntelligence(payload = {}) {
  return requestJson('/api/expiry-intelligence', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function recordConfirmedWastage(payload) {
  return requestJson('/api/wastage/dispose', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function evaluateColdChain(payload) {
  return requestJson('/api/cold-chain/evaluate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchTransfers(hospitalId = null) {
  const q = hospitalId && hospitalId !== 'ALL' ? `?hospital_id=${encodeURIComponent(hospitalId)}` : '';
  return requestJson(`/api/transfers${q}`);
}

export function createTransfer(payload) {
  return requestJson('/api/transfers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function advanceTransferStage(transferId, payload) {
  return requestJson(`/api/transfers/${encodeURIComponent(transferId)}/advance`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchNetworkAnalytics(payload = {}) {
  return requestJson('/api/analytics/network', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function runScenarioLab(payload) {
  return requestJson('/api/scenario-lab/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function saveScenarioLab(payload) {
  return requestJson('/api/scenario-lab/save', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchSavedScenarios() {
  return requestJson('/api/scenario-lab/saved');
}

export function replaySavedScenario(scenarioId) {
  return requestJson(`/api/scenario-lab/replay/${encodeURIComponent(scenarioId)}`);
}

export function askClinicalAssistant(payload) {
  return requestJson('/api/assistant/ask', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =========================================================================
// Open Agentic Web: Validated Agent Tools & 5-Agent Multi-Agent Orchestrator
// =========================================================================

export function fetchAgentToolsCatalog() {
  return requestJson('/api/agent-tools');
}

export function invokeAgentTool(toolName, args = {}, liveUnits = null) {
  return requestJson(`/api/agent-tools/${encodeURIComponent(toolName)}`, {
    method: 'POST',
    body: JSON.stringify({
      arguments: args,
      live_units: liveUnits,
    }),
  });
}

export function runAgentWorkflow(payload) {
  return requestJson('/api/agents/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchPartnerNetworkStatus(partnerHospitalId = 'ALL') {
  return requestJson(`/api/partner-network/status?partner_hospital_id=${encodeURIComponent(partnerHospitalId)}`);
}

/**
 * Exact Poisson shelf-exhaustion stockout risk P(Demand >= units) = P(Demand > units - 1).
 */
export function poissonStockoutRisk(units, lambda) {
  if (units <= 0) return 1.0;
  if (lambda <= 0) return 0.0;
  let cdf = 0;
  let term = Math.exp(-lambda);
  for (let k = 0; k <= units - 1; k += 1) {
    if (k > 0) {
      term *= lambda / k;
    }
    cdf += term;
  }
  return Math.max(0, Math.min(1, 1 - cdf));
}

/**
 * Great-circle Haversine distance in kilometers between two lat/lng points.
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Find the nearest hospital to a given (lat, lng) coordinate.
 */
export function findNearestHospital(lat, lng, hospitals) {
  if (!hospitals || hospitals.length === 0) return null;
  let nearest = hospitals[0];
  let bestDist = haversineKm(lat, lng, nearest.lat, nearest.lng);

  for (let i = 1; i < hospitals.length; i += 1) {
    const dist = haversineKm(lat, lng, hospitals[i].lat, hospitals[i].lng);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = hospitals[i];
    }
  }
  return { hospital: nearest, distanceKm: bestDist };
}

// In-memory cache for OSRM real driving routes to avoid duplicate requests
const osrmCache = new Map();

function buildHaversineFallback(lat1, lng1, lat2, lng2) {
  const straightKm = haversineKm(lat1, lng1, lat2, lng2);
  const roadKm = Math.max(0.5, straightKm * 1.28);
  // Urban Hyderabad average driving speed ~26 km/h
  const durationMinutes = Math.max(3, (roadKm / 26) * 60);
  return {
    distanceKm: Number(roadKm.toFixed(2)),
    durationMinutes: Number(durationMinutes.toFixed(1)),
    durationHours: Number((durationMinutes / 60).toFixed(4)),
    coords: [
      [lat1, lng1],
      [lat2, lng2],
    ],
    source: 'haversine',
  };
}

/**
 * Fetch REAL road distance (km) and driving duration (minutes) via free OSRM public API.
 * Uses `overview=false` when geometry is not needed, or `overview=full&geometries=geojson`
 * for crisp static route polylines on the Leaflet map, with Haversine fallback if offline.
 */
export async function fetchOsrmRoute(lat1, lng1, lat2, lng2, { withGeometry = true } = {}) {
  const key = `${lat1.toFixed(4)},${lng1.toFixed(4)}->${lat2.toFixed(4)},${lng2.toFixed(4)}:${
    withGeometry ? 'geo' : 'meta'
  }`;
  if (osrmCache.has(key)) {
    return osrmCache.get(key);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  const query = withGeometry ? 'overview=full&geometries=geojson' : 'overview=false';
  const url = `https://router.project-osrm.org/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?${query}`;

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
      throw new Error('Invalid OSRM route payload');
    }

    const distanceKm = Number((route.distance / 1000).toFixed(2));
    const durationMinutes = Number(Math.max(1, route.duration / 60).toFixed(1));
    const durationHours = Number((durationMinutes / 60).toFixed(4));
    const rawCoords = route?.geometry?.coordinates;
    const coords =
      withGeometry && Array.isArray(rawCoords) && rawCoords.length >= 2
        ? rawCoords.map(([lng, lat]) => [lat, lng])
        : [
            [lat1, lng1],
            [lat2, lng2],
          ];

    const result = {
      distanceKm,
      durationMinutes,
      durationHours,
      coords,
      source: 'osrm',
    };
    osrmCache.set(key, result);
    return result;
  } catch {
    const fallback = buildHaversineFallback(lat1, lng1, lat2, lng2);
    osrmCache.set(key, fallback);
    return fallback;
  } finally {
    clearTimeout(timeoutId);
  }
}
