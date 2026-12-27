import { Platform } from 'react-native';
import {
  authAdapter,
  checkTextForSensitiveData,
  DEMO_MODULE_URL,
  isValidWebApiPath,
  PLUGIN_SEGMENT_RE,
  sanitizeDisplayText,
  useSessionStore,
  type CellConfig,
  type ModuleContextScope,
} from '@divergedev/remote-core';
import {
  getDemoManifest,
  getDemoScreen,
  getDemoSlot,
  invokeDemoAction,
} from './demo-module';
import {
  ALLOWED_SLOT_STATES,
  MAX_MODULE_RESPONSE_BYTES,
  MODULE_CONTRACT_VERSION,
  REMOTE_CLIENT_VERSION,
  SUPPORTED_BLOCK_TYPES,
  type ActionRequest,
  type ActionResponse,
  type ClientInfo,
  type ManifestResponse,
  type ModuleErrorBody,
  type ModulePlatform,
  type ModuleSlotName,
  type SlotContext,
  type SlotRunState,
  type ViewResponse,
} from './types';

export const CORE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const JSON_CT_RE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const SLOT_STATE_SET = new Set<string>(ALLOWED_SLOT_STATES);

export class ModuleApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string>;
  readonly minRemoteVersion?: string;

  constructor(status: number, body: ModuleErrorBody) {
    super(sanitizeDisplayText(body.message || body.code || 'Module request failed.'));
    this.name = 'ModuleApiError';
    this.status = status;
    this.code = body.code || 'INTERNAL';
    this.fieldErrors = body.fieldErrors;
    this.minRemoteVersion = body.minRemoteVersion;
  }
}

export function currentModulePlatform(): ModulePlatform {
  if (Platform.OS === 'ios') {
    return 'ios';
  }
  if (Platform.OS === 'android') {
    return 'android';
  }
  return 'web';
}

export function defaultClientInfo(): ClientInfo {
  return {
    remoteVersion: REMOTE_CLIENT_VERSION,
    platform: currentModulePlatform(),
    blockTypes: [...SUPPORTED_BLOCK_TYPES],
  };
}

/**
 * Resolves the endpoint URL for a module action.
 * On Web, routes exclusively through the same-origin BFF proxy (`cell.webApiPath`),
 * strictly validated against WEB_API_PATH_RE.
 * On Native, calls `cell.apiBaseUrl` directly with a module-scoped Bearer token.
 */
export function resolveModuleEndpointUrl(
  cell: CellConfig,
  endpoint: 'manifest' | 'slot' | 'screen' | 'action',
  isWeb: boolean = Platform.OS === 'web',
  webOrigin?: string,
): string {
  const suffix = `/v1alpha1/${endpoint}`;
  if (isWeb) {
    const path = (cell.webApiPath ?? '').trim().replace(/\/+$/, '');
    if (!path || !isValidWebApiPath(path)) {
      throw new ModuleApiError(0, {
        code: 'PERMISSION_DENIED',
        message: 'This module does not expose a valid Web /ext/ proxy route.',
      });
    }
    const base =
      webOrigin || (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
    return `${base}${path}${suffix}`;
  }
  return `${cell.apiBaseUrl.replace(/\/+$/, '')}${suffix}`;
}

/**
 * Validates that a module-provided external link origin is strictly HTTPS and present
 * on the module's allowlist (never arbitrary schemes or credentials).
 */
export function isAllowedModuleExternalUrl(rawUrl: string, allowedOrigins?: string[]): boolean {
  if (!allowedOrigins || allowedOrigins.length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return false;
  }
  return allowedOrigins.some((o) => {
    try {
      const ao = new URL(o);
      return ao.protocol === 'https:' && ao.origin.toLowerCase() === parsed.origin.toLowerCase();
    } catch {
      return false;
    }
  });
}

/**
 * Filters SlotContext by module contextScopes, enforces the closed state enum,
 * and DLP-scrubs repoPath/branch before leaving the device.
 */
export function scopeSlotContext(
  ctx: SlotContext,
  allowedScopes?: ModuleContextScope[],
): SlotContext {
  const scopes = new Set<ModuleContextScope>(allowedScopes ?? []);
  const out: SlotContext = {
    cellRegion: ctx.cellRegion,
  };
  if (ctx.runId) {
    out.runId = ctx.runId;
  }
  if (ctx.missionId) {
    out.missionId = ctx.missionId;
  }
  if (ctx.state && SLOT_STATE_SET.has(ctx.state)) {
    out.state = ctx.state as SlotRunState;
  }
  if (ctx.repoPath && scopes.has('repo_path') && checkTextForSensitiveData(ctx.repoPath).length === 0) {
    out.repoPath = ctx.repoPath;
  }
  if (ctx.branch && scopes.has('branch') && checkTextForSensitiveData(ctx.branch).length === 0) {
    out.branch = ctx.branch;
  }
  return out;
}

export function isValidModuleScreenId(screenId: string): boolean {
  return PLUGIN_SEGMENT_RE.test(screenId.trim());
}

export function isValidCoreTargetId(id: string): boolean {
  return CORE_ID_RE.test(id.trim());
}

export function generateIdempotencyKey(): string {
  const c = globalThis.crypto as {
    randomUUID?: () => string;
    getRandomValues?: (arr: Uint8Array) => Uint8Array;
  } | undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new ModuleApiError(0, {
    code: 'INTERNAL',
    message: 'Cryptographic RNG unavailable to mint idempotency key.',
  });
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const contentLength = res.headers?.get?.('content-length');
  if (contentLength) {
    const parsedLen = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new ModuleApiError(502, {
        code: 'INVALID_ARGUMENT',
        message: 'Module response exceeds 64 KiB limit.',
      });
    }
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new ModuleApiError(502, {
              code: 'INVALID_ARGUMENT',
              message: 'Module response exceeds 64 KiB limit.',
            });
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
  }
  const text = await res.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ModuleApiError(502, {
      code: 'INVALID_ARGUMENT',
      message: 'Module response exceeds 64 KiB limit.',
    });
  }
  return text;
}

