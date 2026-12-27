import {
  logicalKeyFor,
  type AuthDiscoveryDocument,
  type CellConfig,
  type DiscoveredPairingBundle,
  type DiscoveredV3Bundle,
  type EnvironmentTier,
  type ModuleContextScope,
  type OAuthResponseMode,
  type PairingBundleCell,
  type PairingBundlePayload,
  type PairingPayload,
  type PairingV3BundlePayload,
  type PairingV3Cell,
  type PairingV3Module,
  type ParsedPairingInput,
} from '../types/cell.ts';

export interface PairingValidationOptions {
  isDev?: boolean;
}

export interface DiscoverBundleOptions extends PairingValidationOptions {
  timeoutMs?: number;
}

export const MAX_PAIRING_BUNDLE_CELLS = 8;
export const MAX_PAIRING_MODULES = 8;
export const MAX_PAIRING_PAYLOAD_CHARS = 8192;
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 10_000;

const MAX_ORG_LABEL_CHARS = 120;
const MAX_DISPLAY_NAME_CHARS = 120;
const MAX_IDENTIFIER_CHARS = 64;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_OR_HEX_HOST_RE = /^(?:0x[0-9a-f]+|\d+)$/i;
const IDENTIFIER_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const WEB_API_PATH_RE = /^\/ext\/[a-z0-9][a-z0-9_-]{0,31}(?:\/[a-z0-9][a-z0-9_-]{0,31})*$/;
const ALLOWED_CONTEXT_SCOPES = new Set<ModuleContextScope>(['repo_path', 'branch']);
const ALLOWED_ENV_TIERS = new Set<EnvironmentTier>(['prod', 'staging', 'dev']);
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;

const SENSITIVE_KEY_RE =
  /(secret|token|password|passwd|credential|cookie|session|authorization|apikey|api_key|bearer|privatekey|private_key|clientsecret|client_secret|jwt|passphrase|verifier|pkce|authcode|auth_code|signature|nonce|access_key|accesskey|refresh_key|refreshkey)/i;
const EXACT_SENSITIVE_KEYS = new Set(['key', 'auth', 'pat', 'code', 'pwd', 'pass', 'sid']);
const PROTO_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const V1_ALLOWED_KEYS = new Set(['v', 'plane', 'apiUrl', 'webUrl', 'region', 'displayName']);
const V2_ALLOWED_KEYS = new Set(['v', 'orgLabel', 'cells']);
const V2_CELL_ALLOWED_KEYS = new Set(['plane', 'apiUrl', 'webUrl', 'region', 'displayName']);
const V3_ALLOWED_KEYS = new Set(['v', 'orgId', 'orgLabel', 'cells', 'modules']);
const V3_CELL_ALLOWED_KEYS = new Set(['cellId', 'plane', 'environmentTier', 'apiUrl', 'webUrl', 'cellRegion', 'displayName']);
const V3_MODULE_ALLOWED_KEYS = new Set([
  'moduleId',
  'apiUrl',
  'webApiPath',
  'cellRegion',
  'boundCellIds',
  'allowedLinkOrigins',
  'contextScopes',
  'maxDataTier',
  'displayName',
  'ownerTeam',
  'supportUrl',
]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function isRawIpAddress(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (!lower) {
    return false;
  }
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return true;
  }
  if (lower.includes(':')) {
    return true;
  }
  if (IPV4_LITERAL_RE.test(lower)) {
    return true;
  }
  if (NUMERIC_OR_HEX_HOST_RE.test(lower)) {
    return true;
  }
  return false;
}

export function isPairingBundle(input: ParsedPairingInput): input is PairingBundlePayload {
  return input.v === 2;
}

export function isPairingV3Bundle(input: ParsedPairingInput): input is PairingV3BundlePayload {
  return input.v === 3;
}

export function isValidWebApiPath(raw: string): boolean {
  return WEB_API_PATH_RE.test(raw.trim());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSensitiveKeyName(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_RE.test(key) || EXACT_SENSITIVE_KEYS.has(lower);
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  context: string,
): void {
  for (const key of Object.keys(obj)) {
    if (PROTO_POLLUTION_KEYS.has(key)) {
      throw new Error(`${context} contains disallowed key "${key}".`);
    }
    if (!allowed.has(key)) {
      if (isSensitiveKeyName(key)) {
        throw new Error(`${context} must not contain sensitive key "${key}".`);
      }
      throw new Error(`${context} contains unexpected key "${key}".`);
    }
  }
}

function assertNoSensitiveKeys(obj: Record<string, unknown>, context: string): void {
  for (const key of Object.keys(obj)) {
    if (PROTO_POLLUTION_KEYS.has(key)) {
      throw new Error(`${context} contains disallowed key "${key}".`);
    }
    if (isSensitiveKeyName(key)) {
      throw new Error(`${context} must not contain sensitive key "${key}".`);
    }
  }
}

function normalizeIdentifier(raw: unknown, field: string, context: string): string {
  if (typeof raw !== 'string') {
    throw new Error(`${context} field "${field}" must be a string.`);
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    throw new Error(`${context} field "${field}" is required.`);
  }
  if (normalized.length > MAX_IDENTIFIER_CHARS || !IDENTIFIER_RE.test(normalized)) {
    throw new Error(`${context} field "${field}" is invalid.`);
  }
  return normalized;
}

function normalizeOptionalIdentifier(raw: unknown, field: string, context: string): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new Error(`${context} field "${field}" must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  return normalizeIdentifier(trimmed, field, context);
}

function normalizeOptionalLabel(
  raw: unknown,
  field: string,
  maxChars: number,
  context: string,
): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new Error(`${context} field "${field}" must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > maxChars) {
    throw new Error(`${context} field "${field}" exceeds maximum length of ${maxChars}.`);
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error(`${context} field "${field}" must not contain control characters.`);
  }
  return trimmed;
}

