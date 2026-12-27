// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleModeACallbackRequest } from './edge-worker.ts';

const dir = path.dirname(fileURLToPath(import.meta.url));
const aasa = fs.readFileSync(path.join(dir, 'apple-app-site-association'), 'utf8');
const assetlinks = fs.readFileSync(path.join(dir, 'assetlinks.json'), 'utf8');

test('serves AASA and assetlinks.json cleanly', () => {
  const r1 = handleModeACallbackRequest(
    { url: 'https://callback.divergedev.io/.well-known/apple-app-site-association' },
    aasa,
    assetlinks,
  );
  assert.equal(r1.status, 200);
  assert.ok(JSON.parse(r1.body).webcredentials.apps.length > 0);
  assert.ok(JSON.parse(r1.body).applinks.details.length > 0);

  const r2 = handleModeACallbackRequest(
    { url: 'https://callback.divergedev.io/.well-known/assetlinks.json' },
    aasa,
    assetlinks,
  );
  assert.equal(r2.status, 200);
  assert.equal(JSON.parse(r2.body)[0].target.package_name, 'io.divergedev.remote');
});

test('scrubs ?code= on HTTP callback fallback with 400 and strict headers', () => {
  const secretCode = 'super-secret-oauth-code-123';
  const res = handleModeACallbackRequest(
    { url: `https://callback.divergedev.io/auth/mobile/callback?code=${secretCode}&state=xyz` },
    aasa,
    assetlinks,
  );
  assert.equal(res.status, 400);
  assert.equal(res.logPath, '/auth/mobile/callback');
  assert.equal(res.logPath.includes(secretCode), false);
  assert.equal(res.body.includes(secretCode), false);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
  assert.ok(res.headers['Content-Security-Policy'].includes("default-src 'none'"));

  const resSlash = handleModeACallbackRequest(
    { url: `https://callback.divergedev.io/auth/mobile/callback/?code=${secretCode}` },
    aasa,
    assetlinks,
  );
  assert.equal(resSlash.status, 400);
  assert.equal(resSlash.logPath.includes(secretCode), false);
  assert.equal(resSlash.body.includes(secretCode), false);
});
