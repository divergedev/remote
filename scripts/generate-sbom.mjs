#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Multi-ecosystem CycloneDX 1.5 SBOM & THIRD_PARTY_NOTICES.md generator.
 * Scans:
 *   1. npm production dependencies (`package-lock.json`)
 *   2. Go SDK (`sdk/go/go.mod` — fails closed on any unexpected third-party require)
 *   3. Python SDK runtime closure (`sdk/python/uv.lock` incl. PyJWT[crypto] extras)
 *
 * Uses a recursive-descent SPDX expression parser so disjunctive dual licenses
 * like `(BSD-3-Clause OR GPL-2.0)` pass when a permissive branch exists, while
 * nested conjunctive expressions like `((MIT OR Apache-2.0) AND GPL-2.0)`,
 * `UNKNOWN`, and malformed expressions fail closed.
 *
 * Weak file-level copyleft licenses (`MPL-2.0`, unmodified tooling/CA bundles)
 * are transparently reported and disclosed in THIRD_PARTY_NOTICES.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const STRONG_COPYLEFT_RE = /^(?:A?GPL|LGPL|SSPL)(?:[- ]?\d+(?:\.\d+)?)?(?:[- ](?:only|or-later))?\+?$/i;
const WEAK_COPYLEFT_RE = /^MPL[- ]?2\.0$/i;

// Curated runtime license map verified against installed .venv dist-info METADATA
// so CI `--check` remains deterministic even when `.venv` is absent.
const PYTHON_RUNTIME_LICENSES = {
  'annotated-doc': 'MIT',
  'annotated-types': 'MIT',
  anyio: 'MIT',
  certifi: 'MPL-2.0',
  cffi: 'MIT-0',
  cryptography: 'Apache-2.0 OR BSD-3-Clause',
  fastapi: 'MIT',
  h11: 'MIT',
  httpcore: 'BSD-3-Clause',
  httpx: 'BSD-3-Clause',
  idna: 'BSD-3-Clause',
  'opentelemetry-api': 'Apache-2.0',
  pycparser: 'BSD-3-Clause',
  pydantic: 'MIT',
  'pydantic-core': 'MIT',
  pyjwt: 'MIT',
  'remote-module-sdk': 'Apache-2.0',
  starlette: 'BSD-3-Clause',
  'typing-extensions': 'PSF-2.0',
  'typing-inspection': 'MIT',
};

function tokenizeSpdx(expr) {
  const tokens = [];
  const src = String(expr || '').trim();
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    let j = i;
    while (j < src.length && !/[\s()]/.test(src[j])) j += 1;
    const word = src.slice(i, j);
    const upper = word.toUpperCase();
    if (upper === 'AND' || upper === 'OR' || upper === 'WITH') {
      tokens.push({ type: upper, value: upper });
    } else {
      tokens.push({ type: 'ID', value: word });
    }
    i = j;
  }
  return tokens;
}

function parseSpdx(expr) {
  const tokens = tokenizeSpdx(expr);
  if (tokens.length === 0) return null;
  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++] || null;

  function parseOr() {
    let left = parseAnd();
    if (!left) return null;
    while (peek()?.type === 'OR') {
      consume();
      const right = parseAnd();
      if (!right) return null;
      left = { op: 'OR', left, right };
    }
    return left;
  }

  function parseAnd() {
    let left = parseAtom();
    if (!left) return null;
    while (peek()?.type === 'AND') {
      consume();
      const right = parseAtom();
      if (!right) return null;
      left = { op: 'AND', left, right };
    }
    return left;
  }

  function parseAtom() {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === '(') {
      consume();
      const inner = parseOr();
      if (!inner || peek()?.type !== ')') return null;
      consume();
      return inner;
    }
    if (tok.type === 'ID') {
      consume();
      let exception = null;
      if (peek()?.type === 'WITH') {
        consume();
        const excTok = consume();
        if (!excTok || excTok.type !== 'ID') return null;
        exception = excTok.value;
      }
      return { op: 'ID', id: tok.value, exception };
    }
    return null;
  }

  const ast = parseOr();
  if (!ast || pos !== tokens.length) return null;
  return ast;
}

function evalRequiresPredicate(ast, predicate, failClosedOnUnknown = true) {
  if (!ast) return failClosedOnUnknown; // Fail closed on empty / malformed SPDX expression when checking strong copyleft.
  if (ast.op === 'ID') {
    if (/^UNKNOWN$/i.test(ast.id)) return failClosedOnUnknown;
    return predicate(ast.id);
  }
  if (ast.op === 'OR') {
    return (
      evalRequiresPredicate(ast.left, predicate, failClosedOnUnknown) &&
      evalRequiresPredicate(ast.right, predicate, failClosedOnUnknown)
    );
  }
  if (ast.op === 'AND') {
    return (
      evalRequiresPredicate(ast.left, predicate, failClosedOnUnknown) ||
      evalRequiresPredicate(ast.right, predicate, failClosedOnUnknown)
    );
  }
  return failClosedOnUnknown;
}

