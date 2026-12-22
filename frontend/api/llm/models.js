/**
 * OpenAI-compatible /api/llm/models listing for PlateletFlow's publisher-funded Gemini router.
 */

import {
  ALLOWED_FREE_TIER_MODELS,
  buildCorsHeaders,
  isAllowedOrigin,
  resolveFreeTierModel,
} from './_shared.js';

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
  const defaultModel = resolveFreeTierModel();
  const data = Array.from(ALLOWED_FREE_TIER_MODELS).map((id) => ({
    id,
    object: 'model',
    owned_by: 'google-gemini-free-tier',
    default: id === defaultModel,
  }));

  return new Response(JSON.stringify({ object: 'list', data }), {
    status: 200,
    headers: {
      ...buildCorsHeaders(origin),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
