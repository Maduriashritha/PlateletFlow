/**
 * Non-secret health check for PlateletFlow's shared Gemini serverless router.
 * Never returns or logs GEMINI_API_KEY.
 */

import { buildCorsHeaders, isAllowedOrigin, resolveFreeTierModel } from './_shared.js';

export async function GET(request) {
  const origin = request.headers.get('origin') || '';
  if (!isAllowedOrigin(origin)) {
    return new Response('Origin not allowed.', { status: 403 });
  }
  const configured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
  const model = resolveFreeTierModel();

  return new Response(
    JSON.stringify({
      ok: true,
      provider: 'google-gemini-free-tier',
      publisher_funded: true,
      configured,
      model,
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