export function normalizeOriginUrl(raw: string, opts: PairingValidationOptions = {}): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Server URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Server URL is not a valid URL.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Server URL must not contain embedded credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Server URL must not contain query parameters or fragments.');
  }
  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname;
  const isDevLoopback = Boolean(opts.isDev && isLoopbackHost(hostname));
  if (protocol === 'https:') {
    if (isRawIpAddress(hostname) && !isDevLoopback) {
      throw new Error('Server URL must not use a raw IP address.');
    }
    return parsed.origin;
  }
  if (protocol === 'http:' && isDevLoopback) {
    return parsed.origin;
  }
  throw new Error('Server URL must use HTTPS (HTTP loopback is allowed only in development builds).');
}

function validatePairingBundleObject(
  obj: Record<string, unknown>,
  opts: PairingValidationOptions = {},
): PairingBundlePayload {
  if (obj.v !== 2) {
    throw new Error('Pairing bundle must specify v: 2.');
  }
  assertAllowedKeys(obj, V2_ALLOWED_KEYS, 'Pairing bundle');

  const orgLabel = normalizeOptionalLabel(obj.orgLabel, 'orgLabel', MAX_ORG_LABEL_CHARS, 'Pairing bundle');

  if (!Array.isArray(obj.cells) || obj.cells.length === 0) {
    throw new Error('Pairing bundle must include a non-empty cells array.');
  }
  if (obj.cells.length > MAX_PAIRING_BUNDLE_CELLS) {
    throw new Error(`Pairing bundle exceeds maximum of ${MAX_PAIRING_BUNDLE_CELLS} cells.`);
  }

  const seenOrigins = new Set<string>();
  const seenPlaneRegions = new Set<string>();
  const cells: PairingBundleCell[] = [];

  for (let i = 0; i < obj.cells.length; i++) {
    const entry = obj.cells[i];
    const ctx = `Pairing bundle cell[${i}]`;
    if (!isPlainObject(entry)) {
      throw new Error(`${ctx} must be an object.`);
    }
    assertAllowedKeys(entry, V2_CELL_ALLOWED_KEYS, ctx);

    const plane = normalizeIdentifier(entry.plane, 'plane', ctx);
    if (typeof entry.apiUrl !== 'string') {
      throw new Error(`${ctx} is missing apiUrl.`);
    }
    const apiUrl = normalizeOriginUrl(entry.apiUrl, opts);

    let webUrl: string | undefined;
    if (entry.webUrl !== undefined) {
      if (typeof entry.webUrl !== 'string') {
        throw new Error(`${ctx} field "webUrl" must be a string.`);
      }
      if (entry.webUrl.trim()) {
        webUrl = normalizeOriginUrl(entry.webUrl, opts);
      }
    }

    const region = normalizeOptionalIdentifier(entry.region, 'region', ctx);
    const displayName = normalizeOptionalLabel(
      entry.displayName,
      'displayName',
      MAX_DISPLAY_NAME_CHARS,
      ctx,
    );

    if (seenOrigins.has(apiUrl)) {
      throw new Error(`Pairing bundle contains duplicate origin "${apiUrl}".`);
    }
    seenOrigins.add(apiUrl);

    if (region !== undefined) {
      const planeRegionKey = `${plane}\0${region}`;
      if (seenPlaneRegions.has(planeRegionKey)) {
        throw new Error(`Pairing bundle contains duplicate plane/region "${plane}/${region}".`);
      }
      seenPlaneRegions.add(planeRegionKey);
    }

    const normalized: PairingBundleCell = { plane, apiUrl };
    if (webUrl !== undefined) {
      normalized.webUrl = webUrl;
    }
    if (region !== undefined) {
      normalized.region = region;
    }
    if (displayName !== undefined) {
      normalized.displayName = displayName;
    }
    cells.push(normalized);
  }

  const bundle: PairingBundlePayload = { v: 2, cells };
  if (orgLabel !== undefined) {
    bundle.orgLabel = orgLabel;
  }
  return bundle;
}

/**
 * Builds strictly zero-secret v2 multi-plane pairing bundle JSON accepted by parsePairingInput.
 * Never includes tokens, cookies, client secrets, or session identifiers.
 */
export function buildPairingBundlePayload(
  cells: PairingBundleCell[],
  orgLabel?: string,
  opts: PairingValidationOptions = {},
): string {
  const candidate: Record<string, unknown> = {
    v: 2,
    cells,
  };
  const trimmedOrg = orgLabel?.trim();
  if (trimmedOrg) {
    candidate.orgLabel = trimmedOrg;
  }
  const validated = validatePairingBundleObject(candidate, opts);
  return JSON.stringify(validated);
}

