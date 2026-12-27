// SPDX-License-Identifier: Apache-2.0
import {
  isPairingV3Bundle,
  isRawIpAddress,
  normalizeOriginUrl,
  parsePairingInput,
  type PairingValidationOptions,
} from '../api/pairing';
import type { OrgPolicy, PairingV3BundlePayload } from '../types/cell';
import { decodeBase64Url, verifyEd25519 } from '../utils/ed25519';
import { sha256Hex, utf8Bytes } from '../utils/sha256';
import { defaultSerialStore, type SerialStore } from './serial-store';

export const SIGNED_CONFIG_SCHEMA = 'remote.org-config.v3';
export const MAX_SIGNED_CONFIG_BYTES = 64 * 1024;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const JSON_CT_RE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const PROTO_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_SIGNED_POLICY_KEYS = new Set([
  'disableClipboard',
  'disableExternalLinks',
  'requireBiometricUnlock',
  'requireFipsNativeCrypto',
  'allowedModuleOrigins',
  'maxContextScopes',
  'maxDataTier',
]);

export interface PinnedEd25519Key {
  kid: string;
  pub: string;
  notAfter?: string;
}

export interface ManagedOrgConfigPayload extends PairingV3BundlePayload {
  policy?: Omit<OrgPolicy, 'lockOrgConfig'>;
}

export interface SignedOrgConfigEnvelope {
  schema: typeof SIGNED_CONFIG_SCHEMA;
  configUrl: string;
  serial: number;
  issuedAt: string;
  expiresAt: string;
  kid: string;
  signature: string;
  payload: ManagedOrgConfigPayload;
}

export class SignedConfigError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SignedConfigError';
    this.code = code;
  }
}

export type NativeEd25519Verifier = (
  pubKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
) => boolean | null;

export interface VerifySignedConfigOptions extends PairingValidationOptions {
  expectedConfigUrl: string;
  pinnedKeys: PinnedEd25519Key[];
  serialStore?: SerialStore;
  commitSerial?: boolean;
  nowMs?: number;
  requireFipsNativeCrypto?: boolean;
  nativeVerifier?: NativeEd25519Verifier;
}

export interface VerifiedSignedOrgConfig {
  envelope: SignedOrgConfigEnvelope;
  bundle: PairingV3BundlePayload;
  policy?: Omit<OrgPolicy, 'lockOrgConfig'>;
  commitSerial: () => Promise<void>;
}

export function canonicalizeJson(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new SignedConfigError('INVALID_ENVELOPE', 'Non-finite number in canonical JSON.');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
  }
  throw new SignedConfigError('INVALID_ENVELOPE', `Unsupported value type "${typeof value}".`);
}

export function buildSignedConfigSigningInput(
  envelope: Omit<SignedOrgConfigEnvelope, 'signature'>,
): Uint8Array {
  const canonical = canonicalizeJson({
    schema: envelope.schema,
    configUrl: envelope.configUrl,
    serial: envelope.serial,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    kid: envelope.kid,
    payload: envelope.payload,
  });
  return utf8Bytes(`remote-config-v3\0${canonical}`);
}

