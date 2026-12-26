// SPDX-License-Identifier: Apache-2.0
/**
 * Edge handler for Mode A `callback.divergedev.io`.
 *
 * Security invariants:
 * - Serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.
 * - If a corporate proxy / Zscaler falls back to an HTTP GET on `/auth/mobile/callback`,
 *   PKCE S256 renders `?code=` unusable AND this edge scrubs all query strings (zero
 *   logging of authorization codes), returning 400 with strict no-store/no-referrer/CSP.
 *
 * Runtime adapter example (Cloudflare Workers / Fetch-compatible edge):
 *   export default {
 *     async fetch(request: Request): Promise<Response> {
 *       const res = handleModeACallbackRequest(request, aasaJson, assetLinksJson);
 *       console.log({ method: request.method, path: res.logPath, status: res.status });
 *       return new Response(res.body, { status: res.status, headers: res.headers });
 *     },
 *   };
 */

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export interface EdgeRequestLike {
  url: string;
  method?: string;
}

export interface EdgeResponseSpec {
  status: number;
  headers: Record<string, string>;
  body: string;
  logPath: string;
}

export function handleModeACallbackRequest(
  req: EdgeRequestLike,
  aasaJson: string,
  assetLinksJson: string,
): EdgeResponseSpec {
  const parsed = new URL(req.url);
  // Never log query strings (e.g. ?code=... or ?state=...) at the edge.
  const logPath = parsed.pathname;

  if (parsed.pathname === '/.well-known/apple-app-site-association') {
    return {
      status: 200,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
      body: aasaJson,
      logPath,
    };
  }

  if (parsed.pathname === '/.well-known/assetlinks.json') {
    return {
      status: 200,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
      body: assetLinksJson,
      logPath,
    };
  }

  if (parsed.pathname === '/auth/mobile/callback' || parsed.pathname === '/auth/mobile/callback/') {
    return {
      status: 400,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: 'Open this link on an enrolled mobile device with Remote installed. Authorization codes are not accepted over the web fallback.',
      logPath,
    };
  }

  return {
    status: 404,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: 'Not found',
    logPath,
  };
}