function validatePairingV3BundleObject(
  obj: Record<string, unknown>,
  opts: PairingValidationOptions = {},
): PairingV3BundlePayload {
  if (obj.v !== 3) {
    throw new Error('Org config bundle must specify v: 3.');
  }
  if (Object.prototype.hasOwnProperty.call(obj, 'policy')) {
    throw new Error(
      'Pairing QR/paste must not contain "policy"; policy is restricted to OS MDM or signed configUrl.',
    );
  }
  assertAllowedKeys(obj, V3_ALLOWED_KEYS, 'Org config bundle');

  const orgId = normalizeIdentifier(obj.orgId, 'orgId', 'Org config bundle');
  const orgLabel = normalizeOptionalLabel(obj.orgLabel, 'orgLabel', MAX_ORG_LABEL_CHARS, 'Org config bundle');
  if (!Array.isArray(obj.cells) || obj.cells.length === 0) {
    throw new Error('Org config bundle must include a non-empty cells array.');
  }
  if (obj.cells.length > MAX_PAIRING_BUNDLE_CELLS) {
    throw new Error(`Org config bundle exceeds maximum of ${MAX_PAIRING_BUNDLE_CELLS} cells.`);
  }

  const seenOrigins = new Set<string>();
  const seenLogicalCells = new Set<string>();
  const forbiddenLinkOrigins = new Set<string>();
  if (typeof window !== 'undefined' && window.location?.origin) {
    forbiddenLinkOrigins.add(window.location.origin.toLowerCase());
  }
  const cells: PairingV3Cell[] = [];
  for (let i = 0; i < obj.cells.length; i++) {
    const entry = obj.cells[i];
    const ctx = `Org config cell[${i}]`;
    if (!isPlainObject(entry)) {
      throw new Error(`${ctx} must be an object.`);
    }
    assertAllowedKeys(entry, V3_CELL_ALLOWED_KEYS, ctx);
    const cellId = normalizeIdentifier(entry.cellId, 'cellId', ctx);
    const plane = normalizeIdentifier(entry.plane, 'plane', ctx);
    const cellRegion = normalizeIdentifier(entry.cellRegion, 'cellRegion', ctx);
    if (cellRegion === 'default') {
      throw new Error(`${ctx} field "cellRegion" must not be "default".`);
    }
    if (typeof entry.apiUrl !== 'string') {
      throw new Error(`${ctx} is missing apiUrl.`);
    }
    const apiUrl = normalizeOriginUrl(entry.apiUrl, opts);
    let webUrl: string | undefined;
    if (entry.webUrl !== undefined) {
      if (typeof entry.webUrl !== 'string') {
        throw new Error(`${ctx} field "webUrl" must be a string.`);
      }
      if (entry.webUrl.trim()) {
        webUrl = normalizeOriginUrl(entry.webUrl, opts);
      }
    }
    let environmentTier: EnvironmentTier | undefined;
    if (entry.environmentTier !== undefined) {
      if (typeof entry.environmentTier !== 'string' || !ALLOWED_ENV_TIERS.has(entry.environmentTier as EnvironmentTier)) {
        throw new Error(`${ctx} field "environmentTier" must be prod, staging, or dev.`);
      }
      environmentTier = entry.environmentTier as EnvironmentTier;
    }
    const displayName = normalizeOptionalLabel(entry.displayName, 'displayName', MAX_DISPLAY_NAME_CHARS, ctx);
    if (seenOrigins.has(apiUrl)) {
      throw new Error(`Org config bundle contains duplicate origin "${apiUrl}".`);
    }
    seenOrigins.add(apiUrl);
    const lKey = `${orgId}\0${plane}\0${cellId}\0${cellRegion}`;
    if (seenLogicalCells.has(lKey)) {
      throw new Error(`Org config bundle contains duplicate cell "${cellId}" (${plane}/${cellRegion}).`);
    }
    seenLogicalCells.add(lKey);
    if (webUrl) {
      forbiddenLinkOrigins.add(webUrl.toLowerCase());
    }
    if (plane === 'converge') {
      forbiddenLinkOrigins.add(apiUrl.toLowerCase());
    }
    const normalized: PairingV3Cell = { cellId, plane, apiUrl, cellRegion };
    if (environmentTier) normalized.environmentTier = environmentTier;
    if (webUrl) normalized.webUrl = webUrl;
    if (displayName) normalized.displayName = displayName;
    cells.push(normalized);
  }

  const modules: PairingV3Module[] = [];
  if (obj.modules !== undefined) {
    if (!Array.isArray(obj.modules)) {
      throw new Error('Org config bundle field "modules" must be an array.');
    }
    if (obj.modules.length > MAX_PAIRING_MODULES) {
      throw new Error(`Org config bundle exceeds maximum of ${MAX_PAIRING_MODULES} modules.`);
    }
    const seenModuleRegion = new Set<string>();
    for (let i = 0; i < obj.modules.length; i++) {
      const entry = obj.modules[i];
      const ctx = `Org config module[${i}]`;
      if (!isPlainObject(entry)) {
        throw new Error(`${ctx} must be an object.`);
      }
      assertAllowedKeys(entry, V3_MODULE_ALLOWED_KEYS, ctx);
      const moduleId = normalizeIdentifier(entry.moduleId, 'moduleId', ctx);
      const cellRegion = normalizeIdentifier(entry.cellRegion, 'cellRegion', ctx);
      if (cellRegion === 'default') {
        throw new Error(`${ctx} field "cellRegion" must not be "default".`);
      }
      const modRegKey = `${orgId}\0${moduleId}\0${cellRegion}`;
      if (seenModuleRegion.has(modRegKey)) {
        throw new Error(`Org config bundle contains duplicate moduleId "${moduleId}" in region "${cellRegion}".`);
      }
      seenModuleRegion.add(modRegKey);
      if (typeof entry.apiUrl !== 'string') {
        throw new Error(`${ctx} is missing apiUrl.`);
      }
      const apiUrl = normalizeOriginUrl(entry.apiUrl, opts);
      let webApiPath: string | undefined;
      if (entry.webApiPath !== undefined) {
        if (typeof entry.webApiPath !== 'string' || !isValidWebApiPath(entry.webApiPath)) {
          throw new Error(`${ctx} field "webApiPath" must match /ext/<slug>/.`);
        }
        webApiPath = entry.webApiPath.trim();
      }
      let boundCellIds: string[] | undefined;
      if (entry.boundCellIds !== undefined) {
        if (!Array.isArray(entry.boundCellIds)) {
          throw new Error(`${ctx} field "boundCellIds" must be an array.`);
        }
        boundCellIds = entry.boundCellIds.map((id, idx) =>
          normalizeIdentifier(id, `boundCellIds[${idx}]`, ctx),
        );
      }
      let allowedLinkOrigins: string[] | undefined;
      if (entry.allowedLinkOrigins !== undefined) {
        if (!Array.isArray(entry.allowedLinkOrigins)) {
          throw new Error(`${ctx} field "allowedLinkOrigins" must be an array.`);
        }
        allowedLinkOrigins = entry.allowedLinkOrigins.map((rawOrigin) => {
          if (typeof rawOrigin !== 'string') {
            throw new Error(`${ctx} allowedLinkOrigins entries must be strings.`);
          }
          const orig = normalizeOriginUrl(rawOrigin, opts);
          if (forbiddenLinkOrigins.has(orig.toLowerCase())) {
            throw new Error(`${ctx} allowedLinkOrigins must not include Converge Studio origin "${orig}".`);
          }
          return orig;
        });
      }
      let contextScopes: ModuleContextScope[] | undefined;
      if (entry.contextScopes !== undefined) {
        if (!Array.isArray(entry.contextScopes)) {
          throw new Error(`${ctx} field "contextScopes" must be an array.`);
        }
        contextScopes = entry.contextScopes.map((sc) => {
          if (typeof sc !== 'string' || !ALLOWED_CONTEXT_SCOPES.has(sc as ModuleContextScope)) {
            throw new Error(`${ctx} invalid contextScope "${String(sc)}".`);
          }
          return sc as ModuleContextScope;
        });
      }
      let maxDataTier: number | undefined;
      if (entry.maxDataTier !== undefined) {
        if (typeof entry.maxDataTier !== 'number' || !Number.isInteger(entry.maxDataTier) || entry.maxDataTier < 0 || entry.maxDataTier > 3) {
          throw new Error(`${ctx} field "maxDataTier" must be an integer 0..3.`);
        }
        maxDataTier = entry.maxDataTier;
      }
      let supportUrl: string | undefined;
      if (entry.supportUrl !== undefined) {
        if (typeof entry.supportUrl !== 'string') {
          throw new Error(`${ctx} field "supportUrl" must be a string.`);
        }
        if (entry.supportUrl.trim()) {
          const parsedSup = new URL(entry.supportUrl.trim());
          if (parsedSup.protocol !== 'https:' && !(opts.isDev && parsedSup.protocol === 'http:' && isLoopbackHost(parsedSup.hostname))) {
            throw new Error(`${ctx} field "supportUrl" must use HTTPS.`);
          }
          supportUrl = parsedSup.toString();
        }
      }
      const displayName = normalizeOptionalLabel(entry.displayName, 'displayName', MAX_DISPLAY_NAME_CHARS, ctx);
      const ownerTeam = normalizeOptionalLabel(entry.ownerTeam, 'ownerTeam', MAX_IDENTIFIER_CHARS, ctx);
      const normMod: PairingV3Module = { moduleId, apiUrl, cellRegion };
      if (webApiPath) normMod.webApiPath = webApiPath;
      if (boundCellIds) normMod.boundCellIds = boundCellIds;
      if (allowedLinkOrigins) normMod.allowedLinkOrigins = allowedLinkOrigins;
      if (contextScopes) normMod.contextScopes = contextScopes;
      if (maxDataTier !== undefined) normMod.maxDataTier = maxDataTier;
      if (displayName) normMod.displayName = displayName;
      if (ownerTeam) normMod.ownerTeam = ownerTeam;
      if (supportUrl) normMod.supportUrl = supportUrl;
      modules.push(normMod);
    }
  }

  const out: PairingV3BundlePayload = { v: 3, orgId, cells };
  if (orgLabel) out.orgLabel = orgLabel;
  if (modules.length > 0) out.modules = modules;
  return out;
}