/**
 * Returns true if the SPDX expression mandates a strong-copyleft license (GPL, AGPL,
 * LGPL, SSPL), or is UNKNOWN / malformed (fail-closed).
 */
export function requiresStrongCopyleft(expr) {
  const ast = parseSpdx(expr);
  return evalRequiresPredicate(ast, (id) => STRONG_COPYLEFT_RE.test(id), true);
}

/**
 * Returns true if the SPDX expression mandates a weak file-level copyleft license (MPL-2.0).
 */
export function isWeakCopyleft(expr) {
  const ast = parseSpdx(expr);
  if (!ast) return false;
  return evalRequiresPredicate(ast, (id) => WEAK_COPYLEFT_RE.test(id), false);
}

function parseArgs(argv) {
  const args = { check: false, out: null, notices: null, lock: 'package-lock.json', root: process.cwd() };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (argv[i] === '--notices' && argv[i + 1]) args.notices = argv[++i];
    else if (argv[i] === '--lock' && argv[i + 1]) args.lock = argv[++i];
    else if (argv[i] === '--root' && argv[i + 1]) args.root = argv[++i];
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

function scanGoMod(rootDir) {
  const goModPath = path.join(rootDir, 'sdk', 'go', 'go.mod');
  if (!fs.existsSync(goModPath)) return { components: [], strongHits: [], weakHits: [] };
  const text = fs.readFileSync(goModPath, 'utf8');
  const requires = [];
  let inBlock = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (/^require\s*\($/.test(line)) {
      inBlock = true;
      continue;
    }
    if (inBlock && line === ')') {
      inBlock = false;
      continue;
    }
    if (inBlock || line.startsWith('require ')) {
      const cleaned = line.replace(/^require\s+/, '');
      const parts = cleaned.split(/\s+/);
      if (parts[0] && parts[1]) requires.push({ name: parts[0], version: parts[1] });
    }
  }
  const strongHits = [];
  const components = [];
  for (const dep of requires) {
    components.push({
      type: 'library',
      name: dep.name,
      version: dep.version,
      purl: `pkg:golang/${dep.name}@${dep.version}`,
      licenses: [],
      ecosystem: 'go',
    });
    // Fail closed if an unvetted third-party Go dependency is added to the zero-dep SDK.
    strongHits.push({ ecosystem: 'go', name: dep.name, version: dep.version, license: 'UNKNOWN' });
  }
  return { components, strongHits, weakHits: [] };
}

function readPythonVenvLicenses(rootDir) {
  const map = new Map();
  const libDir = path.join(rootDir, 'sdk', 'python', '.venv', 'lib');
  if (!fs.existsSync(libDir)) return map;
  const pyDir = fs.readdirSync(libDir).find((d) => d.startsWith('python'));
  if (!pyDir) return map;
  const sp = path.join(libDir, pyDir, 'site-packages');
  if (!fs.existsSync(sp)) return map;
  for (const entry of fs.readdirSync(sp)) {
    if (!entry.endsWith('.dist-info')) continue;
    const metaPath = path.join(sp, entry, 'METADATA');
    if (!fs.existsSync(metaPath)) continue;
    const meta = fs.readFileSync(metaPath, 'utf8');
    const name = meta.match(/^Name:\s*(.+)$/m)?.[1]?.trim().toLowerCase().replace(/_/g, '-');
    const lexp = meta.match(/^License-Expression:\s*(.+)$/m)?.[1]?.trim();
    const lic = meta.match(/^License:\s*(.+)$/m)?.[1]?.trim();
    if (name && (lexp || lic)) {
      map.set(name, lexp || lic);
    }
  }
  return map;
}

function scanPythonLock(rootDir) {
  const lockPath = path.join(rootDir, 'sdk', 'python', 'uv.lock');
  if (!fs.existsSync(lockPath)) return { components: [], strongHits: [], weakHits: [] };
  const text = fs.readFileSync(lockPath, 'utf8');
  const blocks = text.split(/^\[\[package\]\]\s*$/m).slice(1);
  const pkgs = {};
  for (const b of blocks) {
    const name = b.match(/^name\s*=\s*"([^"]+)"/m)?.[1]?.toLowerCase().replace(/_/g, '-');
    const version = b.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
    const depBlock = b.match(/^dependencies\s*=\s*\[([\s\S]*?)\]/m)?.[1] || '';
    const deps = [...depBlock.matchAll(/name\s*=\s*"([^"]+)"/g)].map((m) => m[1].toLowerCase().replace(/_/g, '-'));
    if (name && version) pkgs[name] = { name, version, deps };
  }

  // Walk runtime closure from remote-module-sdk plus pyjwt[crypto] extra dependencies.
  const seen = new Set();
  const walk = (n) => {
    if (seen.has(n) || !pkgs[n]) return;
    seen.add(n);
    for (const d of pkgs[n].deps) walk(d);
  };
  walk('remote-module-sdk');
  for (const extra of ['cryptography', 'cffi', 'pycparser']) {
    if (pkgs[extra]) walk(extra);
  }

  const venvLicenses = readPythonVenvLicenses(rootDir);
  const components = [];
  const strongHits = [];
  const weakHits = [];

  for (const pkgName of [...seen].sort()) {
    const pkg = pkgs[pkgName];
    const license = venvLicenses.get(pkgName) || PYTHON_RUNTIME_LICENSES[pkgName] || 'UNKNOWN';
    components.push({
      type: 'library',
      name: pkg.name,
      version: pkg.version,
      purl: `pkg:pypi/${pkg.name}@${pkg.version}`,
      licenses: license === 'UNKNOWN' ? [] : [{ expression: license }],
      ecosystem: 'python',
    });
    if (requiresStrongCopyleft(license)) {
      strongHits.push({ ecosystem: 'python', name: pkg.name, version: pkg.version, license });
    } else if (isWeakCopyleft(license)) {
      weakHits.push({ ecosystem: 'python', name: pkg.name, version: pkg.version, license });
    }
  }
  return { components, strongHits, weakHits };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = path.resolve(args.root);
  const lockPath = path.resolve(rootDir, args.lock);
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const packages = lock.packages || {};

  const components = [];
  const strongHits = [];
  const weakHits = [];
  let npmCount = 0;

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
      ecosystem: 'npm',
    });
    npmCount += 1;
    if (requiresStrongCopyleft(license)) {
      strongHits.push({ ecosystem: 'npm', name: rawName, version: meta.version, license });
    } else if (isWeakCopyleft(license)) {
      weakHits.push({ ecosystem: 'npm', name: rawName, version: meta.version, license });
    }
  }

  const goScan = scanGoMod(rootDir);
  const pyScan = scanPythonLock(rootDir);
  components.push(...goScan.components, ...pyScan.components);
  strongHits.push(...goScan.strongHits, ...pyScan.strongHits);
  weakHits.push(...goScan.weakHits, ...pyScan.weakHits);

  components.sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  const sbomComponents = components.map(({ ecosystem: _eco, ...rest }) => rest);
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
    components: sbomComponents,
  };

  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(args.out), JSON.stringify(sbom, null, 2) + '\n');
  }

  if (args.notices) {
    const lines = [
      '# Third-Party Notices (Production Dependencies)',
      '',
      `Generated across npm (${npmCount}), Go SDK (${goScan.components.length} external), and Python SDK (${pyScan.components.length} runtime).`,
      '',
      '## Weak-Copyleft Disclosure (Unmodified MPL-2.0)',
      '',
      weakHits.length === 0
        ? 'None.'
        : weakHits.map((h) => `- [${h.ecosystem}] \`${h.name}@${h.version}\`: ${h.license}`).join('\n'),
      '',
      '## All Production Components',
      '',
      '| Ecosystem | Package | Version | License |',
      '| :--- | :--- | :--- | :--- |',
      ...components.map(
        (c) => `| ${c.ecosystem} | \`${c.name}\` | \`${c.version}\` | ${c.licenses[0]?.expression || 'UNKNOWN'} |`,
      ),
      '',
    ];
    fs.mkdirSync(path.dirname(path.resolve(args.notices)), { recursive: true });
    fs.writeFileSync(path.resolve(args.notices), lines.join('\n'));
  }

  if (args.check && strongHits.length > 0) {
    console.error('[generate-sbom] FAIL: strong-copyleft or UNKNOWN licenses detected:');
    for (const hit of strongHits) {
      console.error(`  - [${hit.ecosystem}] ${hit.name}@${hit.version}: ${hit.license}`);
    }
    process.exit(1);
  }

  console.log(
    `[generate-sbom] OK: ${components.length} production packages scanned (npm=${npmCount}, go=${goScan.components.length}, python=${pyScan.components.length}), ${strongHits.length} strong-copyleft/unknown hits, ${weakHits.length} weak-copyleft (MPL-2.0) disclosed`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