export interface ModuleFetchOptions {
  isWeb?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

async function postModuleJson<T>(
  cell: CellConfig,
  endpoint: 'manifest' | 'slot' | 'screen' | 'action',
  body: unknown,
  opts: ModuleFetchOptions = {},
): Promise<T> {
  const isWeb = opts.isWeb ?? Platform.OS === 'web';
  const url = resolveModuleEndpointUrl(cell, endpoint, isWeb);
  const fetchFn = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? (endpoint === 'slot' ? 3_000 : 10_000);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
  };
  if (!isWeb) {
    const token = await authAdapter.getValidAccessToken(cell);
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) {
      controller.abort();
    } else {
      opts.signal.addEventListener('abort', abortFromCaller, { once: true });
    }
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let text: string;
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: isWeb ? 'same-origin' : 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    // Keep AbortController timer active across full streamed body read to block slow-drip DoS.
    const abortRace = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) {
        reject(new Error('AbortError'));
        return;
      }
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error('AbortError')),
        { once: true },
      );
    });
    text = await Promise.race([readBoundedText(res, MAX_MODULE_RESPONSE_BYTES), abortRace]);
  } catch (err) {
    if (timedOut || (err as { name?: string })?.name === 'AbortError' || (err as Error)?.message === 'AbortError') {
      throw new ModuleApiError(504, {
        code: 'INTERNAL',
        message: 'Module request timed out.',
      });
    }
    if (err instanceof ModuleApiError) {
      throw err;
    }
    throw new ModuleApiError(0, {
      code: 'INTERNAL',
      message: err instanceof Error ? err.message : 'Network error calling module.',
    });
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', abortFromCaller);
  }

  const ct = (res.headers?.get?.('content-type') ?? '').trim();
  if (!ct || !JSON_CT_RE.test(ct)) {
    throw new ModuleApiError(res.status || 502, {
      code: 'INVALID_ARGUMENT',
      message: 'Module returned non-JSON Content-Type.',
    });
  }

  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new ModuleApiError(res.status || 502, {
      code: 'INVALID_ARGUMENT',
      message: 'Module returned malformed JSON.',
    });
  }

  if (!res.ok) {
    const errBody =
      parsed && typeof parsed === 'object'
        ? (parsed as ModuleErrorBody)
        : { code: 'INTERNAL', message: `Module returned HTTP ${res.status}.` };
    throw new ModuleApiError(res.status, errBody);
  }

  return parsed as T;
}

export async function fetchModuleManifest(
  cell: CellConfig,
  opts?: ModuleFetchOptions,
): Promise<ManifestResponse> {
  if (useSessionStore.getState().demoMode && cell.apiBaseUrl === DEMO_MODULE_URL) {
    return getDemoManifest();
  }
  const manifest = await postModuleJson<ManifestResponse>(
    cell,
    'manifest',
    { client: defaultClientInfo() },
    opts,
  );
  if (manifest.contractVersion !== MODULE_CONTRACT_VERSION) {
    throw new ModuleApiError(426, {
      code: 'UPGRADE_REQUIRED',
      message: `Unsupported module contract version "${manifest.contractVersion}".`,
    });
  }
  return {
    ...manifest,
    displayName: sanitizeDisplayText(manifest.displayName),
    description: manifest.description ? sanitizeDisplayText(manifest.description) : undefined,
    ownerTeam: sanitizeDisplayText(manifest.ownerTeam),
    migrationMessage: manifest.migrationMessage
      ? sanitizeDisplayText(manifest.migrationMessage)
      : undefined,
  };
}