export function parsePairingInput(raw: string, opts: PairingValidationOptions = {}): ParsedPairingInput {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter a pairing URL or JSON payload.');
  }
  if (trimmed.length > MAX_PAIRING_PAYLOAD_CHARS) {
    throw new Error(`Pairing payload exceeds maximum length of ${MAX_PAIRING_PAYLOAD_CHARS} characters.`);
  }

  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Pairing QR JSON could not be parsed.');
    }
    if (!isPlainObject(parsed)) {
      throw new Error('Pairing QR JSON must be an object.');
    }
    if (Object.prototype.hasOwnProperty.call(parsed, 'policy')) {
      throw new Error(
        'Pairing QR/paste must not contain "policy"; policy is restricted to OS MDM or signed configUrl.',
      );
    }
    if (parsed.v === 3) {
      return validatePairingV3BundleObject(parsed, opts);
    }
    if (parsed.v === 2) {
      return validatePairingBundleObject(parsed, opts);
    }
    if (parsed.v !== undefined && parsed.v !== 1) {
      throw new Error(`Unsupported pairing payload version: ${String(parsed.v)}.`);
    }
    assertAllowedKeys(parsed, V1_ALLOWED_KEYS, 'Pairing QR JSON');
    if (typeof parsed.apiUrl !== 'string') {
      throw new Error('Pairing QR JSON is missing apiUrl.');
    }
    const apiUrl = normalizeOriginUrl(parsed.apiUrl, opts);
    let webUrl: string | undefined;
    if (parsed.webUrl !== undefined && parsed.webUrl !== null) {
      if (typeof parsed.webUrl !== 'string') {
        throw new Error('Pairing QR JSON field "webUrl" must be a string.');
      }
      if (parsed.webUrl.trim()) {
        webUrl = normalizeOriginUrl(parsed.webUrl, opts);
      }
    }
    const region = normalizeOptionalIdentifier(
      parsed.region === null ? undefined : parsed.region,
      'region',
      'Pairing QR JSON',
    );
    const displayName = normalizeOptionalLabel(
      parsed.displayName === null ? undefined : parsed.displayName,
      'displayName',
      MAX_DISPLAY_NAME_CHARS,
      'Pairing QR JSON',
    );
    const plane = normalizeOptionalIdentifier(
      parsed.plane === null ? undefined : parsed.plane,
      'plane',
      'Pairing QR JSON',
    );
    const result: PairingPayload = { plane, apiUrl, webUrl, region, displayName };
    if (parsed.v === 1) {
      result.v = 1;
    }
    return result;
  }

  return {
    apiUrl: normalizeOriginUrl(trimmed, opts),
  };
}

