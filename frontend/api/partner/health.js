/**
 * Server-side Partner Hospital Network discovery & health verification endpoint.
 *
 * Probes the deployed Partner Hospital Network's public WWAW 0.3 discovery files
 * (`agent-manifest.json` and `partner_hospital_network.network.json`) from Central's
 * server so the visitor's browser never contacts the external partner origin before
 * explicit visitor consent (WWAW 0.3 §3.2 / P5 page.partner compliance).
 */

import { buildCorsHeaders, isAllowedOrigin } from '../llm/_shared.js';

const PARTNER_ORIGIN = 'https://plateletflow-partner-network.vercel.app';
const MANIFEST_URL = `${PARTNER_ORIGIN}/agent-manifest.json`;
const NETWORK_URL = `${PARTNER_ORIGIN}/partner_hospital_network.network.json`;
const PROBE_TIMEOUT_MS = 6000;

async function probeJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'fetch_failed', data: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function OPTIONS(request) {
  const origin = request.headers.get('origin') || '';
  if (!isAllowedOrigin(origin)) {
    return new Response('Origin not allowed.', { status: 403 });
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

export async function GET(request) {
  const origin = request.headers.get('origin') || '';
  if (!isAllowedOrigin(origin)) {
    return new Response('Origin not allowed.', { status: 403 });
  }

  const [manifestProbe, networkProbe] = await Promise.all([
    probeJson(MANIFEST_URL),
    probeJson(NETWORK_URL),
  ]);

  const manifestOk = Boolean(manifestProbe.ok && manifestProbe.data && typeof manifestProbe.data === 'object');
  const networkOk = Boolean(
    networkProbe.ok &&
      networkProbe.data &&
      Array.isArray(networkProbe.data.tools) &&
      networkProbe.data.tools.length > 0
  );

  const status = manifestOk && networkOk ? 'verified' : manifestOk ? 'reachable' : 'unavailable';

  return new Response(
    JSON.stringify({
      ok: status === 'verified',
      status,
      manifestOk,
      networkOk,
      manifestStatus: manifestProbe.status,
      networkStatus: networkProbe.status,
      partnerOrigin: PARTNER_ORIGIN,
      partnerNetworkUrl: `${PARTNER_ORIGIN}/partner_hospital_network`,
      brand: manifestProbe.data?.brand || 'Partner Hospital Blood Bank Network (CARE & Yashoda)',
      agentCount: Array.isArray(networkProbe.data?.tools) ? networkProbe.data.tools.length : 0,
      checkedAt: new Date().toISOString(),
      via: 'central_server_health',
    }),
    {
      status: 200,
      headers: {
        ...buildCorsHeaders(origin),
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }
  );
}
