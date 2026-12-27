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
  Array.isArray(policy.managedMode?.allowedAppleKeyRoles) &&
    policy.managedMode.allowedAppleKeyRoles.length === 1 &&
    policy.managedMode.allowedAppleKeyRoles[0] === 'DEVELOPER',
  'allowedAppleKeyRoles must be strictly [DEVELOPER]',
);
for (const role of ['APP_MANAGER', 'ADMIN', 'ACCOUNT_HOLDER']) {
  assert(
    Array.isArray(policy.managedMode?.forbiddenAppleKeyRoles) &&
      policy.managedMode.forbiddenAppleKeyRoles.includes(role),
    `forbiddenAppleKeyRoles must include ${role}`,
  );
}
assert(
  policy.managedMode?.requireVerifiedOrganizationPlayConsoleOrEmmIframe === true,
  'requireVerifiedOrganizationPlayConsoleOrEmmIframe must be true',
);
assert(
  policy.managedMode?.requirePlayAppSigningKeySha256Pin === true,
  'requirePlayAppSigningKeySha256Pin must be true',
);
assert(
  policy.managedMode?.testFlightBetaOnlyMaxDays === 90,
  'testFlightBetaOnlyMaxDays must be 90',
);
assert(policy.binaryInvariants?.minIosDeploymentTarget === '17.4', 'minIosDeploymentTarget must be 17.4');
assert(policy.binaryInvariants?.minAndroidSdk === 31, 'minAndroidSdk must be 31');
assert(policy.binaryInvariants?.requireWebCredentials === true, 'requireWebCredentials must be true');
assert(policy.binaryInvariants?.requireDemoModeForAbmReview === true, 'requireDemoModeForAbmReview must be true');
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

// 4. Validate zero expo-updates in packages/mdm-config, Ruby podspec comment, and app dependency
const mdmPkg = read('packages/mdm-config/package.json');
assert(!mdmPkg.includes('expo-updates'), 'packages/mdm-config must never depend on expo-updates');
const remoteAppPkg = JSON.parse(read('apps/remote/package.json'));
assert(
  Boolean(remoteAppPkg.dependencies?.['@divergedev/remote-mdm-config']),
  'apps/remote/package.json must declare @divergedev/remote-mdm-config in dependencies for autolinking',
);
const podspec = read('packages/mdm-config/ios/RemoteMdmConfig.podspec');
assert(!podspec.startsWith('//') && podspec.startsWith('#'), 'RemoteMdmConfig.podspec must use Ruby # comment syntax');

// 4b. Validate B1-Sovereign workflow injection & provenance guardrails
const ghaSign = read('deploy/option-b1/b1-sovereign-sign.yml');
assert(!ghaSign.includes('id-token: write'), 'b1-sovereign-sign.yml must not request unused id-token: write');
assert(ghaSign.includes("--proto '=https' --tlsv1.2"), 'b1-sovereign-sign.yml must enforce HTTPS TLS 1.2+ in curl');
assert(ghaSign.includes('--repo divergedev/remote'), 'b1-sovereign-sign.yml must pin --repo divergedev/remote');
assert(
  !/^\s*(?:curl|echo|printf|gh|xcodebuild|jarsigner|tar).*?\$\{\{\s*inputs\./m.test(ghaSign),
  'b1-sovereign-sign.yml must pass inputs via env: rather than interpolating inside shell commands',
);
const gitlabSign = read('deploy/option-b1/b1-sovereign-gitlab.yml');
assert(gitlabSign.includes("--proto '=https' --tlsv1.2"), 'b1-sovereign-gitlab.yml must enforce HTTPS TLS 1.2+ in curl');
assert(!gitlabSign.includes('cosign:latest'), 'b1-sovereign-gitlab.yml must not use distroless cosign:latest image');
assert(
  gitlabSign.includes('-o unsigned.bundle.sigstore.json'),
  'b1-sovereign-gitlab.yml must fetch unsigned.bundle.sigstore.json before verification',
);
assert(
  gitlabSign.includes('--bundle') &&
    gitlabSign.includes('--type https://slsa.dev/provenance/v1') &&
    gitlabSign.includes('release\\.yml@refs/tags/v'),
  'b1-sovereign-gitlab.yml must pin --bundle, SLSA provenance --type, and release.yml@refs/tags/v identity regexp',
);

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