export function validateAuthDiscovery(
  doc: AuthDiscoveryDocument,
  fallbackApiBaseUrl: string,
  opts: PairingValidationOptions = {},
): CellConfig {
  const rawDoc: unknown = doc;
  if (!isPlainObject(rawDoc)) {
    throw new Error('Invalid /auth/config response.');
  }
  assertNoSensitiveKeys(rawDoc, '/auth/config');

  const rawPlane = doc.plane?.trim().toLowerCase();
  const isDiverge =
    rawPlane === 'diverge' || (!rawPlane && doc.oidcEnabled === true && Boolean(doc.issuerUrl));
  const plane = isDiverge ? 'diverge' : (rawPlane || 'converge');

  const rawIssuer = (doc.issuer ?? (isDiverge ? doc.issuerUrl : '') ?? '').trim();
  const issuer = normalizeOriginUrl(rawIssuer, opts);
  const mobileClientId = (doc.mobileClientId ?? (isDiverge ? doc.cliClientId : '') ?? '').trim();
  if (!mobileClientId) {
    throw new Error('/auth/config is missing mobileClientId.');
  }

  const apiBaseUrl = doc.apiBaseUrl?.trim() ? normalizeOriginUrl(doc.apiBaseUrl, opts) : normalizeOriginUrl(fallbackApiBaseUrl, opts);
  if (doc.supportUrl !== undefined && doc.supportUrl !== null && String(doc.supportUrl).trim() !== '') {
    let su: URL;
    try {
      su = new URL(String(doc.supportUrl).trim());
    } catch {
      throw new Error('/auth/config field "supportUrl" must be a valid HTTPS URL.');
    }
    if (su.protocol !== 'https:' || su.username || su.password) {
      throw new Error('/auth/config field "supportUrl" must use HTTPS without embedded credentials.');
    }
  }
  const webBaseUrl = doc.webBaseUrl?.trim() ? normalizeOriginUrl(doc.webBaseUrl, opts) : apiBaseUrl;

  const rawRedirect = (
    doc.redirectUri ?? (isDiverge ? `${apiBaseUrl}/auth/mobile/callback` : '')
  ).trim();
  if (!rawRedirect) {
    throw new Error('/auth/config is missing redirectUri.');
  }
  let redirectParsed: URL;
  try {
    redirectParsed = new URL(rawRedirect);
  } catch {
    throw new Error('/auth/config redirectUri is not a valid URL.');
  }
  if (redirectParsed.username || redirectParsed.password) {
    throw new Error('/auth/config redirectUri must not contain embedded credentials.');
  }
  if (redirectParsed.protocol !== 'https:') {
    if (!(opts.isDev && redirectParsed.protocol === 'http:' && isLoopbackHost(redirectParsed.hostname))) {
      throw new Error('/auth/config redirectUri must use HTTPS.');
    }
  } else if (!opts.isDev && isLoopbackHost(redirectParsed.hostname)) {
    throw new Error('/auth/config redirectUri must not target loopback in production.');
  }
  if (!opts.isDev && isLoopbackHost(redirectParsed.hostname)) {
    throw new Error('/auth/config redirectUri must not target loopback in production.');
  }
  if (!opts.isDev && isRawIpAddress(redirectParsed.hostname)) {
    throw new Error('/auth/config redirectUri must not use a raw IP address.');
  }

  const scopes =
    Array.isArray(doc.scopes) && doc.scopes.length > 0
      ? doc.scopes.map((s) => s.trim()).filter(Boolean)
      : ['openid', 'profile', 'email', 'offline_access'];

  const rawRegion = (doc.cellRegion ?? '').trim().toLowerCase();
  if (!rawRegion || rawRegion === 'default') {
    throw new Error('/auth/config must specify an explicit non-"default" cellRegion.');
  }
  const cellRegion = rawRegion;
  const rawDisplayName = doc.displayName === undefined || doc.displayName === null
    ? `${cellRegion.toUpperCase()} (${new URL(apiBaseUrl).host})`
    : doc.displayName;
  if (typeof rawDisplayName !== 'string') {
    throw new Error('/auth/config field "displayName" must be a string.');
  }
  const displayName =
    rawDisplayName.trim() || `${cellRegion.toUpperCase()} (${new URL(apiBaseUrl).host})`;
  if (displayName.length > MAX_DISPLAY_NAME_CHARS) {
    throw new Error(`/auth/config field "displayName" exceeds maximum length of ${MAX_DISPLAY_NAME_CHARS}.`);
  }
  if (CONTROL_CHAR_RE.test(displayName)) {
    throw new Error('/auth/config field "displayName" must not contain control characters.');
  }
  const universalLinkHost = (doc.universalLinkHost ?? redirectParsed.host).trim().toLowerCase();
  const responseMode: OAuthResponseMode = doc.responseMode === 'fragment' ? 'fragment' : 'query';
  const cellId = doc.cellId?.trim() ? normalizeIdentifier(doc.cellId, 'cellId', '/auth/config') : undefined;
  const moduleId = doc.moduleId?.trim() ? normalizeIdentifier(doc.moduleId, 'moduleId', '/auth/config') : undefined;
  const environmentTier =
    doc.environmentTier && ALLOWED_ENV_TIERS.has(doc.environmentTier) ? doc.environmentTier : undefined;

  const cfg: CellConfig = {
    id: apiBaseUrl,
    ...(cellId ? { cellId } : {}),
    ...(moduleId ? { moduleId } : {}),
    ...(environmentTier ? { environmentTier } : {}),
    ...(doc.contractVersion ? { contractVersion: doc.contractVersion.trim() } : {}),
    ...(doc.minRemoteVersion ? { minRemoteVersion: doc.minRemoteVersion.trim() } : {}),
    ...(doc.ownerTeam ? { ownerTeam: doc.ownerTeam.trim() } : {}),
    ...(doc.supportUrl ? { supportUrl: doc.supportUrl.trim() } : {}),
    responseMode,
    plane,
    apiBaseUrl,
    webBaseUrl,
    universalLinkHost,
    issuer,
    mobileClientId,
    scopes,
    redirectUri: redirectParsed.toString(),
    cellRegion,
    displayName,
  };
  cfg.logicalKey = logicalKeyFor(cfg);
  return cfg;
}

