// SPDX-License-Identifier: Apache-2.0
import type { RawManagedAppConfig } from '@divergedev/remote-mdm-config';
import { normalizeOriginUrl, type PairingValidationOptions } from '../api/pairing';
import type { ModuleContextScope, OrgPolicy } from '../types/cell';
import { decodeBase64Url } from '../utils/ed25519';
import type { PinnedEd25519Key } from './signed-config';

export interface ParsedManagedAppConfig {
  configUrl?: string;
  pinnedKeys: PinnedEd25519Key[];
  policy: OrgPolicy;
}

function parseOptionalJsonArray<T>(raw: unknown, field: string): T[] | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new Error(`MDM field "${field}" must be a JSON array string.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`MDM field "${field}" contains invalid JSON.`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`MDM field "${field}" must decode to an array.`);
  }
  return parsed as T[];
}

/**
 * Defensively extracts restrictive boolean MDM flags without throwing so a
 * malformed secondary field never drops OS MDM lockdown (fail-closed).
 */
export function extractDefensiveMdmLockPolicy(raw: RawManagedAppConfig | null): OrgPolicy {
  const out: OrgPolicy = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  out.lockOrgConfig = true;
  if (raw.requireBiometricUnlock === true) out.requireBiometricUnlock = true;
  if (raw.requireFipsNativeCrypto === true) out.requireFipsNativeCrypto = true;
  if (raw.disableClipboard === true) out.disableClipboard = true;
  if (raw.disableExternalLinks === true) out.disableExternalLinks = true;
  return out;
}

export function parseRawManagedAppConfig(
  raw: RawManagedAppConfig,
  opts: PairingValidationOptions = {},
): ParsedManagedAppConfig {
  const policy: OrgPolicy = {};
  if (typeof raw.lockOrgConfig === 'boolean') policy.lockOrgConfig = raw.lockOrgConfig;
  if (typeof raw.requireBiometricUnlock === 'boolean') policy.requireBiometricUnlock = raw.requireBiometricUnlock;
  if (typeof raw.requireFipsNativeCrypto === 'boolean') policy.requireFipsNativeCrypto = raw.requireFipsNativeCrypto;
  if (typeof raw.disableClipboard === 'boolean') policy.disableClipboard = raw.disableClipboard;
  if (typeof raw.disableExternalLinks === 'boolean') policy.disableExternalLinks = raw.disableExternalLinks;

  const rawOrigins = parseOptionalJsonArray<unknown>(raw.allowedModuleOriginsJson, 'allowedModuleOriginsJson');
  if (rawOrigins !== undefined) {
    policy.allowedModuleOrigins = rawOrigins.map((entry) => {
      if (typeof entry !== 'string') {
        throw new Error('MDM allowedModuleOriginsJson entries must be strings.');
      }
      return normalizeOriginUrl(entry, opts);
    });
  }

  const rawScopes = parseOptionalJsonArray<unknown>(raw.maxContextScopesJson, 'maxContextScopesJson');
  if (rawScopes !== undefined) {
    const out: ModuleContextScope[] = [];
    for (const s of rawScopes) {
      if (s !== 'repo_path' && s !== 'branch') {
        throw new Error(`MDM maxContextScopesJson contains invalid scope "${String(s)}".`);
      }
      out.push(s);
    }
    policy.maxContextScopes = out;
  }

  if (raw.maxDataTier !== undefined) {
    if (typeof raw.maxDataTier !== 'number' || !Number.isInteger(raw.maxDataTier) || raw.maxDataTier < 0 || raw.maxDataTier > 3) {
      throw new Error('MDM maxDataTier must be an integer 0..3.');
    }
    policy.maxDataTier = raw.maxDataTier;
  }

  const configUrl = typeof raw.configUrl === 'string' && raw.configUrl.trim() ? raw.configUrl.trim() : undefined;
  const rawKeys = parseOptionalJsonArray<unknown>(raw.ed25519PublicKeysJson, 'ed25519PublicKeysJson') ?? [];
  const pinnedKeys: PinnedEd25519Key[] = rawKeys.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`MDM ed25519PublicKeysJson[${idx}] must be an object.`);
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.kid !== 'string' || !obj.kid.trim()) {
      throw new Error(`MDM ed25519PublicKeysJson[${idx}].kid is required.`);
    }
    if (typeof obj.pub !== 'string' || !obj.pub.trim()) {
      throw new Error(`MDM ed25519PublicKeysJson[${idx}].pub is required.`);
    }
    const decoded = decodeBase64Url(obj.pub);
    if (decoded.length !== 32) {
      throw new Error(`MDM ed25519PublicKeysJson[${idx}].pub must decode to 32 bytes.`);
    }
    const entry: PinnedEd25519Key = { kid: obj.kid.trim(), pub: obj.pub.trim() };
    if (obj.notAfter !== undefined) {
      if (typeof obj.notAfter !== 'string' || !Number.isFinite(Date.parse(obj.notAfter))) {
        throw new Error(`MDM ed25519PublicKeysJson[${idx}].notAfter must be a valid ISO timestamp.`);
      }
      entry.notAfter = obj.notAfter;
    }
    return entry;
  });

  if (configUrl && pinnedKeys.length === 0) {
    throw new Error('MDM configUrl requires at least one pinned Ed25519 public key.');
  }

  return { configUrl, pinnedKeys, policy };
}

/**
 * Computes effective OrgPolicy using strict monotonic precedence:
 *   OS MDM > MDM-pinned Ed25519 configUrl > Converge GetCallerIdentity > defaults
 * Global device controls take the strictest (logical OR of restrictions) across all orgs.
 * `lockOrgConfig` is honored strictly from OS MDM.
 */
export function computeEffectiveOrgPolicy(inputs: {
  mdm: OrgPolicy;
  signedOrgs: OrgPolicy[];
  identity: OrgPolicy;
}): OrgPolicy {
  const all: OrgPolicy[] = [inputs.mdm, ...inputs.signedOrgs, inputs.identity];
  const anyTrue = (k: 'disableClipboard' | 'disableExternalLinks' | 'requireBiometricUnlock' | 'requireFipsNativeCrypto') =>
    all.some((p) => p[k] === true) ? true : undefined;

  let maxDataTier: number | undefined;
  for (const p of all) {
    if (typeof p.maxDataTier === 'number' && Number.isInteger(p.maxDataTier)) {
      maxDataTier = maxDataTier === undefined ? p.maxDataTier : Math.min(maxDataTier, p.maxDataTier);
    }
  }

  let maxContextScopes: ModuleContextScope[] | undefined;
  for (const p of all) {
    if (Array.isArray(p.maxContextScopes)) {
      const next = new Set(p.maxContextScopes);
      maxContextScopes =
        maxContextScopes === undefined
          ? Array.from(next)
          : maxContextScopes.filter((s) => next.has(s));
    }
  }

  let allowedModuleOrigins: string[] | undefined;
  for (const p of all) {
    if (Array.isArray(p.allowedModuleOrigins)) {
      const next = new Set(p.allowedModuleOrigins.map((o) => o.toLowerCase()));
      allowedModuleOrigins =
        allowedModuleOrigins === undefined
          ? Array.from(next)
          : allowedModuleOrigins.filter((o) => next.has(o));
    }
  }

  const out: OrgPolicy = {};
  const dc = anyTrue('disableClipboard');
  const del = anyTrue('disableExternalLinks');
  const rbu = anyTrue('requireBiometricUnlock');
  const rf = anyTrue('requireFipsNativeCrypto');
  if (dc) out.disableClipboard = true;
  if (del) out.disableExternalLinks = true;
  if (rbu) out.requireBiometricUnlock = true;
  if (rf) out.requireFipsNativeCrypto = true;
  if (inputs.mdm.lockOrgConfig === true) out.lockOrgConfig = true;
  if (maxDataTier !== undefined) out.maxDataTier = maxDataTier;
  if (maxContextScopes !== undefined) out.maxContextScopes = maxContextScopes;
  if (allowedModuleOrigins !== undefined) out.allowedModuleOrigins = allowedModuleOrigins;
  return out;
}
