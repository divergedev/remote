#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const BANNED_DEP_PATTERNS = [
  'expo-updates',
  'async-storage',
  'persist-client',
  'reanimated',
  'worklets',
  'firebase',
  'crashlytics',
];

const targetArg = process.argv[2] || 'apps/remote/dist-web';
const outDir = path.resolve(process.cwd(), targetArg);
const appDir = path.resolve(outDir, '..');
const publicDir = path.join(appDir, 'public');

function fail(msg) {
  console.error(`[post-export-web] ERROR: ${msg}`);
  process.exit(1);
}

function findWorkspaceRoot(startDir) {
  let cur = path.resolve(startDir);
  while (true) {
    const pkgPath = path.join(cur, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg && (Array.isArray(pkg.workspaces) || (pkg.workspaces && Array.isArray(pkg.workspaces.packages)))) {
          return cur;
        }
      } catch {
        // Continue walking upward.
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      fail(`could not locate workspace root package.json above ${startDir}`);
    }
    cur = parent;
  }
}

const repoRoot = findWorkspaceRoot(outDir);

function collectGroupPackageJsons(baseDir, results) {
  if (!fs.existsSync(baseDir)) {
    return;
  }
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const pkgPath = path.join(baseDir, entry.name, 'package.json');
      if (fs.existsSync(pkgPath)) {
        results.push(pkgPath);
      }
    }
  }
}

// 1. Hard-ban prohibited dependencies across workspace root, packages/*, apps/*, vendor/remote/packages/*, and package-lock.json.
function collectPackageJsons(root) {
  const results = [];
  const rootPkg = path.join(root, 'package.json');
  if (fs.existsSync(rootPkg)) {
    results.push(rootPkg);
  }
  collectGroupPackageJsons(path.join(root, 'packages'), results);
  collectGroupPackageJsons(path.join(root, 'apps'), results);
  collectGroupPackageJsons(path.join(root, 'vendor', 'remote', 'packages'), results);
  collectGroupPackageJsons(path.join(root, 'node_modules', '@divergedev'), results);
  return results;
}

function checkDepName(sourceLabel, dep) {
  const lower = dep.toLowerCase();
  for (const banned of BANNED_DEP_PATTERNS) {
    if (lower.includes(banned)) {
      fail(`banned dependency detected in ${sourceLabel}: ${dep}`);
    }
  }
}

const DEP_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
for (const pkgPath of collectPackageJsons(repoRoot)) {
  const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const relLabel = path.relative(repoRoot, pkgPath);
  for (const section of DEP_SECTIONS) {
    const deps = pkgJson[section];
    if (!deps || typeof deps !== 'object') {
      continue;
    }
    for (const [dep, spec] of Object.entries(deps)) {
      checkDepName(`${relLabel} (${section})`, dep);
      if (typeof spec === 'string') {
        checkDepName(`${relLabel} (${section}:${dep})`, spec);
      }
    }
  }
}

const lockPath = path.join(repoRoot, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lockJson = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  if (lockJson.packages && typeof lockJson.packages === 'object') {
    for (const [pkgKey, meta] of Object.entries(lockJson.packages)) {
      if (!pkgKey) {
        continue;
      }
      const segments = pkgKey.split('node_modules/');
      const depName = segments[segments.length - 1];
      if (depName) {
        checkDepName(`package-lock.json:${pkgKey}`, depName);
      }
      if (meta && typeof meta === 'object' && typeof meta.name === 'string') {
        checkDepName(`package-lock.json:${pkgKey}`, meta.name);
      }
    }
  }
}

// 2. Locate single emitted web JS bundle.
const webJsDir = path.join(outDir, '_expo', 'static', 'js', 'web');
if (!fs.existsSync(webJsDir)) {
  fail(`missing emitted JS directory: ${webJsDir}`);
}
const jsFiles = fs.readdirSync(webJsDir).filter((f) => f.endsWith('.js') && !f.endsWith('.map'));
if (jsFiles.length !== 1) {
  fail(`expected exactly 1 web JS bundle (EXPO_NO_BUNDLE_SPLITTING=1), found ${jsFiles.length}: ${jsFiles.join(', ')}`);
}
const bundleRelPath = `_expo/static/js/web/${jsFiles[0]}`;
const bundleContent = fs.readFileSync(path.join(webJsDir, jsFiles[0]), 'utf8');
for (const storageApi of ['localStorage', 'sessionStorage', 'indexedDB']) {
  if (bundleContent.includes(storageApi)) {
    fail(`web bundle ${bundleRelPath} must not reference ${storageApi} (Zero Browser Storage invariant)`);
  }
}

// 3. Remove source maps so they cannot be embedded or served.
function removeMaps(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeMaps(full);
    } else if (entry.name.toLowerCase().endsWith('.map')) {
      fs.rmSync(full, { force: true });
    }
  }
}
removeMaps(outDir);

// 3b. Remove unused Expo export metadata so only served runtime assets are embedded.
fs.rmSync(path.join(outDir, 'metadata.json'), { force: true });

// 4. Copy static CSP-safe assets (reset.css, 0-byte rnw-empty.css, manifest.webmanifest).
for (const file of ['reset.css', 'rnw-empty.css', 'manifest.webmanifest']) {
  const src = path.join(publicDir, file);
  const dst = path.join(outDir, file);
  fs.copyFileSync(src, dst);
}

const rnwEmptyStat = fs.statSync(path.join(outDir, 'rnw-empty.css'));
if (rnwEmptyStat.size !== 0) {
  fail(`rnw-empty.css must be 0 bytes for react-native-web CSP CSSOM sink, got ${rnwEmptyStat.size} bytes`);
}

// 5. Render strict-CSP index.html and forbid inline <style> or non-src <script>.
const template = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const html = template.replace('__BUNDLE__', bundleRelPath);

if (/<style[\s>]/i.test(html)) {
  fail('rendered index.html must not contain any inline <style> tags');
}
for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
  const attrs = match[1] || '';
  if (!/\bsrc\s*=\s*["'][^"']+["']/i.test(attrs)) {
    fail(`rendered index.html contains an inline <script> tag: <script${attrs}>`);
  }
}
if (!html.includes('id="react-native-stylesheet"')) {
  fail('rendered index.html missing #react-native-stylesheet CSSOM link');
}
if (!html.includes('name="color-scheme" content="light dark"')) {
  fail('rendered index.html missing color-scheme meta');
}

fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
console.log(`[post-export-web] OK: ${bundleRelPath} (rnw-empty.css=0B, zero localStorage, strict CSP checks passed)`);