function assertDiscoveryResponseSafe(res: Response, expectedOrigin: string): void {
  if (res.redirected === true || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    throw new Error(`Auth discovery must not redirect at ${expectedOrigin}/auth/config.`);
  }
  if (!res.ok) {
    throw new Error(`Auth discovery failed (${res.status}) at ${expectedOrigin}/auth/config.`);
  }
  if (typeof res.url === 'string' && res.url.length > 0) {
    let responseOrigin: string;
    try {
      responseOrigin = new URL(res.url).origin;
    } catch {
      throw new Error(`Auth discovery returned an invalid response URL for ${expectedOrigin}/auth/config.`);
    }
    if (responseOrigin !== expectedOrigin) {
      throw new Error(
        `Auth discovery origin mismatch for ${expectedOrigin}/auth/config: received response from ${responseOrigin}.`,
      );
    }
  }
}

export async function discoverCellConfig(
  pairingInput: string | PairingPayload,
  fetchImpl: typeof fetch = globalThis.fetch,
  opts: PairingValidationOptions = {},
): Promise<CellConfig> {
  const parsed = typeof pairingInput === 'string' ? parsePairingInput(pairingInput, opts) : pairingInput;
  if (isPairingBundle(parsed) || isPairingV3Bundle(parsed)) {
    throw new Error('Multi-cell pairing bundles must use discoverPairingBundle() or discoverV3OrgBundle().');
  }
  const apiBaseUrl = normalizeOriginUrl(parsed.apiUrl, opts);
  const res = await fetchImpl(`${apiBaseUrl}/auth/config`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
  });
  assertDiscoveryResponseSafe(res, apiBaseUrl);
  const doc = (await res.json()) as AuthDiscoveryDocument;
  const cfg = validateAuthDiscovery(
    {
      ...doc,
      plane: doc.plane?.trim() ? doc.plane : parsed.plane,
      apiBaseUrl: doc.apiBaseUrl?.trim() ? doc.apiBaseUrl : apiBaseUrl,
      webBaseUrl: doc.webBaseUrl?.trim() ? doc.webBaseUrl : parsed.webUrl,
      cellRegion: doc.cellRegion?.trim() ? doc.cellRegion : parsed.region,
      displayName: doc.displayName?.trim() ? doc.displayName : parsed.displayName,
    },
    apiBaseUrl,
    opts,
  );
  return cfg;
}

/**
 * Discovers every cell in a v2 pairing bundle in parallel and fails atomically
 * if any cell fails fetch, redirects, times out, fails schema validation, or
 * violates origin / plane / region / issuer invariants.
 */
