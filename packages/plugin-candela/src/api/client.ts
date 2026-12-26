import type {
  CandelaGetMyBudgetRequest,
  CandelaGetMyBudgetResponse,
  CandelaJobLeaderboardRequest,
  CandelaJobLeaderboardResponse,
  CandelaListModelCatalogRequest,
  CandelaListModelCatalogResponse,
  CandelaListProjectsRequest,
  CandelaListProjectsResponse,
  CandelaModelBreakdownRequest,
  CandelaModelBreakdownResponse,
  CandelaModelCatalogEntry,
  CandelaUpdateModelCatalogEntryRequest,
  CandelaUpdateModelCatalogEntryResponse,
  CandelaUsageSummaryRequest,
  CandelaUsageSummaryResponse,
  NumericWire,
} from './types';

export const CANDELA_ENDPOINTS = {
  getUsageSummary: '/candela.v1.DashboardService/GetUsageSummary',
  getModelBreakdown: '/candela.v1.DashboardService/GetModelBreakdown',
  getJobLeaderboard: '/candela.v1.DashboardService/GetJobLeaderboard',
  listModelCatalog: '/candela.v1.ModelCatalogService/ListModelCatalog',
  updateModelCatalogEntry: '/candela.v1.ModelCatalogService/UpdateModelCatalogEntry',
  listProjects: '/candela.v1.ProjectService/ListProjects',
  getMyBudget: '/candela.v1.UserService/GetMyBudget',
} as const;

export class CandelaApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'UNKNOWN') {
    super(message);
    this.name = 'CandelaApiError';
    this.status = status;
    this.code = code;
  }
}

export function toFiniteNumber(value: NumericWire): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return 0;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/**
 * Computes prompt-cache hit ratio clamped to [0, 1].
 * Uses promptTokens as denominator when > 0, otherwise falls back to inputTokens + cacheReadTokens.
 */
export function computeCacheHitRatio(
  cacheReadTokens: NumericWire,
  promptTokens: NumericWire,
  inputTokens: NumericWire,
): number {
  const cacheRead = Math.max(0, toFiniteNumber(cacheReadTokens));
  const prompt = toFiniteNumber(promptTokens);
  const input = Math.max(0, toFiniteNumber(inputTokens));
  const denominator = prompt > 0 ? prompt : input + cacheRead;
  if (!Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  const ratio = cacheRead / denominator;
  if (!Number.isFinite(ratio)) {
    return 0;
  }
  return Math.max(0, Math.min(1, ratio));
}

export interface CandelaClientOptions {
  baseUrl: string;
  getToken: () => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

async function parseErrorMessage(res: Response): Promise<{ message: string; code: string }> {
  const fallbackCode =
    res.status === 401 ? 'UNAUTHENTICATED' : res.status === 403 ? 'PERMISSION_DENIED' : 'INTERNAL';
  try {
    const text = await res.text();
    if (!text) {
      return { message: `Candela request failed (HTTP ${res.status}).`, code: fallbackCode };
    }
    const parsed = JSON.parse(text) as { message?: string; code?: string };
    return {
      message: parsed.message?.trim() || `Candela request failed (HTTP ${res.status}).`,
      code: parsed.code?.trim().toUpperCase() || fallbackCode,
    };
  } catch {
    return { message: `Candela request failed (HTTP ${res.status}).`, code: fallbackCode };
  }
}

export interface CandelaClient {
  getUsageSummary(
    req?: CandelaUsageSummaryRequest,
    signal?: AbortSignal,
  ): Promise<CandelaUsageSummaryResponse>;
  getModelBreakdown(
    req?: CandelaModelBreakdownRequest,
    signal?: AbortSignal,
  ): Promise<CandelaModelBreakdownResponse>;
  getJobLeaderboard(
    req?: CandelaJobLeaderboardRequest,
    signal?: AbortSignal,
  ): Promise<CandelaJobLeaderboardResponse>;
  listModelCatalog(
    req?: CandelaListModelCatalogRequest,
    signal?: AbortSignal,
  ): Promise<CandelaListModelCatalogResponse>;
  updateModelCatalogEntry(
    entry: CandelaModelCatalogEntry,
    enabled: boolean,
    signal?: AbortSignal,
  ): Promise<CandelaUpdateModelCatalogEntryResponse>;
  listProjects(
    req?: CandelaListProjectsRequest,
    signal?: AbortSignal,
  ): Promise<CandelaListProjectsResponse>;
  getMyBudget(
    req?: CandelaGetMyBudgetRequest,
    signal?: AbortSignal,
  ): Promise<CandelaGetMyBudgetResponse>;
}

/**
 * Typed ConnectRPC JSON POST client for Candela metadata-only endpoints.
 * Sends credentials: 'omit' and requires an explicit Bearer access token.
 */
export function createCandelaClient(options: CandelaClientOptions): CandelaClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  async function postJson<TReq, TRes>(
    path: string,
    body: TReq,
    signal?: AbortSignal,
  ): Promise<TRes> {
    const token = await options.getToken();
    if (!token) {
      throw new CandelaApiError(
        'UNAUTHENTICATED: No valid access token for Candela.',
        401,
        'UNAUTHENTICATED',
      );
    }

    const res = await fetchFn(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        Authorization: `Bearer ${token}`,
      },
      credentials: 'omit',
      body: JSON.stringify(body ?? {}),
      signal,
    });

    if (!res.ok) {
      const { message, code } = await parseErrorMessage(res);
      throw new CandelaApiError(message, res.status, code);
    }

    const text = await res.text();
    if (!text) {
      return {} as TRes;
    }
    return JSON.parse(text) as TRes;
  }

  return {
    getUsageSummary: (req = {}, signal) =>
      postJson<CandelaUsageSummaryRequest, CandelaUsageSummaryResponse>(
        CANDELA_ENDPOINTS.getUsageSummary,
        req,
        signal,
      ),
    getModelBreakdown: (req = {}, signal) =>
      postJson<CandelaModelBreakdownRequest, CandelaModelBreakdownResponse>(
        CANDELA_ENDPOINTS.getModelBreakdown,
        req,
        signal,
      ),
    getJobLeaderboard: (req = { limit: 20 }, signal) =>
      postJson<CandelaJobLeaderboardRequest, CandelaJobLeaderboardResponse>(
        CANDELA_ENDPOINTS.getJobLeaderboard,
        req,
        signal,
      ),
    listModelCatalog: (req = { includeDisabled: true }, signal) =>
      postJson<CandelaListModelCatalogRequest, CandelaListModelCatalogResponse>(
        CANDELA_ENDPOINTS.listModelCatalog,
        req,
        signal,
      ),
    updateModelCatalogEntry: (entry, enabled, signal) =>
      postJson<CandelaUpdateModelCatalogEntryRequest, CandelaUpdateModelCatalogEntryResponse>(
        CANDELA_ENDPOINTS.updateModelCatalogEntry,
        {
          entry: { ...entry, enabled },
          updateMask: { paths: ['enabled'] },
        },
        signal,
      ),
    listProjects: (req = {}, signal) =>
      postJson<CandelaListProjectsRequest, CandelaListProjectsResponse>(
        CANDELA_ENDPOINTS.listProjects,
        req,
        signal,
      ),
    getMyBudget: (req = {}, signal) =>
      postJson<CandelaGetMyBudgetRequest, CandelaGetMyBudgetResponse>(
        CANDELA_ENDPOINTS.getMyBudget,
        req,
        signal,
      ),
  };
}
