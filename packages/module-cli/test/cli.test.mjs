// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startDevHarness } from '../src/dev.mjs';
import { scaffoldModule } from '../src/init.mjs';
import { assertLoopbackHost, startMockOidcServer } from '../src/mock-oidc.mjs';
import { computeConfirmHash, validateBlocks, validateModule } from '../src/validate.mjs';

test('assertLoopbackHost refuses non-loopback hosts', () => {
  assert.equal(assertLoopbackHost('127.0.0.1'), '127.0.0.1');
  assert.equal(assertLoopbackHost('localhost'), 'localhost');
  assert.equal(assertLoopbackHost('::1'), '::1');
  assert.throws(() => assertLoopbackHost('0.0.0.0'));
  assert.throws(() => assertLoopbackHost('evil.example.com'));
});

test('scaffoldModule creates Go and Python starters', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-cli-'));
  try {
    const goDir = scaffoldModule({ dir: path.join(tmp, 'go-mod'), lang: 'go', id: 'spend-go' });
    assert.ok(fs.existsSync(path.join(goDir, 'main.go')));
    assert.ok(fs.existsSync(path.join(goDir, 'Dockerfile')));
    const pyDir = scaffoldModule({ dir: path.join(tmp, 'py-mod'), lang: 'python', id: 'spend-py' });
    assert.ok(fs.existsSync(path.join(pyDir, 'app.py')));
    assert.ok(fs.existsSync(path.join(pyDir, 'pyproject.toml')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('computeConfirmHash matches cross-SDK golden vector', () => {
  assert.equal(
    computeConfirmHash('freeze_budget', 'Freeze task budget?', 'Halts further spend for run wf-1.', { b: '2', a: '1' }),
    'ffb2bfebb3b5f79b2f800be1de5293e93c9dfa2185aea67f0233319ee64c249e',
  );
});

test('validateModule passes 12/12 checks and dev harness strips Cookie/Authorization & rejects Content-Encoding', async () => {
  const secret = 'cli-test-secret';
  const moduleId = 'cli-mod';
  const seen = new Map();
  let lastUpstreamHeaders = null;
  let sendCompressed = false;

  const modSrv = http.createServer(async (req, res) => {
    lastUpstreamHeaders = req.headers;
    const urlPath = (req.url || '/').split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (urlPath === '/auth/config') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ contractVersion: 'remote.module.v1alpha1', moduleId, cellRegion: 'us' }));
      return;
    }
    if (sendCompressed) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end('compressed');
      return;
    }
    const ct = String(req.headers['content-type'] || '');
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(ct)) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'INVALID_ARGUMENT', message: 'json required' }));
      return;
    }
    const sig = req.headers['x-remote-module-signature'];
    const authz = req.headers.authorization;
    if ((!sig || sig === '0'.repeat(64)) && !String(authz || '').startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'auth required' }));
      return;
    }
    const raw = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > 64 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'INVALID_ARGUMENT', message: 'too large' }));
        return;
      }
      raw.push(c);
    }
    const body = raw.length ? JSON.parse(Buffer.concat(raw).toString('utf8')) : {};
    const ch = computeConfirmHash('freeze', 'Freeze?', 'Halts wf-1', { runId: 'wf-1' });
    const view = {
      title: 'CLI Mod',
      generatedAt: '2026-12-26T12:00:00Z',
      viewEtag: 'valid.etag',
      blocks: [
        { type: 'metrics', items: [{ label: 'State', value: 'Active' }] },
        { type: 'kv_list', pairs: [{ key: 'env', value: 'dev' }] },
        { type: 'item_list', rows: [{ id: 'r1', title: 'Row 1', onTap: { type: 'navigate', screenId: 'overview' } }] },
        { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [{ id: 't1', cells: { k: 'v' } }] },
        {
          type: 'actions',
          actions: [
            {
              id: 'freeze',
              label: 'Freeze',
              target: {
                type: 'mutate',
                actionId: 'freeze',
                actionClass: 'emergency_stop',
                params: { runId: 'wf-1' },
                confirm: 'slide_with_reason',
                confirmTitle: 'Freeze?',
                confirmSummary: 'Halts wf-1',
                requireFreshAuthMinutes: 15,
                requirePasskeyAmr: true,
              },
            },
          ],
        },
      ],
    };
    res.setHeader('Content-Type', 'application/json');
    if (urlPath === '/v1alpha1/manifest') {
      res.writeHead(200);
      res.end(JSON.stringify({ contractVersion: 'remote.module.v1alpha1', moduleId, displayName: 'CLI Mod', cellRegion: 'us', ownerTeam: 'platform' }));
      return;
    }
    if (urlPath === '/v1alpha1/slot') {
      res.writeHead(200);
      res.end(JSON.stringify(view));
      return;
    }
    if (urlPath === '/v1alpha1/screen') {
      if (body.screenId !== 'overview') {
        res.writeHead(404);
        res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'missing' }));
        return;
      }
      res.writeHead(200);
      res.end(JSON.stringify(view));
      return;
    }
    if (urlPath === '/v1alpha1/action') {
      const amr = String(req.headers['x-remote-module-amr'] || '');
      const at = Number(req.headers['x-remote-module-auth-time'] || 0);
      if (amr !== 'hwk') {
        res.writeHead(403);
        res.end(JSON.stringify({ code: 'PASSKEY_REQUIRED', message: 'passkey required' }));
        return;
      }
      if (Math.floor(Date.now() / 1000) - at > 900) {
        res.writeHead(403);
        res.end(JSON.stringify({ code: 'FRESH_AUTH_REQUIRED', message: 'fresh auth required' }));
        return;
      }
      if (body.expectedViewEtag !== 'valid.etag') {
        res.writeHead(409);
        res.end(JSON.stringify({ code: 'VIEW_STALE', message: 'stale' }));
        return;
      }
      if (body.displayedConfirmHash !== ch) {
        res.writeHead(409);
        res.end(JSON.stringify({ code: 'CONFIRM_MISMATCH', message: 'mismatch' }));
        return;
      }
      if (!String(body.reason || '').trim()) {
        res.writeHead(422);
        res.end(JSON.stringify({ code: 'VALIDATION_ERROR', message: 'reason required', fieldErrors: { reason: 'Required' } }));
        return;
      }
      const prev = seen.get(body.idempotencyKey);
      if (prev) {
        if (prev !== body.reason) {
          res.writeHead(409);
          res.end(JSON.stringify({ code: 'IDEMPOTENCY_KEY_CONFLICT', message: 'conflict' }));
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ statusMessage: 'Frozen', tone: 'warn', refreshView: true }));
        return;
      }
      seen.set(body.idempotencyKey, body.reason);
      res.writeHead(200);
      res.end(JSON.stringify({ statusMessage: 'Frozen', tone: 'warn', refreshView: true }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise((resolve) => modSrv.listen(0, '127.0.0.1', resolve));
  const modPort = modSrv.address().port;
  const modUrl = `http://127.0.0.1:${modPort}`;
  const harness = await startDevHarness({ upstream: modUrl, moduleId, hmacSecret: secret, port: 0 });
  const oidc = await startMockOidcServer();

  try {
    const out = await validateModule({ url: modUrl, moduleId, hmacSecret: secret, mockOidc: true });
    assert.equal(out.passed, true, JSON.stringify(out.results, null, 2));
    assert.equal(out.results.length, 13);

    // Mock Envoy proxy strips Cookie/Authorization & signs HMAC.
    const proxied = await fetch(`${harness.proxyPrefix}v1alpha1/manifest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'session=secret-cookie',
        Authorization: 'Bearer stolen',
      },
      body: JSON.stringify({ client: {} }),
    });
    assert.equal(proxied.status, 200);
    assert.equal(lastUpstreamHeaders.cookie, undefined);
    assert.equal(lastUpstreamHeaders.authorization, undefined);
    assert.ok(lastUpstreamHeaders['x-remote-module-signature']);

    // Mock Envoy proxy rejects upstream Content-Encoding.
    sendCompressed = true;
    const comp = await fetch(`${harness.proxyPrefix}v1alpha1/manifest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: {} }),
    });
    assert.equal(comp.status, 502);

    // Mock OIDC rotates key cleanly.
    const kid2 = oidc.rotateKey();
    assert.equal(kid2, 'mock-k2');
  } finally {
    await oidc.close();
    await harness.close();
    await new Promise((resolve) => modSrv.close(resolve));
  }
});

test('validateBlocks rejects P0 block-schema drift and slot filter_bar', () => {
  assert.match(validateBlocks([{ type: 'kv_list', items: [] }]) || '', /pairs/);
  assert.match(validateBlocks([{ type: 'item_list', items: [] }]) || '', /rows/);
  assert.match(
    validateBlocks([{ type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [{ k: 'v' }] }]) || '',
    /cells/,
  );
  assert.match(
    validateBlocks([{ type: 'item_list', rows: [{ id: '1', title: 'X', onTap: { type: 'mutate' } }] }]) || '',
    /non-mutate/,
  );
  assert.match(
    validateBlocks([{ type: 'filter_bar', submitScreenId: 'overview', controls: [] }], { isSlot: true }) || '',
    /screen-only/,
  );
  assert.equal(validateBlocks([{ type: 'filter_bar', submitScreenId: 'overview', controls: [] }], { isSlot: false }), null);
});