export async function discoverV3OrgBundle(
  bundleInput: string | PairingV3BundlePayload,
  fetchImpl: typeof fetch = globalThis.fetch,
  opts: DiscoverBundleOptions = {},
): Promise<DiscoveredV3Bundle> {
  const bundle: PairingV3BundlePayload =
    typeof bundleInput === 'string'
      ? (() => {
          const parsed = parsePairingInput(bundleInput, opts);
          if (!isPairingV3Bundle(parsed)) {
            throw new Error('Expected a v3 org config bundle payload.');
          }
          return parsed;
        })()
      : validatePairingV3BundleObject(bundleInput as unknown as Record<string, unknown>, opts);

  const timeoutMs = opts.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Org config discovery timed out after ${timeoutMs}ms.`)), timeoutMs);

  try {
    const resolvedCells = await Promise.all(
      bundle.cells.map(async (c): Promise<CellConfig> => {
        const res = await fetchImpl(`${c.apiUrl}/auth/config`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
        assertDiscoveryResponseSafe(res, c.apiUrl);
        const doc = (await res.json()) as AuthDiscoveryDocument;
        if (doc.apiBaseUrl !== undefined && doc.apiBaseUrl.trim()) {
          const docOrigin = normalizeOriginUrl(doc.apiBaseUrl, opts);
          if (docOrigin !== c.apiUrl) {
            throw new Error(`Cell "${c.cellId}" apiBaseUrl mismatch: expected "${c.apiUrl}", got "${docOrigin}".`);
          }
        }
        if (doc.plane !== undefined && doc.plane.trim()) {
          const docPlane = doc.plane.trim().toLowerCase();
          if (docPlane !== c.plane.trim().toLowerCase()) {
            throw new Error(`Cell "${c.cellId}" plane mismatch: expected "${c.plane}", got "${docPlane}".`);
          }
        }
        const resolved = validateAuthDiscovery(
          {
            ...doc,
            cellId: doc.cellId?.trim() ? doc.cellId : c.cellId,
            plane: doc.plane?.trim() ? doc.plane : c.plane,
            environmentTier: doc.environmentTier ?? c.environmentTier,
            apiBaseUrl: doc.apiBaseUrl?.trim() ? doc.apiBaseUrl : c.apiUrl,
            webBaseUrl: doc.webBaseUrl?.trim() ? doc.webBaseUrl : c.webUrl,
            cellRegion: doc.cellRegion?.trim() ? doc.cellRegion : c.cellRegion,
            displayName: doc.displayName?.trim() ? doc.displayName : c.displayName,
          },
          c.apiUrl,
          opts,
        );
        if (resolved.cellRegion !== c.cellRegion) {
          throw new Error(`Cell "${c.cellId}" region mismatch: expected "${c.cellRegion}", got "${resolved.cellRegion}".`);
        }
        resolved.orgId = bundle.orgId;
        resolved.cellId = c.cellId;
        resolved.logicalKey = logicalKeyFor(resolved);
        return resolved;
      }),
    );

    const cellById = new Map<string, CellConfig>();
    const coreOrigins = new Set<string>();
    const usedIssuerClients = new Set<string>();
    for (const c of resolvedCells) {
      if (c.cellId) {
        cellById.set(c.cellId.trim().toLowerCase(), c);
      }
      coreOrigins.add(new URL(c.apiBaseUrl).origin.toLowerCase());
      if (c.webBaseUrl) {
        try {
          coreOrigins.add(new URL(c.webBaseUrl).origin.toLowerCase());
        } catch {
          // Ignore invalid webBaseUrl already validated above.
        }
      }
      const icKey = `${c.issuer}\0${c.mobileClientId}`;
      if (usedIssuerClients.has(icKey)) {
        throw new Error(`Cells in bundle must not reuse the same (issuer, mobileClientId) pair.`);
      }
      usedIssuerClients.add(icKey);
    }

    const resolvedModules = await Promise.all(
      (bundle.modules ?? []).map(async (m): Promise<CellConfig> => {
        if (coreOrigins.has(new URL(m.apiUrl).origin.toLowerCase())) {
          throw new Error(`Module "${m.moduleId}" apiUrl must not match a Converge/Diverge cell origin.`);
        }
        if (m.boundCellIds && m.boundCellIds.length > 0) {
          for (const rawId of m.boundCellIds) {
            const targetCell = cellById.get(rawId.trim().toLowerCase());
            if (!targetCell) {
              throw new Error(`Module "${m.moduleId}" references unknown boundCellId "${rawId}".`);
            }
            if (targetCell.cellRegion !== m.cellRegion) {
              throw new Error(
                `Module "${m.moduleId}" boundCellId "${rawId}" region "${targetCell.cellRegion}" does not match module region "${m.cellRegion}".`,
              );
            }
          }
        }
        if (m.allowedLinkOrigins && m.allowedLinkOrigins.length > 0) {
          for (const orig of m.allowedLinkOrigins) {
            let parsedOrigin: string;
            try {
              parsedOrigin = new URL(orig).origin.toLowerCase();
            } catch {
              throw new Error(`Module "${m.moduleId}" has invalid allowedLinkOrigins entry "${orig}".`);
            }
            if (coreOrigins.has(parsedOrigin)) {
              throw new Error(
                `Module "${m.moduleId}" allowedLinkOrigins must not include a Converge/Diverge origin ("${parsedOrigin}").`,
              );
            }
          }
        }
        const res = await fetchImpl(`${m.apiUrl}/auth/config`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
        assertDiscoveryResponseSafe(res, m.apiUrl);
        const doc = (await res.json()) as AuthDiscoveryDocument;
        if (doc.apiBaseUrl !== undefined && doc.apiBaseUrl.trim()) {
          const docOrigin = normalizeOriginUrl(doc.apiBaseUrl, opts);
          if (docOrigin !== m.apiUrl) {
            throw new Error(`Module "${m.moduleId}" apiBaseUrl mismatch: expected "${m.apiUrl}", got "${docOrigin}".`);
          }
        }
        if (doc.plane !== undefined && doc.plane.trim()) {
          const docPlane = doc.plane.trim().toLowerCase();
          if (docPlane !== 'module') {
            throw new Error(`Module "${m.moduleId}" plane mismatch: expected "module", got "${docPlane}".`);
          }
        }
        if (doc.moduleId !== undefined && doc.moduleId.trim()) {
          const docModId = doc.moduleId.trim().toLowerCase();
          if (docModId !== m.moduleId.trim().toLowerCase()) {
            throw new Error(`Module "${m.moduleId}" moduleId mismatch: got "${docModId}".`);
          }
        }
        const resolved = validateAuthDiscovery(
          {
            ...doc,
            plane: 'module',
            moduleId: m.moduleId,
            apiBaseUrl: doc.apiBaseUrl?.trim() ? doc.apiBaseUrl : m.apiUrl,
            cellRegion: doc.cellRegion?.trim() ? doc.cellRegion : m.cellRegion,
            displayName: doc.displayName?.trim() ? doc.displayName : m.displayName,
            ownerTeam: doc.ownerTeam?.trim() ? doc.ownerTeam : m.ownerTeam,
            supportUrl: doc.supportUrl?.trim() ? doc.supportUrl : m.supportUrl,
          },
          m.apiUrl,
          opts,
        );
        if (resolved.cellRegion !== m.cellRegion) {
          throw new Error(`Module "${m.moduleId}" region mismatch: expected "${m.cellRegion}", got "${resolved.cellRegion}".`);
        }
        resolved.orgId = bundle.orgId;
        resolved.moduleId = m.moduleId;
        resolved.plane = 'module';
        if (m.webApiPath) resolved.webApiPath = m.webApiPath;
        if (m.boundCellIds) resolved.boundCellIds = m.boundCellIds;
        resolved.allowedLinkOrigins = m.allowedLinkOrigins ? [...m.allowedLinkOrigins] : [];
        if (m.contextScopes) resolved.contextScopes = m.contextScopes;
        if (m.maxDataTier !== undefined) resolved.maxDataTier = m.maxDataTier;
        resolved.logicalKey = logicalKeyFor(resolved);
        return resolved;
      }),
    );

    for (const mod of resolvedModules) {
      const icKey = `${mod.issuer}\0${mod.mobileClientId}`;
      if (usedIssuerClients.has(icKey)) {
        throw new Error(
          `Module "${mod.moduleId}" must not reuse an (issuer, mobileClientId) pair shared with a cell or another module.`,
        );
      }
      usedIssuerClients.add(icKey);
    }

    const out: DiscoveredV3Bundle = {
      v: 3,
      orgId: bundle.orgId,
      cells: resolvedCells,
      modules: resolvedModules,
    };
    if (bundle.orgLabel) out.orgLabel = bundle.orgLabel;
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverPairingBundle(
  bundleInput: string | PairingBundlePayload,
  fetchImpl: typeof fetch = globalThis.fetch,
  opts: DiscoverBundleOptions = {},
): Promise<DiscoveredPairingBundle> {
  let bundle: PairingBundlePayload;
  if (typeof bundleInput === 'string') {
    const parsed = parsePairingInput(bundleInput, opts);
    if (!isPairingBundle(parsed)) {
      throw new Error('Expected a v2 multi-plane pairing bundle payload.');
    }
    bundle = parsed;
  } else {
    if (!isPlainObject(bundleInput)) {
      throw new Error('Pairing bundle must be an object.');
    }
    bundle = validatePairingBundleObject(bundleInput as unknown as Record<string, unknown>, opts);
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Discovery timeoutMs must be a positive finite number.');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Pairing bundle discovery timed out after ${timeoutMs}ms.`));
  }, timeoutMs);

  try {
    const resolvedCells = await Promise.all(
      bundle.cells.map(async (cellInput): Promise<CellConfig> => {
        const apiBaseUrl = cellInput.apiUrl;
        let res: Response;
        try {
          res = await fetchImpl(`${apiBaseUrl}/auth/config`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'error',
            signal: controller.signal,
          });
        } catch (err) {
          if (timedOut) {
            throw new Error(`Pairing bundle discovery timed out after ${timeoutMs}ms at ${apiBaseUrl}.`);
          }
          const detail = err instanceof Error ? err.message : String(err);
          throw new Error(`Auth discovery failed at ${apiBaseUrl}/auth/config: ${detail}`);
        }

        assertDiscoveryResponseSafe(res, apiBaseUrl);

        let rawDoc: unknown;
        try {
          rawDoc = await res.json();
        } catch {
          throw new Error(`Auth discovery returned invalid JSON at ${apiBaseUrl}/auth/config.`);
        }
        if (!isPlainObject(rawDoc)) {
          throw new Error(`Invalid /auth/config response at ${apiBaseUrl}/auth/config.`);
        }
        const doc = rawDoc as AuthDiscoveryDocument;

        if (doc.apiBaseUrl !== undefined) {
          if (typeof doc.apiBaseUrl !== 'string') {
            throw new Error(`/auth/config field "apiBaseUrl" must be a string at ${apiBaseUrl}.`);
          }
          const docOrigin = normalizeOriginUrl(doc.apiBaseUrl, opts);
          if (docOrigin !== apiBaseUrl) {
            throw new Error(
              `Auth discovery origin mismatch for ${apiBaseUrl}: /auth/config reported ${docOrigin}.`,
            );
          }
        }

        if (doc.plane !== undefined) {
          if (typeof doc.plane !== 'string') {
            throw new Error(`/auth/config field "plane" must be a string at ${apiBaseUrl}.`);
          }
          const docPlane = doc.plane.trim().toLowerCase();
          if (docPlane && docPlane !== cellInput.plane) {
            throw new Error(
              `Auth discovery plane mismatch for ${apiBaseUrl}: expected "${cellInput.plane}", got "${docPlane}".`,
            );
          }
        }

        if (doc.cellRegion !== undefined && cellInput.region !== undefined) {
          if (typeof doc.cellRegion !== 'string') {
            throw new Error(`/auth/config field "cellRegion" must be a string at ${apiBaseUrl}.`);
          }
          const docRegion = doc.cellRegion.trim().toLowerCase();
          if (docRegion && docRegion !== cellInput.region) {
            throw new Error(
              `Auth discovery region mismatch for ${apiBaseUrl}: expected "${cellInput.region}", got "${docRegion}".`,
            );
          }
        }

        const resolved = validateAuthDiscovery(
          {
            ...doc,
            plane: doc.plane?.trim() ? doc.plane : cellInput.plane,
            apiBaseUrl: doc.apiBaseUrl?.trim() ? doc.apiBaseUrl : apiBaseUrl,
            webBaseUrl: doc.webBaseUrl?.trim() ? doc.webBaseUrl : cellInput.webUrl,
            cellRegion: doc.cellRegion?.trim() ? doc.cellRegion : cellInput.region,
            displayName: doc.displayName?.trim() ? doc.displayName : cellInput.displayName,
          },
          apiBaseUrl,
          opts,
        );
        const resolvedPlane = (resolved.plane ?? 'converge').trim().toLowerCase();
        if (resolvedPlane !== cellInput.plane) {
          throw new Error(
            `Auth discovery plane mismatch for ${apiBaseUrl}: expected "${cellInput.plane}", got "${resolvedPlane}".`,
          );
        }
        if (cellInput.region !== undefined && resolved.cellRegion !== cellInput.region) {
          throw new Error(
            `Auth discovery region mismatch for ${apiBaseUrl}: expected "${cellInput.region}", got "${resolved.cellRegion}".`,
          );
        }
        return resolved;
      }),
    );

    const seenOrigins = new Set<string>();
    const seenPlaneRegions = new Set<string>();
    for (const cell of resolvedCells) {
      if (seenOrigins.has(cell.apiBaseUrl)) {
        throw new Error(`Resolved pairing bundle contains duplicate origin "${cell.apiBaseUrl}".`);
      }
      seenOrigins.add(cell.apiBaseUrl);

      const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
      const normRegion = cell.cellRegion.trim().toLowerCase();
      const key = `${normPlane}\0${normRegion}`;
      if (seenPlaneRegions.has(key)) {
        throw new Error(
          `Resolved pairing bundle contains duplicate plane/region "${normPlane}/${normRegion}".`,
        );
      }
      seenPlaneRegions.add(key);
    }

    const result: DiscoveredPairingBundle = {
      v: 2,
      cells: resolvedCells,
    };
    if (bundle.orgLabel !== undefined) {
      result.orgLabel = bundle.orgLabel;
    }
    return result;
  } catch (err) {
    if (!controller.signal.aborted) {
      controller.abort(err);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
