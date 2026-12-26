/**
 * Strictly metadata-only types for Candela ConnectRPC JSON endpoints.
 * Prompt and completion bodies are intentionally never requested or modeled.
 */

export type NumericWire = number | string | null | undefined;

export interface CandelaTimeRange {
  start?: string;
  end?: string;
}

export interface CandelaUsageSummaryRequest {
  projectId?: string;
  timeRange?: CandelaTimeRange;
  environment?: string;
}

export interface CandelaUsageSummaryResponse {
  totalTraces?: NumericWire;
  totalSpans?: NumericWire;
  totalLlmCalls?: NumericWire;
  totalInputTokens?: NumericWire;
  totalOutputTokens?: NumericWire;
  totalCostUsd?: NumericWire;
  avgLatencyMs?: NumericWire;
  errorRate?: NumericWire;
  totalCacheReadTokens?: NumericWire;
  totalCacheCreationTokens?: NumericWire;
  totalPromptTokens?: NumericWire;
}

export interface CandelaModelBreakdownRequest {
  projectId?: string;
  timeRange?: CandelaTimeRange;
}

export interface CandelaModelBreakdownEntry {
  model: string;
  provider?: string;
  callCount?: NumericWire;
  inputTokens?: NumericWire;
  outputTokens?: NumericWire;
  costUsd?: NumericWire;
  avgLatencyMs?: NumericWire;
  cacheReadTokens?: NumericWire;
  cacheCreationTokens?: NumericWire;
  promptTokens?: NumericWire;
}

export interface CandelaModelBreakdownResponse {
  models?: CandelaModelBreakdownEntry[];
}

export interface CandelaJobLeaderboardRequest {
  projectId?: string;
  timeRange?: CandelaTimeRange;
  limit?: number;
}

export interface CandelaJobLeaderboardEntry {
  jobId: string;
  callCount?: NumericWire;
  totalTokens?: NumericWire;
  costUsd?: NumericWire;
  avgLatencyMs?: NumericWire;
  topModel?: string;
}

export interface CandelaJobLeaderboardResponse {
  jobs?: CandelaJobLeaderboardEntry[];
}

export interface CandelaListModelCatalogRequest {
  includeDisabled?: boolean;
}

export interface CandelaModelCatalogEntry {
  modelId: string;
  provider?: string;
  displayName?: string;
  inputPerMillion?: NumericWire;
  outputPerMillion?: NumericWire;
  enabled: boolean;
}

export interface CandelaListModelCatalogResponse {
  models?: CandelaModelCatalogEntry[];
  source?: string;
  version?: string;
  adminEditable?: boolean;
}

export interface CandelaUpdateModelCatalogEntryRequest {
  entry: CandelaModelCatalogEntry;
  updateMask: {
    paths: string[];
  };
}

export interface CandelaUpdateModelCatalogEntryResponse {
  entry?: CandelaModelCatalogEntry;
}

export interface CandelaListProjectsRequest {
  pagination?: {
    pageSize?: number;
    pageToken?: string;
  };
}

export interface CandelaProject {
  id: string;
  name?: string;
  description?: string;
}

export interface CandelaListProjectsResponse {
  projects?: CandelaProject[];
}

export interface CandelaBudgetGrant {
  id: string;
  amountUsd?: NumericWire;
  spentUsd?: NumericWire;
  reason?: string;
  expiresAt?: string;
}

export interface CandelaGetMyBudgetRequest {}

export interface CandelaGetMyBudgetResponse {
  totalRemainingUsd?: NumericWire;
  budgetRemainingUsd?: NumericWire;
  grantsRemainingUsd?: NumericWire;
  activeGrants?: CandelaBudgetGrant[];
}
