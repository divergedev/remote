// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { assertLoopbackHost } from './mock-oidc.mjs';
import { signProxyHeaders } from './validate.mjs';

const MAX_BYTES = 64 * 1024;
const JSON_CT_RE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

/**
 * Starts a 127.0.0.1-only Web-contract & layout harness serving optional /ui/ dist-web
 * and a hardened mock Envoy /ext/<moduleId>/* proxy that strips Cookie/Authorization,
 * enforces POST + JSON + 64 KiB cap, and rejects compressed upstream responses.
 */
export async function startDevHarness({
  upstream,
  moduleId,
  hmacSecret = 'dev-hmac-secret',
  distWebDir = null,
  host = '127.0.0.1',
  port = 4173,
  sub = 'dev-user',
  email = 'dev@example.com',
  amr = 'hwk',
}) {
  const safeHost = assertLoopbackHost(host);
  const upstreamBase = upstream.replace(/\/+$/, '');
  const prefix = `/ext/${moduleId}/`;

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (urlPath.startsWith(prefix)) {
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'INVALID_ARGUMENT', message: 'POST required.' }));
        return;
      }
      const ct = String(req.headers['content-type'] || '').trim();
      if (!JSON_CT_RE.test(ct)) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'INVALID_ARGUMENT', message: 'Content-Type must be application/json.' }));
        return;
      }
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > MAX_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'INVALID_ARGUMENT', message: 'Request exceeds 64 KiB cap.' }));
          return;
        }
        chunks.push(chunk);
      }
      const subPath = urlPath.slice(prefix.length);
      if (!/^v1alpha1\/(manifest|slot|screen|action)$/.test(subPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'Unknown module endpoint.' }));
        return;
      }

      const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (secFetchSite && secFetchSite !== 'same-origin') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'PERMISSION_DENIED', message: 'Cross-site request rejected.' }));
        return;
      }
      const origin = String(req.headers.origin || '').trim();
      const expectedOrigin = `http://${safeHost === '::1' ? '[::1]' : safeHost}:${server.address().port}`;
      if (origin && origin !== expectedOrigin) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'PERMISSION_DENIED', message: 'Origin mismatch rejected.' }));
        return;
      }

      // Explicitly strip inbound Cookie, Authorization, X-Auth-*, X-Remote-* and sign fresh HMAC headers.
      const fwdHeaders = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Encoding': 'identity',
        ...signProxyHeaders({ secret: hmacSecret, moduleId, sub, email, amr }),
      };

      try {
        const upRes = await fetch(`${upstreamBase}/${subPath}`, {
          method: 'POST',
          headers: fwdHeaders,
          body: Buffer.concat(chunks),
          redirect: 'error',
        });
        if (upRes.headers.get('content-encoding')) {
          await upRes.body?.cancel?.();
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'INTERNAL', message: 'Upstream Content-Encoding rejected.' }));
          return;
        }
        const upChunks = [];
        let upTotal = 0;
        if (upRes.body) {
          const reader = upRes.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            upTotal += value.byteLength;
            if (upTotal > MAX_BYTES) {
              await reader.cancel();
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ code: 'INTERNAL', message: 'Upstream response exceeds 64 KiB cap.' }));
              return;
            }
            upChunks.push(Buffer.from(value));
          }
        }
        res.writeHead(upRes.status, { 'Content-Type': upRes.headers.get('content-type') || 'application/json' });
        res.end(Buffer.concat(upChunks));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'INTERNAL', message: err instanceof Error ? err.message : 'Upstream failed.' }));
      }
      return;
    }

    if (distWebDir && urlPath.startsWith('/ui')) {
      const rel = urlPath.replace(/^\/ui\/?/, '') || 'index.html';
      const candidate = path.resolve(distWebDir, rel);
      const safeRoot = path.resolve(distWebDir);
      const filePath = candidate.startsWith(safeRoot + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(safeRoot, 'index.html');
      if (fs.existsSync(filePath)) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, safeHost, resolve);
  });
  const addr = server.address();
  const baseUrl = `http://${safeHost === '::1' ? '[::1]' : safeHost}:${addr.port}`;
  return {
    baseUrl,
    proxyPrefix: `${baseUrl}${prefix}`,
    notice: 'Web-contract & layout harness — NOT a native iOS/Android runtime substitute.',
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
