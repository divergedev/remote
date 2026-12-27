#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Validates Option B1-Sovereign / B1-Managed policy guardrails, MDM templates,
 * and binary security invariants (iOS 17.4, Android API 31, webcredentials,
 * MDM config plugin, zero expo-updates).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const errors = [];
const assert = (cond, msg) => {
  if (!cond) errors.push(msg);
};

// 1. Validate b1-managed-policy.json guardrails
const policy = JSON.parse(read('deploy/option-b1/b1-managed-policy.json'));
assert(policy.schema === 'remote.option-b1.policy.v1', 'Invalid b1-managed-policy schema');
assert(policy.defaultMode === 'b1-sovereign', 'defaultMode must be b1-sovereign');
assert(policy.managedMode?.forbidP12KeyCustody === true, 'forbidP12KeyCustody must be true');
assert(policy.managedMode?.forbidApnsP8Custody === true, 'forbidApnsP8Custody must be true');
assert(policy.managedMode?.forbidPersonalPlayAccounts === true, 'forbidPersonalPlayAccounts must be true');
assert(
  Array.isArray(policy.managedMode?.forbiddenAppleKeyRoles) &&
    policy.managedMode.forbiddenAppleKeyRoles.includes('APP_MANAGER'),
  'forbiddenAppleKeyRoles must include APP_MANAGER',
);
assert(policy.binaryInvariants?.minIosDeploymentTarget === '17.4', 'minIosDeploymentTarget must be 17.4');
assert(policy.binaryInvariants?.minAndroidSdk === 31, 'minAndroidSdk must be 31');
assert(policy.binaryInvariants?.requireWebCredentials === true, 'requireWebCredentials must be true');
assert(policy.binaryInvariants?.forbidExpoUpdates === true, 'forbidExpoUpdates must be true');
assert(policy.binaryInvariants?.requireMdmConfigPlugin === true, 'requireMdmConfigPlugin must be true');

// 2. Validate apps/remote/app.config.ts invariants
const appCfg = read('apps/remote/app.config.ts');
assert(appCfg.includes("'@divergedev/remote-mdm-config'"), 'app.config.ts must register @divergedev/remote-mdm-config');
assert(appCfg.includes("deploymentTarget: '17.4'"), 'app.config.ts must set iOS deploymentTarget 17.4');
assert(appCfg.includes('minSdkVersion: 31'), 'app.config.ts must set Android minSdkVersion 31');
assert(appCfg.includes('webcredentials:'), 'app.config.ts must include webcredentials associated domain');
assert(!appCfg.includes('expo-updates'), 'app.config.ts must never include expo-updates');

// 3. Validate non-empty MDM templates & native module files
for (const rel of [
  'packages/mdm-config/templates/ios-appconfig.xml',
  'packages/mdm-config/templates/android-app-restrictions.xml',
  'packages/mdm-config/ios/RemoteMdmConfigModule.swift',
  'packages/mdm-config/ios/RemotePrivacyCurtainSubscriber.swift',
  'packages/mdm-config/android/src/main/java/dev/diverge/remote/mdm/RemoteMdmConfigModule.kt',
  'packages/mdm-config/plugin/withRemoteMdmConfig.cjs',
  'deploy/option-b1/b1-sovereign-sign.yml',
  'deploy/option-b1/b1-sovereign-gitlab.yml',
]) {
  const full = path.join(root, rel);
  assert(fs.existsSync(full) && fs.readFileSync(full, 'utf8').trim().length > 0, `Missing or empty ${rel}`);
}

// 4. Validate zero expo-updates in packages/mdm-config
const mdmPkg = read('packages/mdm-config/package.json');
assert(!mdmPkg.includes('expo-updates'), 'packages/mdm-config must never depend on expo-updates');

// 5. Validate all 4 Full Trust Pack docs exist
for (const doc of [
  'docs/trust-pack-full/01-soc2-type-ii-readiness-and-evidence-map.md',
  'docs/trust-pack-full/02-vpat-2.4-acr-wcag22aa.md',
  'docs/trust-pack-full/03-gray-box-pentest-scope-and-attestation.md',
  'docs/trust-pack-full/04-fips-private-ca-and-mtls-guide.md',
]) {
  const full = path.join(root, doc);
  assert(fs.existsSync(full) && fs.readFileSync(full, 'utf8').trim().length > 0, `Missing or empty ${doc}`);
}

if (errors.length > 0) {
  console.error('[verify-option-b1-guardrails] FAIL:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('[verify-option-b1-guardrails] OK: Option B1 guardrails, MDM templates, binary invariants, and Full Trust Pack verified.');