function validateSignedPolicy(rawPolicy: unknown, opts: PairingValidationOptions): Omit<OrgPolicy, 'lockOrgConfig'> | undefined {
  if (rawPolicy === undefined) {
    return undefined;
  }
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    throw new SignedConfigError('INVALID_POLICY', 'Signed config payload.policy must be an object.');
  }
  const p = rawPolicy as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(p, 'lockOrgConfig')) {
    throw new SignedConfigError(
      'POLICY_FORBIDDEN',
      'lockOrgConfig is OS-MDM-only and forbidden inside signed configUrl payloads.',
    );
  }
  for (const key of Object.keys(p)) {
    if (PROTO_POLLUTION_KEYS.has(key)) {
      throw new SignedConfigError('INVALID_POLICY', `Forbidden policy key "${key}".`);
    }
    if (!ALLOWED_SIGNED_POLICY_KEYS.has(key)) {
      throw new SignedConfigError('INVALID_POLICY', `Unknown policy key "${key}".`);
    }
  }
  const out: Omit<OrgPolicy, 'lockOrgConfig'> = {};
  for (const flag of ['disableClipboard', 'disableExternalLinks', 'requireBiometricUnlock', 'requireFipsNativeCrypto'] as const) {
    if (p[flag] !== undefined) {
      if (typeof p[flag] !== 'boolean') {
        throw new SignedConfigError('INVALID_POLICY', `policy.${flag} must be a boolean.`);
      }
      out[flag] = p[flag] as boolean;
    }
  }
  if (p.allowedModuleOrigins !== undefined) {
    if (!Array.isArray(p.allowedModuleOrigins)) {
      throw new SignedConfigError('INVALID_POLICY', 'policy.allowedModuleOrigins must be an array.');
    }
    out.allowedModuleOrigins = p.allowedModuleOrigins.map((entry) => {
      if (typeof entry !== 'string') {
        throw new SignedConfigError('INVALID_POLICY', 'policy.allowedModuleOrigins entries must be strings.');
      }
      return normalizeOriginUrl(entry, opts);
    });
  }
  if (p.maxContextScopes !== undefined) {
    if (!Array.isArray(p.maxContextScopes)) {
      throw new SignedConfigError('INVALID_POLICY', 'policy.maxContextScopes must be an array.');
    }
    for (const s of p.maxContextScopes) {
      if (s !== 'repo_path' && s !== 'branch') {
        throw new SignedConfigError('INVALID_POLICY', `Invalid policy.maxContextScopes entry "${String(s)}".`);
      }
    }
    out.maxContextScopes = [...(p.maxContextScopes as ('repo_path' | 'branch')[])];
  }
  if (p.maxDataTier !== undefined) {
    if (typeof p.maxDataTier !== 'number' || !Number.isInteger(p.maxDataTier) || p.maxDataTier < 0 || p.maxDataTier > 3) {
      throw new SignedConfigError('INVALID_POLICY', 'policy.maxDataTier must be an integer 0..3.');
    }
    out.maxDataTier = p.maxDataTier;
  }
  return out;
}

export function canonicalConfigUrlKey(raw: string): string {
  const trimmed = raw.trim();
  try {
    return new URL(trimmed).toString();
  } catch {
    return trimmed;
  }
}

