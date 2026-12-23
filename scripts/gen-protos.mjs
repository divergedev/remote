import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const forceRemote = process.argv.includes('--remote');
const convergeTag = (process.env.CONVERGE_PROTO_TAG || 'v0.31.0').trim();
const divergeTag = (process.env.DIVERGE_PROTO_TAG || 'v0.42.0').trim();

function resolveSource(envKey, siblingRel, repoUrl, tag, subdir) {
  if (process.env[envKey]?.trim()) {
    return process.env[envKey].trim();
  }
  const sibling = path.resolve(repoRoot, siblingRel);
  if (!forceRemote && fs.existsSync(sibling)) {
    return sibling;
  }
  return `${repoUrl}#tag=${tag},subdir=${subdir}`;
}

const targets = [
  {
    name: 'converge/v1',
    template: 'buf.gen.converge.yaml',
    source: resolveSource(
      'CONVERGE_PROTO_SOURCE',
      '../converge/proto',
      'https://github.com/divergedev/converge.git',
      convergeTag,
      'proto',
    ),
  },
  {
    name: 'diverge/v1alpha1',
    template: 'buf.gen.diverge.yaml',
    source: resolveSource(
      'DIVERGE_PROTO_SOURCE',
      '../diverge/api/proto',
      'https://github.com/divergedev/diverge.git',
      divergeTag,
      'api/proto',
    ),
  },
];

for (const target of targets) {
  console.log(`[gen-protos] Generating ${target.name} TypeScript protos from: ${target.source}`);
  execFileSync('buf', ['generate', target.source, '--template', target.template], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

console.log('[gen-protos] OK');
