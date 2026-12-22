/**
 * Shared security, CORS, rate-limiting, and model-allowlist utilities
 * for PlateletFlow's publisher-funded Gemini OpenAI-compatible router.
 *
 * Security guarantees:
 * - Reads GEMINI_API_KEY strictly from server environment variables.
 * - Never logs, returns, or forwards GEMINI_API_KEY to any client or partner.
 * - Restricts models to verified Google AI Studio Free-Tier models only.
 * - Restricts browser origins to PlateletFlow Central & Partner deployments.
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const ALLOWED_FREE_TIER_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemma-4-31b-it',
]);

export const GEMINI_OPENAI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';

const EXACT_ALLOWED_ORIGINS = new Set([
  'https://plateletflow-central.vercel.app',
  'https://plateletflow-partner-network.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
]);

const PREVIEW_ORIGIN_PATTERN =
  /^https:\/\/plateletflow-(central|partner-network)-[a-z0-9-]+\.vercel\.app$/i;

export function isAllowedOrigin(origin) {
  if (!origin) return true; // server-to-server / direct probe without Origin header
  if (EXACT_ALLOWED_ORIGINS.has(origin)) return true;
  if (PREVIEW_ORIGIN_PATTERN.test(origin)) return true;
  return false;
}

export function buildCorsHeaders(origin) {
  const allowedOrigin = origin && isAllowedOrigin(origin) ? origin : 'https://plateletflow-central.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Expose-Headers': 'X-Nsdeploy-LLM-Route, X-PlateletFlow-Model',
    Vary: 'Origin',
  };
}

export function resolveFreeTierModel(requestedModel) {
  const envDefault = String(process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL)
    .trim()
    .replace(/^models\//, '');
  const safeDefault = ALLOWED_FREE_TIER_MODELS.has(envDefault) ? envDefault : DEFAULT_GEMINI_MODEL;

  const cleaned = String(requestedModel || '')
    .trim()
    .replace(/^models\//, '');
  if (cleaned && ALLOWED_FREE_TIER_MODELS.has(cleaned)) {
    return cleaned;
  }
  return safeDefault;
}

export function getClientIp(request) {
  const fwd = request.headers.get('x-forwarded-for') || '';
  if (fwd) return fwd.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

// Per-instance sliding-window rate limiter to protect Gemini Free-Tier quotas
// while allowing multi-agent tool chains (5-10 LLM steps per user turn) + judge runs.
const WINDOW_1M_MS = 60_000;
const WINDOW_1H_MS = 3_600_000;
const MAX_PER_MINUTE = 24;
const MAX_PER_HOUR = 150;
const ipBuckets = new Map();

export function checkRateLimit(ip) {
  const now = Date.now();
  let timestamps = ipBuckets.get(ip) || [];
  timestamps = timestamps.filter((t) => now - t < WINDOW_1H_MS);

  const recentMinute = timestamps.filter((t) => now - t < WINDOW_1M_MS).length;
  if (recentMinute >= MAX_PER_MINUTE) {
    ipBuckets.set(ip, timestamps);
    return {
      allowed: false,
      retryAfterSec: 20,
      reason:
        'Rate limit reached for the shared free-tier Gemini assistant (24 requests/min per visitor). Please wait ~20 seconds and retry, or use the deterministic clinical tools on the page.',
    };
  }
  if (timestamps.length >= MAX_PER_HOUR) {
    ipBuckets.set(ip, timestamps);
    return {
      allowed: false,
      retryAfterSec: 120,
      reason:
        'Hourly shared free-tier Gemini allowance reached for this session. Deterministic clinical tools remain fully operational, or you may optionally enter your own key in ⚙ AI model settings.',
    };
  }

  timestamps.push(now);
  ipBuckets.set(ip, timestamps);

  // Prevent unbounded map growth across long-lived Fluid Compute instances
  if (ipBuckets.size > 500) {
    const oldestKey = ipBuckets.keys().next().value;
    if (oldestKey) ipBuckets.delete(oldestKey);
  }
  return { allowed: true };
}

export function scrubSecrets(text, secret) {
  let out = String(text || '');
  if (secret && secret.length > 6) {
    out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
  out = out.replace(/AQ\.[0-9A-Za-z._-]{20,}/g, '[REDACTED]');
  return out;
}

export function plainTextError(status, message, corsHeaders, extraHeaders = {}) {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}
