#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const targetArg = process.argv[2] || 'apps/remote';
const appRoot = path.resolve(process.cwd(), targetArg);
const appDir = path.join(appRoot, 'app');

const REQUIRED_FILES = [
  '_layout.tsx',
  'pair.tsx',
  'incidents/[id].tsx',
  '(tabs)/_layout.tsx',
  '(tabs)/p/[pluginId]/[...path].tsx',
  '+native-intent.tsx',
];

const EXPORT_CHECKS = [
  {
    file: '(tabs)/_layout.tsx',
    pattern: /\bexport\s+(?:const|let|var|\{[^}]*\bunstable_settings\b[^}]*\})\s*unstable_settings\b|\bexport\s*\{[^}]*\bunstable_settings\b[^}]*\}/,
    label: 'named export unstable_settings',
  },
  {
    file: '+native-intent.tsx',
    pattern: /\bexport\s+(?:function|const|let|var)\s+redirectSystemPath\b|\bexport\s*\{[^}]*\bredirectSystemPath\b[^}]*\}/,
    label: 'named export redirectSystemPath',
  },
];

function fail(msg) {
  console.error(`[verify-routes] ERROR: ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(appDir) || !fs.statSync(appDir).isDirectory()) {
  fail(`missing Expo Router app directory: ${appDir}`);
}

const forbiddenRootPluginDir = path.join(appDir, 'p');
if (fs.existsSync(forbiddenRootPluginDir)) {
  fail(
    `forbidden root route directory exists: ${path.relative(process.cwd(), forbiddenRootPluginDir)} (plugin routes must live under app/(tabs)/p/[pluginId]/[...path].tsx)`,
  );
}

for (const rel of REQUIRED_FILES) {
  const full = path.join(appDir, rel);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    fail(`missing required route stub: ${path.relative(process.cwd(), full)}`);
  }
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

for (const check of EXPORT_CHECKS) {
  const full = path.join(appDir, check.file);
  const content = stripComments(fs.readFileSync(full, 'utf8'));
  if (!check.pattern.test(content)) {
    fail(`${path.relative(process.cwd(), full)} must provide ${check.label}`);
  }
}

console.log(
  `[verify-routes] OK: ${path.relative(process.cwd(), appDir) || appDir} (${REQUIRED_FILES.length} required routes verified, no root app/p/)`,
);
