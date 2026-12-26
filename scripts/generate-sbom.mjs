#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Walks package-lock.json production dependencies, generates a CycloneDX 1.5 JSON
 * SBOM + THIRD_PARTY_NOTICES.md, and in `--check` mode fails closed on copyleft
 * licenses (GPL, AGPL, LGPL, SSPL).
 */
import fs from 'node:fs';
import path from 'node:path';

const COPYLEFT_RE = /\b(?:A?GPL|LGPL|SSPL)(?:[- ]?\d+(?:\.\d+)?)?\b/i;

/**
 * Returns true if the SPDX license expression requires a copyleft license.
 * Dual-licensed disjunctive expressions like "(BSD-3-Clause OR GPL-2.0)" pass
 * when at least one permissive (non-copyleft) branch can be elected; conjunctive
 * expressions like "(MIT AND GPL-2.0)" fail closed.
 */
function requiresCopyleft(expr) {
  const cleaned = String(expr || '').trim().replace(/^\((.*)\)$/, '$1').trim();
  if (!cleaned) return false;
  if (/\s+OR\s+/i.test(cleaned)) {
    const branches = cleaned.split(/\s+OR\s+/i).map((b) => b.trim());
    return branches.every((b) => COPYLEFT_RE.test(b));
  }
  return COPYLEFT_RE.test(cleaned);
}

function parseArgs(argv) {
  const args = { check: false, out: null, notices: null, lock: 'package-lock.json' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (argv[i] === '--notices' && argv[i + 1]) args.notices = argv[++i];
    else if (argv[i] === '--lock' && argv[i + 1]) args.lock = argv[++i];
  }
  return args;
}

function normalizeLicense(meta) {
  if (typeof meta.license === 'string' && meta.license.trim()) return meta.license.trim();
  if (Array.isArray(meta.licenses) && meta.licenses.length > 0) {
    return meta.licenses
      .map((l) => (typeof l === 'string' ? l : l?.type || 'UNKNOWN'))
      .join(' OR ');
  }
  return 'UNKNOWN';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const lockPath = path.resolve(args.lock);
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const packages = lock.packages || {};

  const components = [];
  const copyleftHits = [];

  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !meta || meta.dev === true || meta.link === true) continue;
    const rawName = pkgPath.split('node_modules/').pop();
    if (!rawName || !meta.version) continue;
    const license = normalizeLicense(meta);
    const purl = `pkg:npm/${rawName.replace(/^@/, '%40')}@${meta.version}`;
    components.push({
      type: 'library',
      name: rawName,
      version: meta.version,
      purl,
      licenses: license === 'UNKNOWN' ? [] : [{ expression: license }],
    });
    if (requiresCopyleft(license)) {
      copyleftHits.push({ name: rawName, version: meta.version, license });
    }
  }

  components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: {
        type: 'application',
        name: lock.name || 'divergedev-remote-monorepo',
        version: lock.version || '0.1.0',
      },
    },
    components,
  };

  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(args.out), JSON.stringify(sbom, null, 2) + '\n');
  }

  if (args.notices) {
    const lines = [
      '# Third-Party Notices (Production Dependencies)',
      '',
      `Generated from \`${path.basename(lockPath)}\` (${components.length} production packages).`,
      '',
      '| Package | Version | License |',
      '| :--- | :--- | :--- |',
      ...components.map((c) => `| \`${c.name}\` | \`${c.version}\` | ${c.licenses[0]?.expression || 'UNKNOWN'} |`),
      '',
    ];
    fs.mkdirSync(path.dirname(path.resolve(args.notices)), { recursive: true });
    fs.writeFileSync(path.resolve(args.notices), lines.join('\n'));
  }

  if (args.check && copyleftHits.length > 0) {
    console.error('[generate-sbom] FAIL: copyleft licenses detected in production dependencies:');
    for (const hit of copyleftHits) {
      console.error(`  - ${hit.name}@${hit.version}: ${hit.license}`);
    }
    process.exit(1);
  }

  console.log(
    `[generate-sbom] OK: ${components.length} production packages scanned, ${copyleftHits.length} copyleft licenses found`,
  );
}

main();
