// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { startMockOidcServer } from './mock-oidc.mjs';

const MAX_BYTES = 64 * 1024;
const ALLOWED_BLOCKS = new Set([
  'alert',
  'metrics',
  'chart',
  'filter_bar',
  'kv_list',
  'item_list',
  'table',
  'log_snippet',
  'actions',
]);
const BLOCK_ITEM_LIMITS = {
  metrics: { key: 'items', max: 6 },
  chart: { key: 'points', max: 60 },
  filter_bar: { key: 'controls', max: 4 },
  kv_list: { key: 'pairs', max: 20 },
  item_list: { key: 'rows', max: 50 },
  table: { key: 'rows', max: 50 },
  log_snippet: { key: 'lines', max: 200 },
  actions: { key: 'actions', max: 4 },
};
const NON_MUTATE_TARGETS = new Set(['open_link', 'navigate', 'open_core']);
const CLIENT_INFO = {
  remoteVersion: '0.6.0',
  platform: 'web',
  blockTypes: [...ALLOWED_BLOCKS],
};
const BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

export function stripBiDi(s) {
  return String(s).replace(BIDI_RE, '');
}

export function computeConfirmHash(actionId, confirmTitle, confirmSummary, params = {}) {
  const h = crypto.createHash('sha256');
  const writeNull = (val) => {
    h.update(stripBiDi(val), 'utf8');
    h.update(Buffer.from([0]));
  };
  writeNull('v1alpha1');
  writeNull(actionId);
  writeNull(confirmTitle);
  writeNull(confirmSummary);
  for (const k of Object.keys(params).sort()) {
    writeNull(`${k}=${params[k]}`);
  }
  return h.digest('hex');
}

export function signProxyHeaders({
  secret,
  moduleId,
  sub = 'alice',
  email = 'alice@example.com',
  groups = 'engineer',
  authTime = String(Math.floor(Date.now() / 1000)),
  amr = 'pwd',
  channel = 'WEB_INTERACTIVE',
  ts = String(Math.floor(Date.now() / 1000)),
}) {
  const h = crypto.createHmac('sha256', secret);
  for (const field of [moduleId, sub, email, groups, authTime, amr, channel, ts]) {
    const buf = Buffer.from(field, 'utf8');
    h.update(`${buf.length}:`);
    h.update(buf);
    h.update('\n');
  }
  return {
    'X-Remote-Module-Id': moduleId,
    'X-Remote-Module-Sub': sub,
    'X-Remote-Module-Email': email,
    'X-Remote-Module-Groups': groups,
    ...(authTime ? { 'X-Remote-Module-Auth-Time': authTime } : {}),
    ...(amr ? { 'X-Remote-Module-Amr': amr } : {}),
    'X-Remote-Module-Channel': channel,
    'X-Remote-Module-Timestamp': ts,
    'X-Remote-Module-Signature': h.digest('hex'),
  };
}

export function validateBlocks(blocks, { isSlot = false } = {}) {
  if (!Array.isArray(blocks)) return 'blocks must be an array';
  if (blocks.length > 20) return `blocks length ${blocks.length} exceeds maxItems 20`;
  for (const b of blocks) {
    if (!b || typeof b !== 'object' || !ALLOWED_BLOCKS.has(b.type)) {
      return `unsupported block type "${b?.type}"`;
    }
    if (isSlot && b.type === 'filter_bar') {
      return 'filter_bar is screen-only and forbidden in /v1alpha1/slot';
    }
    if (b.type === 'alert') {
      if (typeof b.title !== 'string' || typeof b.body !== 'string') {
        return 'alert block requires string title and body';
      }
    }
    const lim = BLOCK_ITEM_LIMITS[b.type];
    if (lim) {
      if (!Array.isArray(b[lim.key])) {
        return `${b.type}.${lim.key} must be an array`;
      }
      if (b[lim.key].length > lim.max) {
        return `${b.type}.${lim.key} length ${b[lim.key].length} exceeds maxItems ${lim.max}`;
      }
    }
    if (b.type === 'kv_list') {
      for (const pair of b.pairs) {
        if (!pair || typeof pair !== 'object' || typeof pair.key !== 'string' || typeof pair.value !== 'string') {
          return 'kv_list.pairs items must have string key and value';
        }
      }
    }
    if (b.type === 'item_list') {
      for (const row of b.rows) {
        if (!row || typeof row !== 'object' || typeof row.id !== 'string' || typeof row.title !== 'string') {
          return 'item_list.rows items must have string id and title';
        }
        if (row.onTap !== undefined && row.onTap !== null) {
          if (!NON_MUTATE_TARGETS.has(row.onTap?.type)) {
            return `item_list.rows[].onTap must be a non-mutate target, got "${row.onTap?.type}"`;
          }
        }
      }
    }
    if (b.type === 'table') {
      if (!Array.isArray(b.columns) || b.columns.length > 6) {
        return 'table.columns must be an array with maxItems 6';
      }
      for (const row of b.rows) {
        if (
          !row ||
          typeof row !== 'object' ||
          typeof row.id !== 'string' ||
          !row.cells ||
          typeof row.cells !== 'object' ||
          Array.isArray(row.cells)
        ) {
          return 'table.rows items must have string id and object cells';
        }
        for (const v of Object.values(row.cells)) {
          if (typeof v !== 'string') {
            return 'table.rows[].cells values must be strings';
          }
        }
      }
    }
  }
  return null;
}