export async function verifySignedOrgConfigEnvelope(
  rawEnvelope: unknown,
  opts: VerifySignedConfigOptions,
): Promise<VerifiedSignedOrgConfig> {
  if (!rawEnvelope || typeof rawEnvelope !== 'object' || Array.isArray(rawEnvelope)) {
    throw new SignedConfigError('INVALID_ENVELOPE', 'Signed config envelope must be a JSON object.');
  }
  if (!Array.isArray(opts.pinnedKeys) || opts.pinnedKeys.length === 0) {
    throw new SignedConfigError('NO_PINNED_KEYS', 'At least one pinned Ed25519 public key is required.');
  }

  const env = rawEnvelope as Record<string, unknown>;
  if (env.schema !== SIGNED_CONFIG_SCHEMA) {
    throw new SignedConfigError('INVALID_SCHEMA', `Expected schema "${SIGNED_CONFIG_SCHEMA}".`);
  }
  const expectedCanonicalUrl = canonicalConfigUrlKey(opts.expectedConfigUrl);
  if (typeof env.configUrl !== 'string' || canonicalConfigUrlKey(env.configUrl) !== expectedCanonicalUrl) {
    throw new SignedConfigError('CONFIG_URL_MISMATCH', 'Envelope configUrl does not match pinned MDM configUrl.');
  }
  if (typeof env.serial !== 'number' || !Number.isSafeInteger(env.serial) || env.serial <= 0) {
    throw new SignedConfigError('INVALID_SERIAL', 'Envelope serial must be a positive safe integer.');
  }
  if (typeof env.issuedAt !== 'string' || typeof env.expiresAt !== 'string') {
    throw new SignedConfigError('INVALID_TIMESTAMPS', 'Envelope issuedAt and expiresAt are required.');
  }
  const nowMs = opts.nowMs ?? Date.now();
  const issuedMs = Date.parse(env.issuedAt);
  const expiresMs = Date.parse(env.expiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs <= issuedMs) {
    throw new SignedConfigError('INVALID_TIMESTAMPS', 'Invalid issuedAt/expiresAt timestamps.');
  }
  if (issuedMs > nowMs + MAX_CLOCK_SKEW_MS) {
    throw new SignedConfigError('NOT_YET_VALID', 'Signed config envelope issuedAt is in the future.');
  }
  if (nowMs > expiresMs) {
    throw new SignedConfigError('EXPIRED', 'Signed config envelope has expired.');
  }

  if (typeof env.kid !== 'string' || !env.kid.trim()) {
    throw new SignedConfigError('UNKNOWN_KID', 'Envelope kid is required.');
  }
  const kid = env.kid.trim();
  const keyEntry = opts.pinnedKeys.find((k) => k.kid === kid);
  if (!keyEntry) {
    throw new SignedConfigError('UNKNOWN_KID', `Unknown signing key id "${kid}".`);
  }
  if (keyEntry.notAfter) {
    const notAfterMs = Date.parse(keyEntry.notAfter);
    if (!Number.isFinite(notAfterMs) || nowMs > notAfterMs) {
      throw new SignedConfigError('KEY_EXPIRED', `Signing key "${kid}" has expired.`);
    }
  }

  if (typeof env.signature !== 'string' || !env.signature.trim()) {
    throw new SignedConfigError('SIGNATURE_REQUIRED', 'Envelope signature is required.');
  }

  let pubBytes: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    pubBytes = decodeBase64Url(keyEntry.pub);
    sigBytes = decodeBase64Url(env.signature);
  } catch {
    throw new SignedConfigError('INVALID_SIGNATURE', 'Malformed base64url key or signature.');
  }
  if (pubBytes.length !== 32 || sigBytes.length !== 64) {
    throw new SignedConfigError('INVALID_SIGNATURE', 'Ed25519 public key (32B) and signature (64B) required.');
  }

  if (!env.payload || typeof env.payload !== 'object' || Array.isArray(env.payload)) {
    throw new SignedConfigError('INVALID_PAYLOAD', 'Envelope payload must be an object.');
  }
  const payloadObj = env.payload as Record<string, unknown>;
  const policy = validateSignedPolicy(payloadObj.policy, opts);

  // Strip optional policy before validating the core v: 3 bundle with parsePairingInput.
  const bundleWithoutPolicy = { ...payloadObj };
  delete bundleWithoutPolicy.policy;
  const parsed = parsePairingInput(JSON.stringify(bundleWithoutPolicy), opts);
  if (!isPairingV3Bundle(parsed)) {
    throw new SignedConfigError('INVALID_PAYLOAD', 'Envelope payload must be a v: 3 org config bundle.');
  }

  const envelope: SignedOrgConfigEnvelope = {
    schema: SIGNED_CONFIG_SCHEMA,
    configUrl: env.configUrl.trim(),
    serial: env.serial,
    issuedAt: env.issuedAt,
    expiresAt: env.expiresAt,
    kid,
    signature: env.signature.trim(),
    payload: payloadObj as unknown as ManagedOrgConfigPayload,
  };
  const signingInput = buildSignedConfigSigningInput(envelope);

  let verified: boolean;
  const nativeResult = opts.nativeVerifier ? opts.nativeVerifier(pubBytes, signingInput, sigBytes) : null;
  if (opts.requireFipsNativeCrypto) {
    if (nativeResult === null) {
      throw new SignedConfigError(
        'FIPS_NATIVE_CRYPTO_REQUIRED',
        'Native Ed25519 verifier (CryptoKit/JCA) is required by org policy but unavailable.',
      );
    }
    verified = nativeResult;
  } else {
    verified = nativeResult !== null ? nativeResult : verifyEd25519(pubBytes, signingInput, sigBytes);
  }
  if (!verified) {
    throw new SignedConfigError('INVALID_SIGNATURE', 'Ed25519 signature verification failed.');
  }

  const serialStore = opts.serialStore ?? defaultSerialStore;
  // Scope anti-rollback strictly to canonical expectedConfigUrl so changing orgId,
  // host casing, or default :443 port cannot roll back the serial counter.
  const scopeKey = sha256Hex(expectedCanonicalUrl);
  const lastSerial = await serialStore.getLastSerial(scopeKey);
  if (envelope.serial <= lastSerial) {
    throw new SignedConfigError(
      'ROLLBACK_REJECTED',
      `Envelope serial ${envelope.serial} is not greater than last accepted serial ${lastSerial}.`,
    );
  }
  const commitSerial = async () => {
    const current = await serialStore.getLastSerial(scopeKey);
    if (envelope.serial > current) {
      await serialStore.setLastSerial(scopeKey, envelope.serial);
    }
  };
  if (opts.commitSerial !== false) {
    await commitSerial();
  }

  return { envelope, bundle: parsed, policy, commitSerial };
}

