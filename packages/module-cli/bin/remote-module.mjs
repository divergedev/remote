#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { scaffoldModule } from '../src/init.mjs';
import { validateModule } from '../src/validate.mjs';
import { startDevHarness } from '../src/dev.mjs';

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parseArgs(rest);

  if (cmd === 'init') {
    const dir = pos[0] || './my-module';
    const created = scaffoldModule({
      dir,
      lang: String(flags.lang || 'go'),
      id: String(flags.id || 'my-module'),
      region: String(flags.region || 'us'),
    });
    console.log(`[remote-module] Scaffolded ${flags.lang || 'go'} module in ${created}`);
    return;
  }

  if (cmd === 'validate') {
    if (!flags.url) {
      console.error('Usage: remote-module validate --url <http://127.0.0.1:8080> [--module-id <id>] [--hmac-secret <s>] [--mock-oidc] [--exec "<cmd>"]');
      process.exit(2);
    }
    const out = await validateModule({
      url: String(flags.url),
      moduleId: flags['module-id'] ? String(flags['module-id']) : undefined,
      hmacSecret: String(flags['hmac-secret'] || process.env.MODULE_HMAC_SECRET || 'dev-hmac-secret'),
      mockOidc: Boolean(flags['mock-oidc']),
      oidcHost: String(flags['oidc-host'] || '127.0.0.1'),
      oidcPort: Number(flags['oidc-port'] || 0),
      clientId: String(flags['client-id'] || 'remote-cli-test'),
      execCmd: flags.exec ? String(flags.exec) : null,
      screenId: String(flags['screen-id'] || 'overview'),
      slotName: String(flags.slot || 'run_detail_links'),
      actionInputs: flags['action-inputs'] ? JSON.parse(String(flags['action-inputs'])) : {},
      actionReason: String(flags['action-reason'] || 'Conformance check'),
      slotContext: flags['slot-context']
        ? JSON.parse(String(flags['slot-context']))
        : { cellRegion: String(flags.region || 'us'), runId: 'wf-1' },
    });
    for (const r of out.results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
    }
    if (!out.passed) {
      process.exit(1);
    }
    console.log(`[remote-module] Conformance PASSED (${out.results.length}/${out.results.length})`);
    return;
  }

  if (cmd === 'dev') {
    if (!flags.upstream || !flags['module-id']) {
      console.error('Usage: remote-module dev --upstream <url> --module-id <id> [--port 4173] [--dist-web <dir>]');
      process.exit(2);
    }
    const harness = await startDevHarness({
      upstream: String(flags.upstream),
      moduleId: String(flags['module-id']),
      hmacSecret: String(flags['hmac-secret'] || process.env.MODULE_HMAC_SECRET || 'dev-hmac-secret'),
      distWebDir: flags['dist-web'] ? String(flags['dist-web']) : null,
      host: String(flags['oidc-host'] || '127.0.0.1'),
      port: Number(flags.port || 4173),
    });
    console.log(`[remote-module] ${harness.notice}`);
    console.log(`[remote-module] Listening at ${harness.baseUrl}/ui (proxy: ${harness.proxyPrefix})`);
    return;
  }

  console.error('Usage: remote-module <init|validate|dev> [options]');
  process.exit(2);
}

main().catch((err) => {
  console.error(`[remote-module] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
