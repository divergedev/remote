import { Platform } from 'react-native';
import {
  authAdapter,
  PLUGIN_SEGMENT_RE,
  sanitizeDisplayText,
  type CellConfig,
  type ModuleContextScope,
} from '@divergedev/remote-core';
import {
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
  type SlotContext,
  type ViewResponse,
} from './types';

export const CORE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const JSON_CT_RE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;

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
 * On Web, routes exclusively through the same-origin BFF proxy (`cell.webApiPath`).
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
    if (!path || !path.startsWith('/ext/')) {
      throw new ModuleApiError(0, {
        code: 'PERMISSION_DENIED',
        message: 'This module does not expose a Web /ext/ proxy route.',
      });
    }
    const base = webOrigin || (typeof window !== 'undefined' ? window.location.origin : '');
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
  if (ctx.state) {
    out.state = ctx.state;
  }
  if (ctx.repoPath && scopes.has('repo_path')) {
    out.repoPath = ctx.repoPath;
  }
  if (ctx.branch && scopes.has('branch')) {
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
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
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
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: isWeb ? 'include' : 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw new ModuleApiError(504, {
        code: 'INTERNAL',
        message: 'Module request timed out.',
      });
    }
    throw new ModuleApiError(0, {
      code: 'INTERNAL',
      message: err instanceof Error ? err.message : 'Network error calling module.',
    });
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', abortFromCaller);
  }

  const text = await readBoundedText(res, MAX_MODULE_RESPONSE_BYTES);
  const ct = (res.headers?.get?.('content-type') ?? '').trim();
  if (ct && !JSON_CT_RE.test(ct)) {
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
  slot: string,
  context: SlotContext,
  opts?: ModuleFetchOptions,
): Promise<ViewResponse> {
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

export async function invokeModuleAction(
  cell: CellConfig,
  req: Omit<ActionRequest, 'client'>,
  opts?: ModuleFetchOptions,
): Promise<ActionResponse> {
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