function validateViewResponse(res, { isSlot = false } = {}) {
  if (!res.json || typeof res.json !== 'object') return 'view response must be JSON object';
  const ct = String(res.headers.get('content-type') || '');
  if (!/^application\/json(?:\s*;|$)/i.test(ct)) return `unexpected content-type "${ct}"`;
  const cc = String(res.headers.get('cache-control') || '');
  if (!/no-store/i.test(cc)) return `missing Cache-Control: no-store (got "${cc}")`;
  const xcto = String(res.headers.get('x-content-type-options') || '');
  if (xcto.toLowerCase() !== 'nosniff') return `missing X-Content-Type-Options: nosniff (got "${xcto}")`;
  if (typeof res.json.title !== 'string') return 'ViewResponse.title must be a string';
  if (typeof res.json.generatedAt !== 'string' || !res.json.generatedAt) return 'ViewResponse.generatedAt must be a non-empty string';
  return validateBlocks(res.json.blocks, { isSlot });
}

function findMutateAction(view) {
  for (const b of view?.blocks || []) {
    if (b?.type === 'actions' && Array.isArray(b.actions)) {
      const hit = b.actions.find((a) => a?.target?.type === 'mutate');
      if (hit) return hit.target;
    }
  }
  return null;
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/auth/config`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/auth/config`);
}

async function reqJson(url, { method = 'POST', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, bytes: Buffer.byteLength(text, 'utf8'), json };
}

/**
 * Runs 13 adversarial remote.module.v1alpha1 conformance checks against a live module.
 */
