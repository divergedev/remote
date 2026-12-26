import type {
  AuthDiscoveryDocument,
  CellConfig,
  DiscoveredPairingBundle,
  PairingBundleCell,
  PairingBundlePayload,
  PairingPayload,
  ParsedPairingInput,
} from '../types/cell';

export interface PairingValidationOptions {
  isDev?: boolean;
}

export interface DiscoverBundleOptions extends PairingValidationOptions {
  timeoutMs?: number;
}

export const MAX_PAIRING_BUNDLE_CELLS = 8;
export const MAX_PAIRING_PAYLOAD_CHARS = 8192;
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 10_000;

const MAX_ORG_LABEL_CHARS = 120;
const MAX_DISPLAY_NAME_CHARS = 120;
const MAX_IDENTIFIER_CHARS = 64;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_OR_HEX_HOST_RE = /^(?:0x[0-9a-f]+|\d+)$/i;
const IDENTIFIER_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;

const SENSITIVE_KEY_RE =
  /(secret|token|password|passwd|credential|cookie|session|authorization|apikey|api_key|bearer|privatekey|private_key|clientsecret|client_secret|jwt|passphrase|verifier|pkce|authcode|auth_code|signature|nonce|access_key|accesskey|refresh_key|refreshkey)/i;
const EXACT_SENSITIVE_KEYS = new Set(['key', 'auth', 'pat', 'code', 'pwd', 'pass', 'sid']);
const PROTO_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const V1_ALLOWED_KEYS = new Set(['v', 'plane', 'apiUrl', 'webUrl', 'region', 'displayName']);
const V2_ALLOWED_KEYS = new Set(['v', 'orgLabel', 'cells']);
const V2_CELL_ALLOWED_KEYS = new Set(['plane', 'apiUrl', 'webUrl', 'region', 'displayName']);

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

  const cellRegion = (doc.cellRegion ?? 'default').trim().toLowerCase() || 'default';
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

  return {
    id: apiBaseUrl,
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
  if (isPairingBundle(parsed)) {
    throw new Error('Multi-cell v2 pairing bundles must use discoverPairingBundle().');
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