export async function fetchModuleSlot(
  cell: CellConfig,
  slot: ModuleSlotName,
  context: SlotContext,
  opts?: ModuleFetchOptions,
): Promise<ViewResponse> {
  if (useSessionStore.getState().demoMode && cell.apiBaseUrl === DEMO_MODULE_URL) {
    return getDemoSlot(context.runId);
  }
  return postModuleJson<ViewResponse>(
    cell,
    'slot',
    {
      slot,
      context: scopeSlotContext(context, cell.contextScopes),
      client: defaultClientInfo(),
    },
    opts,
  );
}

export async function fetchModuleScreen(
  cell: CellConfig,
  screenId: string,
  params?: Record<string, string>,
  opts?: ModuleFetchOptions,
): Promise<ViewResponse> {
  if (useSessionStore.getState().demoMode && cell.apiBaseUrl === DEMO_MODULE_URL) {
    return getDemoScreen(screenId, params);
  }
  if (!isValidModuleScreenId(screenId)) {
    throw new ModuleApiError(400, {
      code: 'INVALID_ARGUMENT',
      message: `Invalid screenId "${screenId}".`,
    });
  }
  return postModuleJson<ViewResponse>(
    cell,
    'screen',
    {
      screenId,
      params,
      client: defaultClientInfo(),
    },
    opts,
  );
}

export type OpenCoreCellSwitchResult =
  | { status: 'same'; targetCell: CellConfig }
  | { status: 'switch'; targetCell: CellConfig }
  | { status: 'confirm_prod'; targetCell: CellConfig }
  | { status: 'blocked'; reason: string };

const PROD_CELL_RE = /(?:^|[^a-z])prod(?:uction)?(?:[^a-z]|$)/i;

function isProdCell(cell: CellConfig | null | undefined): boolean {
  if (!cell) return false;
  return PROD_CELL_RE.test(`${cell.cellId ?? cell.id ?? ''} ${cell.displayName} ${cell.apiBaseUrl}`);
}

export function resolveOpenCoreCellSwitch(
  mod: CellConfig,
  targetCellId: string,
  pairedCells: CellConfig[],
  activeCellUrl: string | null,
): OpenCoreCellSwitchResult {
  const wanted = targetCellId.trim().toLowerCase();
  const targetCell = pairedCells.find(
    (c) =>
      (c.plane ?? 'converge').trim().toLowerCase() !== 'module' &&
      (c.cellId ?? c.id).trim().toLowerCase() === wanted,
  );
  if (!targetCell) {
    return { status: 'blocked', reason: 'Target cell is not paired.' };
  }
  const modOrg = (mod.orgId ?? 'default').trim().toLowerCase() || 'default';
  const targetOrg = (targetCell.orgId ?? 'default').trim().toLowerCase() || 'default';
  if (modOrg !== targetOrg) {
    return { status: 'blocked', reason: 'Module is not authorized to switch to this cell.' };
  }
  if (Array.isArray(mod.boundCellIds) && mod.boundCellIds.length > 0) {
    if (!mod.boundCellIds.some((id) => id.trim().toLowerCase() === wanted)) {
      return { status: 'blocked', reason: 'Module is not authorized to switch to this cell.' };
    }
  } else if (mod.cellRegion.trim().toLowerCase() !== targetCell.cellRegion.trim().toLowerCase()) {
    return { status: 'blocked', reason: 'Module is not authorized to switch to this cell.' };
  }
  if (targetCell.apiBaseUrl === activeCellUrl) {
    return { status: 'same', targetCell };
  }
  const activeCell = activeCellUrl
    ? pairedCells.find((c) => c.apiBaseUrl === activeCellUrl) ?? null
    : null;
  if (isProdCell(targetCell) && !isProdCell(activeCell)) {
    return { status: 'confirm_prod', targetCell };
  }
  return { status: 'switch', targetCell };
}

export async function invokeModuleAction(
  cell: CellConfig,
  req: Omit<ActionRequest, 'client'>,
  opts?: ModuleFetchOptions,
): Promise<ActionResponse> {
  if (useSessionStore.getState().demoMode && cell.apiBaseUrl === DEMO_MODULE_URL) {
    return invokeDemoAction(req);
  }
  return postModuleJson<ActionResponse>(
    cell,
    'action',
    {
      ...req,
      client: defaultClientInfo(),
    },
    opts,
  );
}