export async function fetchAndVerifySignedOrgConfig(
  opts: VerifySignedConfigOptions & { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<VerifiedSignedOrgConfig> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(opts.expectedConfigUrl.trim());
  } catch {
    throw new SignedConfigError('INVALID_CONFIG_URL', 'MDM configUrl is not a valid URL.');
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.hash) {
    throw new SignedConfigError('INVALID_CONFIG_URL', 'MDM configUrl must not include credentials or fragment.');
  }
  const isDevLoopback =
    Boolean(opts.isDev) &&
    parsedUrl.protocol === 'http:' &&
    (parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '[::1]');
  if (parsedUrl.protocol !== 'https:' && !isDevLoopback) {
    throw new SignedConfigError('INVALID_CONFIG_URL', 'MDM configUrl must use HTTPS.');
  }
  if (!isDevLoopback && isRawIpAddress(parsedUrl.hostname)) {
    throw new SignedConfigError('INVALID_CONFIG_URL', 'MDM configUrl must not use a raw IP address.');
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const timer = setTimeout(() => controller.abort(new Error('Signed config fetch timed out.')), timeoutMs);
  try {
    const res = await fetchImpl(parsedUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (res.redirected || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new SignedConfigError('REDIRECT_BLOCKED', 'Signed configUrl must not redirect.');
    }
    if (!res.ok) {
      throw new SignedConfigError('FETCH_FAILED', `Signed config fetch returned HTTP ${res.status}.`);
    }
    const ct = res.headers?.get('content-type') ?? '';
    if (!ct || !JSON_CT_RE.test(ct.trim())) {
      throw new SignedConfigError('INVALID_CONTENT_TYPE', `Unexpected Content-Type "${ct}".`);
    }
    const cl = res.headers?.get('content-length');
    if (cl) {
      const contentLen = Number.parseInt(cl, 10);
      if (Number.isFinite(contentLen) && contentLen > MAX_SIGNED_CONFIG_BYTES) {
        throw new SignedConfigError('RESPONSE_TOO_LARGE', 'Signed config exceeds 64 KiB cap.');
      }
    }

    let text: string;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_SIGNED_CONFIG_BYTES) {
            await reader.cancel();
            throw new SignedConfigError('RESPONSE_TOO_LARGE', 'Signed config exceeds 64 KiB cap.');
          }
          chunks.push(value);
        }
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      text = new TextDecoder().decode(merged);
    } else {
      text = await res.text();
      if (utf8Bytes(text).byteLength > MAX_SIGNED_CONFIG_BYTES) {
        throw new SignedConfigError('RESPONSE_TOO_LARGE', 'Signed config exceeds 64 KiB cap.');
      }
    }

    let rawEnvelope: unknown;
    try {
      rawEnvelope = JSON.parse(text);
    } catch {
      throw new SignedConfigError('INVALID_ENVELOPE', 'Signed config response is not valid JSON.');
    }
    return verifySignedOrgConfigEnvelope(rawEnvelope, opts);
  } finally {
    clearTimeout(timer);
  }
}