export async function validateModule({
  url,
  moduleId,
  hmacSecret = 'dev-hmac-secret',
  mockOidc = false,
  oidcHost = '127.0.0.1',
  oidcPort = 0,
  clientId = 'remote-cli-test',
  execCmd = null,
  actionInputs = {},
  actionReason = 'Conformance check',
  screenId = 'overview',
  slotName = 'run_detail_links',
  slotContext = { cellRegion: 'us', runId: 'wf-1' },
}) {
  const baseUrl = url.replace(/\/+$/, '');
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
  };

  let oidc = null;
  let child = null;
  try {
    if (mockOidc) {
      oidc = await startMockOidcServer({ host: oidcHost, port: oidcPort });
    }
    if (execCmd) {
      const env = {
        ...process.env,
        MODULE_HMAC_SECRET: hmacSecret,
        MODULE_CELL_REGION: slotContext.cellRegion || 'us',
        ...(oidc
          ? {
              REMOTE_ALLOW_LOOPBACK_OIDC: '1',
              MODULE_OIDC_ISSUER: oidc.issuer,
              MODULE_OIDC_CLIENT_ID: clientId,
            }
          : {}),
      };
      child = spawn(execCmd, {
        shell: true,
        env,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout?.resume();
      child.stderr?.resume();
      await waitForHealth(baseUrl);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const hmacHeaders = (overrides = {}) => ({
      'Content-Type': 'application/json',
      ...signProxyHeaders({ secret: hmacSecret, moduleId, authTime: String(nowSec - 30), amr: 'hwk', ...overrides }),
    });

    // 1. GET /auth/config
    const cfg = await reqJson(`${baseUrl}/auth/config`, { method: 'GET' });
    check(
      'auth_config',
      cfg.status === 200 && cfg.json?.contractVersion === 'remote.module.v1alpha1' && cfg.json?.cellRegion && cfg.json.cellRegion !== 'default',
      `status=${cfg.status} contract=${cfg.json?.contractVersion} region=${cfg.json?.cellRegion}`,
    );
    const resolvedModuleId = moduleId || cfg.json?.moduleId;

    // 2. 401 on unauthenticated POST /v1alpha1/manifest
    const unauth = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
      headers: { 'Content-Type': 'application/json' },
      body: { client: CLIENT_INFO },
    });
    check('reject_unauthenticated', unauth.status === 401, `status=${unauth.status}`);

    // 3. 415 on non-JSON Content-Type
    const badCt = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
      headers: { ...hmacHeaders({ moduleId: resolvedModuleId }), 'Content-Type': 'text/plain' },
      body: '{}',
    });
    check('reject_non_json_ct', badCt.status === 415, `status=${badCt.status}`);

    // 4. HMAC-signed manifest
    const man = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
      headers: hmacHeaders({ moduleId: resolvedModuleId }),
      body: { client: CLIENT_INFO },
    });
    check(
      'hmac_manifest',
      man.status === 200 && man.json?.moduleId === resolvedModuleId && man.bytes <= MAX_BYTES,
      `status=${man.status} bytes=${man.bytes}`,
    );

    // 5. Tampered HMAC signature -> 401
    const badSig = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
      headers: { ...hmacHeaders({ moduleId: resolvedModuleId }), 'X-Remote-Module-Signature': '0'.repeat(64) },
      body: { client: CLIENT_INFO },
    });
    check('reject_tampered_hmac', badSig.status === 401, `status=${badSig.status}`);

    // 6. OIDC Bearer manifest (when --mock-oidc enabled)
    if (oidc) {
      const tok = oidc.mintToken({ aud: clientId, sub: 'alice', email: 'alice@example.com', authTime: nowSec - 30, amr: ['hwk'] });
      const oidcMan = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: { client: { ...CLIENT_INFO, platform: 'ios' } },
      });
      check('oidc_bearer_manifest', oidcMan.status === 200, `status=${oidcMan.status}`);
    } else {
      check('oidc_bearer_manifest', true, 'skipped (--mock-oidc not set)');
    }

    // 7. Slot schema, headers & 64 KiB cap
    const slotRes = await reqJson(`${baseUrl}/v1alpha1/slot`, {
      headers: hmacHeaders({ moduleId: resolvedModuleId }),
      body: { slot: slotName, context: slotContext, client: CLIENT_INFO },
    });
    const slotErr = slotRes.status === 200 ? validateViewResponse(slotRes, { isSlot: true }) : `status=${slotRes.status}`;
    check('slot_schema_and_cap', slotRes.status === 200 && !slotErr && slotRes.bytes <= MAX_BYTES, slotErr || `bytes=${slotRes.bytes}`);

    // 8. Screen schema, headers & 404 NOT_FOUND on unknown screen
    const scrRes = await reqJson(`${baseUrl}/v1alpha1/screen`, {
      headers: hmacHeaders({ moduleId: resolvedModuleId }),
      body: { screenId, params: {}, client: CLIENT_INFO },
    });
    const scrErr = scrRes.status === 200 ? validateViewResponse(scrRes, { isSlot: false }) : `status=${scrRes.status}`;
    const missScr = await reqJson(`${baseUrl}/v1alpha1/screen`, {
      headers: hmacHeaders({ moduleId: resolvedModuleId }),
      body: { screenId: 'nonexistent-screen-xyz', params: {}, client: CLIENT_INFO },
    });
    check(
      'screen_schema_and_404',
      scrRes.status === 200 && !scrErr && missScr.status === 404 && missScr.json?.code === 'NOT_FOUND',
      scrErr || `missStatus=${missScr.status} missCode=${missScr.json?.code}`,
    );

    const mutate = findMutateAction(slotRes.json) || findMutateAction(scrRes.json);
    const activeView = findMutateAction(slotRes.json) ? slotRes.json : scrRes.json;
    if (!mutate || !activeView?.viewEtag) {
      check('action_step_up', true, 'skipped (no mutate action)');
      check('action_confirm_mismatch_409', true, 'skipped (no mutate action)');
      check('action_validation_422_non_caching', true, 'skipped (no mutate action)');
      check('action_execute_replay_conflict', true, 'skipped (no mutate action)');
    } else {
      const ch = computeConfirmHash(mutate.actionId, mutate.confirmTitle, mutate.confirmSummary, mutate.params || {});
      const baseActionBody = {
        actionId: mutate.actionId,
        params: mutate.params || {},
        inputs: actionInputs,
        reason: actionReason,
        expectedViewEtag: activeView.viewEtag,
        displayedConfirmHash: ch,
        idempotencyKey: `cli-idem-${Date.now()}`,
        client: CLIENT_INFO,
      };

      // 9. Stale auth_time -> 403 FRESH_AUTH_REQUIRED (and missing passkey -> 403 PASSKEY_REQUIRED)
      const staleRes = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId, authTime: String(nowSec - 3600), amr: 'hwk' }),
        body: baseActionBody,
      });
      let passkeyOk = true;
      let pkDetail = '';
      if (mutate.requirePasskeyAmr) {
        const pkRes = await reqJson(`${baseUrl}/v1alpha1/action`, {
          headers: hmacHeaders({ moduleId: resolvedModuleId, authTime: String(nowSec - 30), amr: 'pwd' }),
          body: baseActionBody,
        });
        passkeyOk = pkRes.status === 403 && pkRes.json?.code === 'PASSKEY_REQUIRED';
        pkDetail = ` passkeyStatus=${pkRes.status}`;
      }
      check(
        'action_step_up',
        staleRes.status === 403 && staleRes.json?.code === 'FRESH_AUTH_REQUIRED' && passkeyOk,
        `staleStatus=${staleRes.status}${pkDetail}`,
      );

      // 10. Tampered confirmHash -> 409 CONFIRM_MISMATCH; tampered viewEtag -> 409 VIEW_STALE
      const badCh = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: { ...baseActionBody, displayedConfirmHash: '0'.repeat(64) },
      });
      const badEtag = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: { ...baseActionBody, expectedViewEtag: 'bad.etag' },
      });
      check(
        'action_confirm_mismatch_409',
        badCh.status === 409 && badCh.json?.code === 'CONFIRM_MISMATCH' && badEtag.status === 409 && badEtag.json?.code === 'VIEW_STALE',
        `badCh=${badCh.status}/${badCh.json?.code} badEtag=${badEtag.status}/${badEtag.json?.code}`,
      );

      // 11. Empty reason -> 422 VALIDATION_ERROR without consuming idempotencyKey
      const r422 = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: { ...baseActionBody, reason: '' },
      });
      check(
        'action_validation_422_non_caching',
        r422.status === 422 && r422.json?.code === 'VALIDATION_ERROR',
        `status=${r422.status} code=${r422.json?.code}`,
      );

      // 12. Valid 200 -> exact replay 200 -> mutated payload 409 IDEMPOTENCY_KEY_CONFLICT
      const rOk = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: baseActionBody,
      });
      const rReplay = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: baseActionBody,
      });
      const rConflict = await reqJson(`${baseUrl}/v1alpha1/action`, {
        headers: hmacHeaders({ moduleId: resolvedModuleId }),
        body: { ...baseActionBody, reason: `${actionReason} (mutated)` },
      });
      check(
        'action_execute_replay_conflict',
        rOk.status === 200 && rReplay.status === 200 && rConflict.status === 409 && rConflict.json?.code === 'IDEMPOTENCY_KEY_CONFLICT',
        `ok=${rOk.status} replay=${rReplay.status} conflict=${rConflict.status}/${rConflict.json?.code}`,
      );
    }

    // 13. Oversized request body (> 64 KiB) -> 413
    const bigRes = await reqJson(`${baseUrl}/v1alpha1/manifest`, {
      headers: hmacHeaders({ moduleId: resolvedModuleId }),
      body: ' '.repeat(MAX_BYTES + 1024),
    });
    check('reject_oversized_body_413', bigRes.status === 413, `status=${bigRes.status}`);
  } finally {
    if (child && child.pid) {
      const killGroup = (sig) => {
        try {
          if (process.platform !== 'win32') process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          // already exited
        }
      };
      killGroup('SIGTERM');
      await new Promise((r) => {
        const timer = setTimeout(() => {
          killGroup('SIGKILL');
          r();
        }, 1500);
        child.once('exit', () => {
          clearTimeout(timer);
          r();
        });
      });
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
    if (oidc) {
      await oidc.close();
    }
  }

  return {
    passed: results.every((r) => r.ok),
    results,
  };
}
