import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as hegel from '@hegeldev/hegel';
import * as gs from '@hegeldev/hegel/generators';
import { encode } from 'uqr';
import { resolveOriginFirstDeepLink } from '../../../packages/core/src/api/deeplink.ts';
import {
  buildPairingBundlePayload,
  isPairingBundle,
  parsePairingInput,
} from '../../../packages/core/src/api/pairing.ts';
import { parseZeroPiiPushPayload, resolvePushTargetRoute } from '../../../packages/plugin-converge/src/notifications/routing.ts';
import { clampPercent, formatAnchorRef, mapTapToContainedImagePercent } from '../../../packages/core/src/utils/coordinates.ts';

const PAIRED_CELL = {
  id: 'https://api.example.com',
  apiBaseUrl: 'https://api.example.com',
  webBaseUrl: 'https://studio.example.com',
  universalLinkHost: 'events.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'US Dev',
};

test('Hegel property: clampPercent and formatAnchorRef stay within [0, 100]', () => {
  hegel.test(
    (tc) => {
      const x = tc.draw(gs.integers({ minValue: -10000, maxValue: 10000 }));
      const y = tc.draw(gs.integers({ minValue: -10000, maxValue: 10000 }));
      const cx = clampPercent(x);
      const cy = clampPercent(y);
      assert.ok(cx >= 0 && cx <= 100, `cx=${cx} out of bounds for x=${x}`);
      assert.ok(cy >= 0 && cy <= 100, `cy=${cy} out of bounds for y=${y}`);
      assert.equal(formatAnchorRef('shot-1', x, y), `shot-1@x=${cx},y=${cy}`);
    },
    { testCases: 100 },
  );
});

test('Hegel property: parsePairingInput round-trips HTTPS origins and rejects unsafe URLs', () => {
  hegel.test(
    (tc) => {
      const label = tc.draw(
        gs.fromRegex('[a-z0-9]{2,12}'),
      );
      const apiUrl = `https://${label}.example.com`;
      const payload = parsePairingInput(JSON.stringify({ apiUrl, region: 'US', displayName: 'Cell' }));
      assert.equal(payload.apiUrl, apiUrl);
      assert.equal(payload.region, 'us');

      assert.throws(() => parsePairingInput(`http://${label}.example.com`));
      assert.throws(() => parsePairingInput(`https://user:pass@${label}.example.com`));
      assert.throws(() => parsePairingInput(`https://${label}.example.com?token=abc`));
      assert.throws(() => parsePairingInput(`https://${label}.example.com#frag`));
    },
    { testCases: 60 },
  );
});

test('Hegel property: v2 bundle builder/parser round-trips valid bundles and rejects unsafe entries', () => {
  hegel.test(
    (tc) => {
      const a = tc.draw(gs.fromRegex('[a-z0-9]{2,10}'));
      const b = tc.draw(gs.fromRegex('[a-z0-9]{2,10}'));
      const raw = buildPairingBundlePayload(
        [
          { plane: 'CONVERGE', apiUrl: `https://c-${a}.example.com/`, region: 'US' },
          { plane: 'DIVERGE', apiUrl: `https://d-${b}.example.com`, region: 'US' },
        ],
        'Org Label',
      );
      const parsed = parsePairingInput(raw);
      assert.equal(isPairingBundle(parsed), true);
      if (isPairingBundle(parsed)) {
        assert.equal(parsed.v, 2);
        assert.equal(parsed.orgLabel, 'Org Label');
        assert.equal(parsed.cells.length, 2);
        assert.equal(parsed.cells[0].plane, 'converge');
        assert.equal(parsed.cells[0].apiUrl, `https://c-${a}.example.com`);
        assert.equal(parsed.cells[1].plane, 'diverge');
        assert.equal(parsed.cells[1].apiUrl, `https://d-${b}.example.com`);
      }

      assert.throws(() =>
        parsePairingInput(
          JSON.stringify({
            v: 2,
            cells: [
              { plane: 'converge', apiUrl: `https://c-${a}.example.com`, region: 'us' },
              { plane: 'converge', apiUrl: `https://d-${b}.example.com`, region: 'US' },
            ],
          }),
        ),
      );
      assert.throws(() =>
        parsePairingInput(
          JSON.stringify({
            v: 2,
            token: 'secret',
            cells: [{ plane: 'converge', apiUrl: `https://c-${a}.example.com`, region: 'us' }],
          }),
        ),
      );
      assert.throws(() =>
        parsePairingInput(
          JSON.stringify({
            v: 2,
            cells: [{ plane: 'converge', apiUrl: 'https://10.0.0.1', region: 'us' }],
          }),
        ),
      );
      assert.throws(() =>
        parsePairingInput(
          JSON.stringify({
            v: 2,
            cells: [{ plane: 'converge', apiUrl: `http://c-${a}.example.com`, region: 'us' }],
          }),
        ),
      );
    },
    { testCases: 50 },
  );
});

