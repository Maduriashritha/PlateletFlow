/**
 * PlateletFlow Publisher-Funded Gemini Router — OpenAI-Compatible Chat Completions
 * Endpoint: POST /api/llm/chat/completions
 *
 * Allows public visitors on PlateletFlow Central and Partner Hospital Network
 * to run all 5 Open Agentic Web agents and 11 validated tools using the site's
 * server-side free-tier GEMINI_API_KEY without needing BYOK credentials.
 *
 * Also passes official WWAW 0.3 Stage 1 conformance check P2 (page.model) on the
 * publisher-funded no-key path while preserving full optional BYOK support.
 */

import {
  GEMINI_OPENAI_BASE,
  buildCorsHeaders,
  checkRateLimit,
  getClientIp,
  isAllowedOrigin,
  plainTextError,
  resolveFreeTierModel,
  scrubSecrets,
} from '../_shared.js';

export const maxDuration = 60;

const MAX_BODY_BYTES = 131_072; // 128 KB max payload
const MAX_MESSAGES = 36;
const MAX_TOOLS = 32;
const MAX_OUTPUT_TOKENS = 1024;
const UPSTREAM_TIMEOUT_MS = 45_000;

export async function OPTIONS(request) {
  const origin = request.headers.get('origin') || '';
  if (!isAllowedOrigin(origin)) {
    return new Response('Origin not allowed.', { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...buildCorsHeaders(origin),
      'Access-Control-Max-Age': '86400',
    },
  });
}

export async function POST(request) {
  const origin = request.headers.get('origin') || '';
  if (!isAllowedOrigin(origin)) {
    return new Response(
      'Cross-origin access to PlateletFlow shared Gemini router is restricted to PlateletFlow Central and Partner Hospital Network.',
      {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }
    );
  }

  const cors = buildCorsHeaders(origin);

  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error('[plateletflow-llm] GEMINI_API_KEY is not configured in Vercel environment.');
    return plainTextError(
      503,
      'Shared Gemini AI is awaiting server-side GEMINI_API_KEY configuration. All deterministic PlateletFlow clinical tools remain fully operational, or you can configure your own key in ⚙ AI model settings.',
      cors
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    return plainTextError(429, limit.reason, cors, {
      'Retry-After': String(limit.retryAfterSec),
    });
  }

  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch (err) {
    console.error('[plateletflow-llm] Failed to read request body:', err?.message);
    return plainTextError(400, 'Could not read request body.', cors);
  }

  if (!rawBody || rawBody.length > MAX_BODY_BYTES) {
    return plainTextError(
      413,
      'Request payload is empty or exceeds the 128 KB safety limit for the shared free-tier assistant.',
      cors
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return plainTextError(400, 'Invalid JSON request payload.', cors);
  }

  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.messages) || payload.messages.length === 0) {
    return plainTextError(400, 'Request must include a non-empty messages array.', cors);
  }

  if (payload.messages.length > MAX_MESSAGES) {
    return plainTextError(
      400,
      `Conversation exceeded ${MAX_MESSAGES} messages. Please start a New chat to continue using the shared free-tier assistant.`,
      cors
    );
  }

  const model = resolveFreeTierModel(payload.model);
  const wantStream = payload.stream !== false;
  const requestedMaxTokens = Number(payload.max_tokens || payload.max_completion_tokens || MAX_OUTPUT_TOKENS);
  const safeMaxTokens = Number.isFinite(requestedMaxTokens)
    ? Math.max(16, Math.min(MAX_OUTPUT_TOKENS, Math.floor(requestedMaxTokens)))
    : MAX_OUTPUT_TOKENS;

  const upstreamBody = {
    model,
    messages: payload.messages,
    stream: wantStream,
    max_tokens: safeMaxTokens,
  };

  if (Array.isArray(payload.tools) && payload.tools.length > 0) {
    if (payload.tools.length > MAX_TOOLS) {
      return plainTextError(400, `Too many tools declared (max ${MAX_TOOLS}).`, cors);
    }
    upstreamBody.tools = payload.tools;
    if (payload.tool_choice !== undefined) {
      upstreamBody.tool_choice = payload.tool_choice;
    }
  }

  if (typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)) {
    upstreamBody.temperature = Math.max(0, Math.min(1.0, payload.temperature));
  }

  let upstream;
  try {
    upstream = await fetch(`${GEMINI_OPENAI_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    console.error('[plateletflow-llm] Upstream fetch error:', scrubSecrets(err?.message, apiKey));
    return plainTextError(
      isTimeout ? 504 : 502,
      isTimeout
        ? 'Gemini took too long to respond (>45s). Deterministic PlateletFlow clinical controls remain operational; please retry in a moment.'
        : 'Could not reach the Gemini API right now. Deterministic PlateletFlow clinical tools remain fully operational.',
      cors
    );
  }

  if (!upstream.ok) {
    const errText = scrubSecrets(await upstream.text().catch(() => ''), apiKey);
    console.error(`[plateletflow-llm] Upstream HTTP ${upstream.status}:`, errText.slice(0, 300));

    if (upstream.status === 429) {
      return plainTextError(
        429,
        'Shared Gemini Free-Tier quota is temporarily busy (HTTP 429). Please wait ~30 seconds and retry, use the deterministic clinical tools on this page, or enter your own key in ⚙ AI model settings.',
        cors,
        { 'Retry-After': '30' }
      );
    }
    if (upstream.status === 401 || upstream.status === 403) {
      return plainTextError(
        503,
        'The server-side GEMINI_API_KEY was rejected by Google AI Studio. Deterministic PlateletFlow tools remain operational; site administrator should verify GEMINI_API_KEY in Vercel.',
        cors
      );
    }
    if (upstream.status === 404) {
      return plainTextError(
        502,
        `Configured free-tier Gemini model (${model}) was not available upstream. Deterministic clinical tools remain operational.`,
        cors
      );
    }

    let detail = '';
    try {
      const parsed = JSON.parse(errText);
      detail = parsed?.error?.message || parsed?.[0]?.error?.message || '';
    } catch {
      detail = errText.slice(0, 140);
    }
    return plainTextError(
      upstream.status >= 500 ? 502 : 400,
      `Gemini could not complete this request (HTTP ${upstream.status})${detail ? `: ${scrubSecrets(detail, apiKey).slice(0, 160)}` : ''}. Deterministic PlateletFlow tools remain operational.`,
      cors
    );
  }

  if (wantStream && upstream.body) {
    return new Response(upstream.body, {
      status: 200,
      headers: {
        ...cors,
        'Content-Type': upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Nsdeploy-LLM-Route': 'publisher-funded-gemini',
        'X-PlateletFlow-Model': model,
      },
    });
  }

  const bodyText = await upstream.text().catch(() => '');
  try {
    JSON.parse(bodyText);
  } catch {
    console.error('[plateletflow-llm] Malformed non-stream JSON response from upstream.');
    return plainTextError(
      502,
      'Received a malformed response from Gemini. Please retry or use the deterministic clinical controls.',
      cors
    );
  }

  return new Response(bodyText, {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Nsdeploy-LLM-Route': 'publisher-funded-gemini',
      'X-PlateletFlow-Model': model,
    },
  });
}