test('Hegel property: resolveOriginFirstDeepLink rejects traversal and double-slash segments', () => {
  hegel.test(
    (tc) => {
      const seg = tc.draw(gs.fromRegex('[a-z0-9_-]{1,12}'));
      const prefix = tc.draw(gs.sampledFrom(['/missions/', '/runs/', '/incidents/']));
      const badKind = tc.draw(gs.sampledFrom(['..', '%2e%2e', '%2E%2E', '\\', '//']));
      const badUrl = `https://events.example.com/ui${prefix}${seg}${badKind}ops`;
      const res = resolveOriginFirstDeepLink(badUrl, [PAIRED_CELL]);
      assert.equal(res.ok, false, `Expected rejection for ${badUrl}`);

      const multiSegUrl = `https://events.example.com/ui${prefix}${seg}/extra`;
      const multiRes = resolveOriginFirstDeepLink(multiSegUrl, [PAIRED_CELL]);
      assert.equal(multiRes.ok, false, `Expected multi-segment rejection for ${multiSegUrl}`);

      const goodUrl = `https://events.example.com/ui${prefix}${seg}`;
      const okRes = resolveOriginFirstDeepLink(goodUrl, [PAIRED_CELL]);
      assert.equal(okRes.ok, true, `Expected acceptance for ${goodUrl}`);
      if (okRes.ok) {
        assert.equal(okRes.targetPath, `${prefix}${seg}`);
      }
    },
    { testCases: 100 },
  );
});

test('Hegel property: mapTapToContainedImagePercent always yields [0, 100] coords', () => {
  hegel.test(
    (tc) => {
      const stageW = tc.draw(gs.integers({ minValue: 1, maxValue: 2000 }));
      const stageH = tc.draw(gs.integers({ minValue: 1, maxValue: 2000 }));
      const imgW = tc.draw(gs.integers({ minValue: 0, maxValue: 4000 }));
      const imgH = tc.draw(gs.integers({ minValue: 0, maxValue: 4000 }));
      const tapX = tc.draw(gs.integers({ minValue: -500, maxValue: 2500 }));
      const tapY = tc.draw(gs.integers({ minValue: -500, maxValue: 2500 }));
      const mapped = mapTapToContainedImagePercent(tapX, tapY, stageW, stageH, imgW, imgH);
      assert.ok(mapped.x >= 0 && mapped.x <= 100, `mapped.x=${mapped.x} out of range`);
      assert.ok(mapped.y >= 0 && mapped.y <= 100, `mapped.y=${mapped.y} out of range`);
    },
    { testCases: 100 },
  );
});

test('Hegel property: uqr encodes arbitrary zero-secret pairing JSON without throwing', () => {
  hegel.test(
    (tc) => {
      const label = tc.draw(gs.fromRegex('[a-z0-9]{2,10}'));
      const raw = JSON.stringify({ apiUrl: `https://${label}.example.com`, region: 'us' });
      const mat = encode(raw, { ecc: 'M', border: 2 });
      assert.ok(mat.size >= 21);
      assert.equal(mat.data.length, mat.size);
    },
    { testCases: 25 },
  );
});

test('Hegel property: parseZeroPiiPushPayload rejects invalid target IDs and yields safe routes', () => {
  hegel.test(
    (tc) => {
      const target = tc.draw(gs.fromRegex('[a-zA-Z0-9_-]{1,20}'));
      const kind = tc.draw(
        gs.sampledFrom([
          'plan_approval',
          'clarification',
          'mission_escalated',
          'mission_merged',
          'mission_converged',
          'escalation',
          'run_merged',
          'run_converged',
        ]),
      );
      const badFrag = tc.draw(gs.sampledFrom(['..', '/', '\\', '?', '#', ' ', '%2e%2e']));
      assert.equal(
        parseZeroPiiPushPayload({ cell_id: 'us', kind, target_id: `${target}${badFrag}x` }),
        null,
      );

      const parsed = parseZeroPiiPushPayload({ cell_id: 'US', kind, target_id: target });
      assert.ok(parsed !== null);
      assert.equal(parsed.cell_id, 'us');
      const routed = resolvePushTargetRoute(parsed, [PAIRED_CELL]);
      assert.equal(routed.ok, true);
      if (routed.ok) {
        const expectedPrefix =
          kind === 'plan_approval' ||
          kind === 'clarification' ||
          kind === 'mission_escalated' ||
          kind === 'mission_merged' ||
          kind === 'mission_converged'
            ? '/missions/'
            : '/runs/';
        assert.ok(routed.targetPath.startsWith(expectedPrefix), `unexpected route ${routed.targetPath}`);
        assert.ok(!routed.targetPath.includes('..'));
      }
    },
    { testCases: 100 },
  );
});
