import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { create } from '@bufbuild/protobuf';
import { createClient, type Client } from '@connectrpc/connect';
import type { Timestamp } from '@bufbuild/protobuf/wkt';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  assertNoSensitiveData,
  createConvergeTransport,
  decodeAllowedAttachmentBytes,
  parseConvergeError,
  type CellConfig,
  type ConfirmationUrlOptions,
} from '@divergedev/remote-core';
import {
  AutonomyTier,
  Priority,
  RepoTaskSpecSchema,
  WorkOrderKind,
  WorkOrderSchema,
} from '../gen/converge/v1/converge_pb';
import {
  MissionLane,
  MissionTemplateSchema,
  type MissionMessage,
  type MissionSummary,
} from '../gen/converge/v1/mission_pb';
import { ConvergeService } from '../gen/converge/v1/service_pb';
import {
  AutonomyAction,
  type RunArtifact,
  type RunEvent,
} from '../gen/converge/v1/studio_pb';
import { useSessionStore } from '@divergedev/remote-core';

export const MOBILE_INITIAL_DIFF_MAX_BYTES = 64 * 1024;

export function formatTimestamp(ts?: Timestamp): string {
  if (!ts) {
    return '—';
  }
  const ms = Number(ts.seconds) * 1000 + Math.floor(ts.nanos / 1_000_000);
  if (!Number.isFinite(ms) || ms <= 0) {
    return '—';
  }
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

function confirmationOptsForCell(cell: CellConfig | null | undefined): ConfirmationUrlOptions {
  const webOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined;
  return {
    allowedOrigin: cell?.webBaseUrl || webOrigin,
    plane: 'converge',
    allowInsecureLoopback: typeof window !== 'undefined' && window.location?.protocol === 'http:',
  };
}

export function useConvergeClient(): Client<typeof ConvergeService> | null {
  const cell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const demoMode = useSessionStore((s) => s.demoMode);
  const setLastError = useSessionStore((s) => s.setLastError);

  return useMemo(() => {
    if (demoMode) {
      return null;
    }
    if (Platform.OS !== 'web' && !cell) {
      return null;
    }
    const confirmOpts = confirmationOptsForCell(cell);
    const transport = createConvergeTransport(cell, {
      onUnauthorized: () => {
        setLastError({
          ...parseConvergeError(new Error('UNAUTHENTICATED: Your session has expired.'), confirmOpts),
          cellUrl: cell?.apiBaseUrl,
          plane: 'converge',
        });
      },
      onRedirectBlocked: () => {
        setLastError({
          ...parseConvergeError(
            new Error('REDIRECT_BLOCKED: Unexpected redirect from API endpoint.'),
            confirmOpts,
          ),
          cellUrl: cell?.apiBaseUrl,
          plane: 'converge',
        });
      },
    });
    return createClient(ConvergeService, transport);
  }, [cell, demoMode, setLastError]);
}

function useCellQueryKeyPrefix(): [string, number] {
  const convergeCellUrl = useSessionStore(
    (s) => s.getActiveCellForPlane('converge')?.apiBaseUrl ?? 'same-origin',
  );
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  return [convergeCellUrl, sessionEpoch];
}

export function useCallerIdentity() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  const setPrincipalId = useSessionStore((s) => s.setPrincipalId);
  const setLastError = useSessionStore((s) => s.setLastError);
  const clearErrorForKey = useSessionStore((s) => s.clearErrorForKey);

  return useQuery({
    queryKey: ['identity', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const expectedCellUrl =
        useSessionStore.getState().getActiveCellForPlane('converge')?.apiBaseUrl ?? null;
      const expectedEpoch = useSessionStore.getState().sessionEpoch;
      try {
        const res = await client!.getCallerIdentity({});
        const cur = useSessionStore.getState();
        const curConvergeUrl = cur.getActiveCellForPlane('converge')?.apiBaseUrl ?? null;
        if (curConvergeUrl === expectedCellUrl && cur.sessionEpoch === expectedEpoch) {
          setPrincipalId(res.identity?.id ?? null, expectedCellUrl, expectedEpoch);
          clearErrorForKey(curConvergeUrl ?? 'converge');
        }
        return res.identity ?? null;
      } catch (err) {
        const cur = useSessionStore.getState();
        const curConvergeUrl = cur.getActiveCellForPlane('converge')?.apiBaseUrl ?? null;
        if (curConvergeUrl === expectedCellUrl && cur.sessionEpoch === expectedEpoch) {
          setLastError({
            ...parseConvergeError(err, confirmationOptsForCell(cur.getActiveCellForPlane('converge'))),
            cellUrl: expectedCellUrl ?? undefined,
            plane: 'converge',
          });
        }
        throw err;
      }
    },
  });
}

export type ActionInboxFilter = 'all' | 'escalated' | 'approvals' | 'paused' | 'external';

export interface ActionInboxQueryOptions {
  limit?: number;
  filter?: ActionInboxFilter;
}

export function useActionInbox(limitOrOptions: number | ActionInboxQueryOptions = 50) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  const limit = typeof limitOrOptions === 'number' ? limitOrOptions : limitOrOptions.limit ?? 50;
  const filter: ActionInboxFilter =
    typeof limitOrOptions === 'number' ? 'all' : limitOrOptions.filter ?? 'all';

  const query = useInfiniteQuery({
    queryKey: ['inbox', ...prefix, filter, limit],
    enabled: Boolean(client),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      return client!.listActionInbox({
        limit,
        pageToken: pageParam,
        filter: filter === 'all' ? '' : filter,
      });
    },
    getNextPageParam: (lastPage) => (lastPage.nextPageToken ? lastPage.nextPageToken : undefined),
  });

  const pages = query.data?.pages ?? [];
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: (typeof pages)[number]['items'] = [];
    for (const page of pages) {
      for (const item of page.items) {
        const wfId = item.run?.workflowId;
        if (wfId) {
          if (seen.has(wfId)) {
            continue;
          }
          seen.add(wfId);
        }
        out.push(item);
      }
    }
    return out;
  }, [pages]);

  const firstPage = pages[0];
  const lastPage = pages.length > 0 ? pages[pages.length - 1] : undefined;
  const summary = lastPage?.summary ?? firstPage?.summary ?? null;
  const rawTotal = lastPage?.totalCount ?? firstPage?.totalCount ?? 0;
  const totalCount = summary ? rawTotal : rawTotal > 0 ? rawTotal : items.length;

  return {
    ...query,
    items,
    totalCount,
    summary,
  };
}

export function useMissions(pageSize = 50) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['missions', ...prefix, pageSize],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.listMissions({ pageSize });
      return res.missions;
    },
  });
}

export function useTemplates() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['templates', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.listTemplates({});
      return res.templates;
    },
  });
}

export function useMissionDetail(missionId: string) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['mission', ...prefix, missionId],
    enabled: Boolean(client && missionId),
    queryFn: async () => {
      const res = await client!.getMissionDetail({ missionId });
      return res.detail ?? null;
    },
  });
}

export function useRuns(pageSize = 50) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['runs', ...prefix, pageSize],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.listRuns({ pageSize });
      return res.runs;
    },
  });
}

export function useRunDetail(workflowId: string) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['run', ...prefix, workflowId],
    enabled: Boolean(client && workflowId),
    queryFn: async () => {
      const res = await client!.getRunDetail({ workflowId });
      return res.detail ?? null;
    },
  });
}

export function useRunDiff(workflowId: string, loadFull = false) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  const maxBytes = loadFull || Platform.OS === 'web' ? 0 : MOBILE_INITIAL_DIFF_MAX_BYTES;

  return useQuery({
    queryKey: ['runDiff', ...prefix, workflowId, maxBytes],
    enabled: Boolean(client && workflowId),
    queryFn: async () => {
      const res = await client!.getRunDiff({ workflowId, maxBytes });
      return res.diff ?? null;
    },
  });
}

export function useFactorySummary() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['factorySummary', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.getFactorySummary({});
      return res.summary ?? null;
    },
  });
}

export function useControlFlags() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['controlFlags', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.getControlFlags({});
      return res.flags ?? null;
    },
  });
}

export function useLeases() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['leases', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.listLeases({});
      return res.leases;
    },
  });
}

export function useCatalogRepos(query = '', options?: { enabled?: boolean }) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['catalogRepos', ...prefix, query],
    enabled: Boolean(client) && (options?.enabled ?? true),
    queryFn: async () => {
      const res = await client!.listCatalogRepos({ query });
      return res.repos;
    },
  });
}

export function useWorkOrderOptions() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['workOrderOptions', ...prefix],
    enabled: Boolean(client),
    queryFn: () => client!.getWorkOrderOptions({}),
  });
}

export function useConnectedOAuth() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['connectedOAuth', ...prefix],
    enabled: Boolean(client),
    queryFn: async () => {
      const res = await client!.listConnectedOAuth({});
      return {
        accounts: res.accounts,
        availableConnectors: res.availableConnectors,
        dataRegion: res.dataRegion,
      };
    },
  });
}

function useReportMutationError() {
  const cell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const cellUrl = cell?.apiBaseUrl;
  const setLastError = useSessionStore((s) => s.setLastError);
  return (err: unknown) =>
    setLastError({ ...parseConvergeError(err, confirmationOptsForCell(cell)), cellUrl, plane: 'converge' });
}

export function useSetControlFlags() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { paused: boolean; autoMergePaused: boolean; reason: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.setControlFlags(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['controlFlags'] });
      void qc.invalidateQueries({ queryKey: ['factorySummary'] });
    },
    onError,
  });
}

export function useResetCanaryCircuit() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (reason: string) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.resetCanaryCircuit({ reason });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['factorySummary'] });
    },
    onError,
  });
}

export function useVerifyAuditChain() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { date: string; maxRecords?: number }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.verifyAuditChain({ date: input.date, maxRecords: input.maxRecords ?? 100 });
    },
    onError,
  });
}

export function useExplainAuthz() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      action: string;
      resourceId?: string;
      team?: string;
      tenantId?: string;
      dataRegion?: string;
      repoPath?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.explainAuthz(input);
    },
    onError,
  });
}

export function useStartOAuthConnect() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { connector: string; returnPath: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.startOAuthConnect({
        connector: input.connector,
        returnPath: input.returnPath,
      });
    },
    onError,
  });
}

export function useRevokeConnectedOAuth() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (connector: string) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.revokeConnectedOAuth({ connector });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['connectedOAuth'] });
      void qc.invalidateQueries({ queryKey: ['callerIdentity'] });
    },
    onError,
  });
}

export function generateWorkOrderRunId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) {
    return `run-${randomUuid}`;
  }
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface SubmitWorkOrderInput {
  runId?: string;
  repoPath: string;
  team: string;
  tenantId: string;
  dataRegion: string;
  tier: AutonomyTier;
  priority: Priority;
  intentSummary: string;
  sourceRef: string;
  command: string;
  codemodOnly: boolean;
  allowAutoMerge: boolean;
  driver: string;
  model: string;
  budgetCentsUsd: number;
}

export function useSubmitWorkOrder() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: SubmitWorkOrderInput) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        runId: input.runId,
        intentSummary: input.intentSummary,
        sourceRef: input.sourceRef,
        command: input.command,
        repoPath: input.repoPath,
      });
      const runId = input.runId?.trim() || generateWorkOrderRunId();
      return client.submitWorkOrder({
        spec: {
          case: 'task',
          value: create(RepoTaskSpecSchema, {
            repoPath: input.repoPath,
            effectiveTier: input.tier,
            codemodOnly: input.codemodOnly,
            command: input.command,
            model: input.model,
            order: create(WorkOrderSchema, {
              runId,
              kind: WorkOrderKind.TICKET,
              tier: input.tier,
              priority: input.priority,
              team: input.team,
              tenantId: input.tenantId,
              dataRegion: input.dataRegion,
              targetRepos: [input.repoPath],
              intentSummary: input.intentSummary,
              sourceRef: input.sourceRef,
              allowAutoMerge: input.allowAutoMerge,
              driver: input.driver,
              budgetCentsUsd: input.budgetCentsUsd,
            }),
          }),
        },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['runs'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      void qc.invalidateQueries({ queryKey: ['factorySummary'] });
    },
    onError,
  });
}

export function useAbortTask() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { workflowId: string; reason: string; actor?: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ reason: input.reason });
      return client.abortTask(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function useRedactMissionContent() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { targetId: string; reason: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.redactMissionContent(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
      void qc.invalidateQueries({ queryKey: ['mission'] });
      void qc.invalidateQueries({ queryKey: ['missions'] });
    },
    onError,
  });
}

export function useCommentOnChange() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      workflowId: string;
      filePath: string;
      line: number;
      body: string;
      expectedHeadSha: string;
      requestChanges: boolean;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ filePath: input.filePath, body: input.body });
      return client.commentOnChange(input);
    },
    onError,
  });
}

export const RUN_ARTIFACT_STALE_TIME_MS = Number.POSITIVE_INFINITY;
export const RUN_ARTIFACT_GC_TIME_MS = 30_000;
export const MAX_DECODED_ARTIFACT_FRAMES = 8;

export interface ArtifactFrameLru {
  touch(key: string): string[];
  delete(key: string): boolean;
  clear(): string[];
  readonly size: number;
  keys(): string[];
}

/**
 * Memory-only LRU tracker for decoded run artifact frames (zero device/browser storage).
 * Caps retained frames at `maxFrames` (default 8) and returns evicted keys.
 */
export function createArtifactFrameLru(
  maxFrames: number = MAX_DECODED_ARTIFACT_FRAMES,
): ArtifactFrameLru {
  const cap = Math.max(1, Math.floor(maxFrames));
  const keys = new Set<string>();
  return {
    touch(key: string) {
      if (keys.has(key)) {
        keys.delete(key);
      }
      keys.add(key);
      const evicted: string[] = [];
      while (keys.size > cap) {
        const oldest = keys.values().next().value;
        if (oldest === undefined) {
          break;
        }
        keys.delete(oldest);
        evicted.push(oldest);
      }
      return evicted;
    },
    delete(key: string) {
      return keys.delete(key);
    },
    clear() {
      const removed = Array.from(keys);
      keys.clear();
      return removed;
    },
    get size() {
      return keys.size;
    },
    keys() {
      return Array.from(keys);
    },
  };
}

interface WorkflowArtifactScope {
  lru: ArtifactFrameLru;
  refCount: number;
  active: boolean;
}

const artifactScopeRegistry = new WeakMap<QueryClient, Map<string, WorkflowArtifactScope>>();

function getOrCreateArtifactScope(
  qc: QueryClient,
  scopeKey: string,
): WorkflowArtifactScope {
  let byWorkflow = artifactScopeRegistry.get(qc);
  if (!byWorkflow) {
    byWorkflow = new Map();
    artifactScopeRegistry.set(qc, byWorkflow);
  }
  let scope = byWorkflow.get(scopeKey);
  if (!scope) {
    scope = { lru: createArtifactFrameLru(MAX_DECODED_ARTIFACT_FRAMES), refCount: 0, active: true };
    byWorkflow.set(scopeKey, scope);
  }
  return scope;
}

function getArtifactScope(
  qc: QueryClient,
  scopeKey: string,
): WorkflowArtifactScope | undefined {
  return artifactScopeRegistry.get(qc)?.get(scopeKey);
}

function touchAndEvictArtifactFrame(
  qc: QueryClient,
  cellUrl: string,
  sessionEpoch: number,
  workflowId: string,
  artifactId: string,
): void {
  const scopeKey = `${cellUrl}\0${sessionEpoch}\0${workflowId}`;
  const scope = getOrCreateArtifactScope(qc, scopeKey);
  const evicted = scope.lru.touch(artifactId);
  for (const oldId of evicted) {
    qc.removeQueries({
      queryKey: ['runArtifact', cellUrl, sessionEpoch, workflowId, oldId],
      exact: true,
    });
  }
}

export function useFetchRunArtifact() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    gcTime: RUN_ARTIFACT_GC_TIME_MS,
    retry: 0,
    mutationFn: async (input: { workflowId: string; artifactId: string }): Promise<RunArtifact> => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      const res = await client.getRunArtifact(input);
      if (!res.artifact) {
        throw new Error('Artifact payload was empty.');
      }
      return res.artifact;
    },
    onError,
  });
}

/**
 * RAM-bounded lazy query for a single run artifact frame:
 * - `staleTime: Infinity` (immutable content-addressed frame bytes)
 * - `gcTime: 30_000` (overrides global 5m cache retention)
 * - `retry: 0` (never auto-retry binary payload fetches)
 * - Shared per-workflow LRU retaining at most 8 decoded frames
 * - Explicit `queryClient.removeQueries({ queryKey: ['runArtifact', ...prefix, workflowId] })` on unmount
 */
export function useRunArtifact(workflowId: string, artifactId: string, enabled = true) {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const [cellUrl, sessionEpoch] = useCellQueryKeyPrefix();
  const trimmedId = artifactId.trim();
  const scopeKey = `${cellUrl}\0${sessionEpoch}\0${workflowId}`;
  const queryKey = ['runArtifact', cellUrl, sessionEpoch, workflowId, trimmedId] as const;

  useEffect(() => {
    if (!workflowId) {
      return;
    }
    const scope = getOrCreateArtifactScope(qc, scopeKey);
    scope.refCount += 1;
    scope.active = true;
    return () => {
      const current = getArtifactScope(qc, scopeKey);
      if (!current) {
        return;
      }
      current.refCount -= 1;
      if (current.refCount <= 0) {
        current.active = false;
        current.lru.clear();
        artifactScopeRegistry.get(qc)?.delete(scopeKey);
        qc.removeQueries({ queryKey: ['runArtifact', cellUrl, sessionEpoch, workflowId] });
      }
    };
  }, [qc, cellUrl, sessionEpoch, workflowId, scopeKey]);

  const query = useQuery({
    queryKey,
    enabled: Boolean(client && enabled && workflowId && trimmedId),
    staleTime: RUN_ARTIFACT_STALE_TIME_MS,
    gcTime: RUN_ARTIFACT_GC_TIME_MS,
    retry: 0,
    queryFn: async ({ signal }): Promise<RunArtifact> => {
      const res = await client!.getRunArtifact(
        { workflowId, artifactId: trimmedId },
        { signal },
      );
      if (!res.artifact) {
        throw new Error('Artifact payload was empty.');
      }
      const activeScope = getArtifactScope(qc, scopeKey);
      if (signal.aborted || (activeScope && !activeScope.active)) {
        queueMicrotask(() => qc.removeQueries({ queryKey, exact: true }));
        throw new Error('Artifact request cancelled.');
      }
      touchAndEvictArtifactFrame(qc, cellUrl, sessionEpoch, workflowId, trimmedId);
      return res.artifact;
    },
  });

  useEffect(() => {
    if (enabled && workflowId && trimmedId && query.data) {
      touchAndEvictArtifactFrame(qc, cellUrl, sessionEpoch, workflowId, trimmedId);
    }
  }, [qc, cellUrl, sessionEpoch, workflowId, trimmedId, enabled, query.data]);

  return query;
}

/**
 * Best-effort lazy loader for optional Playwright DOM-map sidecar JSON.
 * Shares the `['runArtifact', ...prefix, workflowId]` cleanup key and 30s GC bound
 * without consuming one of the 8 decoded raster frame LRU slots.
 */
export function useRunArtifactSidecar(
  workflowId: string,
  previewArtifactId: string,
  enabled = true,
) {
  const client = useConvergeClient();
  const [cellUrl, sessionEpoch] = useCellQueryKeyPrefix();
  const trimmedPreviewId = previewArtifactId.trim();
  const sidecarId = trimmedPreviewId ? `${trimmedPreviewId}.dom-map.json` : '';

  return useQuery({
    queryKey: ['runArtifact', cellUrl, sessionEpoch, workflowId, sidecarId],
    enabled: Boolean(client && enabled && workflowId && sidecarId),
    staleTime: RUN_ARTIFACT_STALE_TIME_MS,
    gcTime: RUN_ARTIFACT_GC_TIME_MS,
    retry: 0,
    queryFn: async ({ signal }): Promise<RunArtifact | null> => {
      try {
        const res = await client!.getRunArtifact(
          { workflowId, artifactId: sidecarId },
          { signal },
        );
        if (res.artifact && res.artifact.contentType.toLowerCase().includes('json')) {
          return res.artifact;
        }
        return null;
      } catch {
        return null;
      }
    },
  });
}

export function useProposeFactoryRule() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      title: string;
      category: string;
      targetRepo: string;
      ruleMarkdown: string;
      rationale: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        title: input.title,
        category: input.category,
        targetRepo: input.targetRepo,
        ruleMarkdown: input.ruleMarkdown,
        rationale: input.rationale,
      });
      return client.proposeFactoryRule(input);
    },
    onError,
  });
}

export function useEscalateRun() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      workflowId: string;
      targetRungId: string;
      budgetTopUpCentsUsd: number;
      reason: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ reason: input.reason });
      return client.escalateRun(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['runs'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      void qc.invalidateQueries({ queryKey: ['factorySummary'] });
    },
    onError,
  });
}

export function useCreateMission() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      title: string;
      initialPrompt: string;
      targetRepos: string[];
      team?: string;
      lane?: MissionLane;
      tier?: AutonomyTier;
      priority?: Priority;
      tenantId?: string;
      dataRegion?: string;
      templateId?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        title: input.title,
        initialPrompt: input.initialPrompt,
        targetRepos: input.targetRepos.join(','),
      });
      return client.createMission({
        title: input.title,
        initialPrompt: input.initialPrompt,
        targetRepos: input.targetRepos,
        team: input.team ?? '',
        lane: input.lane ?? MissionLane.SPEC,
        tier: input.tier ?? AutonomyTier.AUTONOMY_TIER_UNSPECIFIED,
        priority: input.priority ?? Priority.P2_PRODUCT,
        tenantId: input.tenantId ?? '',
        dataRegion: input.dataRegion ?? '',
        templateId: input.templateId ?? '',
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['missions'] });
    },
    onError,
  });
}

export function useSaveTemplate() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      name: string;
      description: string;
      lane: MissionLane;
      defaultTier: AutonomyTier;
      targetRepos: string[];
      promptTemplate: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        name: input.name,
        description: input.description,
        targetRepos: input.targetRepos.join(','),
        promptTemplate: input.promptTemplate,
      });
      return client.saveTemplate({
        template: create(MissionTemplateSchema, input),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError,
  });
}

export function useSendMissionChat() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { missionId: string; bodyMarkdown: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ bodyMarkdown: input.bodyMarkdown });
      return client.sendMissionChat(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function useAnswerClarification() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      questionId: string;
      selectedOptionId?: string;
      freeTextAnswer?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ freeTextAnswer: input.freeTextAnswer });
      return client.answerClarification(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function useAttachMissionSource() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      kind: string;
      url: string;
      title: string;
      content: string;
      contentType?: string;
      data?: Uint8Array;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      const resolvedContentType = input.contentType ?? (input.content ? 'text/plain' : '');
      const dataText = input.data?.length
        ? decodeAllowedAttachmentBytes(input.data, resolvedContentType)
        : undefined;
      assertNoSensitiveData({
        url: input.url,
        title: input.title,
        content: input.content,
        attachment: dataText,
      });
      return client.attachMissionSource({
        missionId: input.missionId,
        kind: input.kind,
        url: input.url,
        title: input.title,
        content: input.content,
        contentType: resolvedContentType,
        ...(input.data ? { data: input.data } : {}),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function useMarkMissionReady() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (missionId: string) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.markMissionReady({ missionId });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function usePreviewWorkOrder() {
  const client = useConvergeClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (missionId: string) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.previewWorkOrder({ missionId });
    },
    onError,
  });
}

export function useApprovePlan() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { missionId: string; expectedSpecSha256: string; comment: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.approvePlan(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
      void qc.invalidateQueries({ queryKey: ['missions'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function useRevisePlan() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: { missionId: string; feedback: string }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ feedback: input.feedback });
      return client.revisePlan(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function useCreateReviewThread() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      anchorKind: string;
      anchorRef: string;
      body: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ anchorRef: input.anchorRef, body: input.body });
      return client.createReviewThread(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

export function useSteerTask() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      expectedHeadSha: string;
      instructions: string;
      forkFromCell?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ instructions: input.instructions });
      return client.steerTask(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function useControlTask() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      action: 'pause' | 'resume';
      reason: string;
      instructions?: string;
      expectedHeadSha?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        reason: input.reason,
        instructions: input.instructions ?? '',
      });
      return client.controlTask({
        missionId: input.missionId,
        workflowId: input.workflowId,
        action: input.action,
        reason: input.reason,
        instructions: input.instructions ?? '',
        expectedHeadSha: input.expectedHeadSha ?? '',
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      void qc.invalidateQueries({ queryKey: ['mission'] });
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function usePromoteCell() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      cellId: string;
      expectedHeadSha: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.promoteCell(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function useControlRollout() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      missionId: string;
      workflowId: string;
      action: string;
      reason: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({ reason: input.reason });
      return client.controlRollout(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mission'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    },
    onError,
  });
}

export function useApproveAndMerge() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: {
      workflowId: string;
      expectedHeadSha: string;
      comment: string;
      missionId?: string;
      repoPath?: string;
      changeId?: string;
    }) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      return client.approveAndMerge({
        workflowId: input.workflowId,
        expectedHeadSha: input.expectedHeadSha,
        comment: input.comment,
        missionId: input.missionId ?? '',
        repoPath: input.repoPath ?? '',
        changeId: input.changeId ?? '',
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['run'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      void qc.invalidateQueries({ queryKey: ['mission'] });
    },
    onError,
  });
}

/**
 * Foreground-aware server stream for WatchRunEvents:
 * - Automatically aborts when AppState !== 'active'
 * - Resumes from last seen seq with exponential backoff
 * - Ignores empty keepalive heartbeat frames
 */
export function useRunEventStream(workflowId: string, initialAfterSeq = 0n) {
  const client = useConvergeClient();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const lastSeqRef = useRef<bigint>(initialAfterSeq);

  const reconnect = useCallback(() => {
    setEpoch((n) => n + 1);
  }, []);

  const clearEvents = useCallback(() => {
    setEvents([]);
  }, []);

  useEffect(() => {
    setEvents([]);
    lastSeqRef.current = initialAfterSeq;
  }, [workflowId, initialAfterSeq]);

  useEffect(() => {
    if (!client || !workflowId) {
      return;
    }
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const start = async () => {
      if (stopped || (Platform.OS !== 'web' && AppState.currentState !== 'active')) {
        return;
      }
      ctrl?.abort();
      ctrl = new AbortController();
      setConnected(true);
      try {
        for await (const frame of client.watchRunEvents(
          { workflowId, afterSeq: lastSeqRef.current },
          { signal: ctrl.signal },
        )) {
          attempt = 0;
          if (frame.heartbeat || !frame.event) {
            continue;
          }
          const ev = frame.event;
          if (ev.seq > lastSeqRef.current) {
            lastSeqRef.current = ev.seq;
          }
          setEvents((prev) => (prev.some((p) => p.seq === ev.seq) ? prev : [...prev, ev]));
        }
      } catch {
        if (!ctrl.signal.aborted && !stopped) {
          attempt = Math.min(attempt + 1, 5);
          const delay = Math.min(1000 * 2 ** attempt, 30_000);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (ctrl && !ctrl.signal.aborted) {
          setConnected(false);
        }
      }
    };

    void start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void start();
      } else {
        ctrl?.abort();
        if (retryTimer) clearTimeout(retryTimer);
        setConnected(false);
      }
    });

    return () => {
      stopped = true;
      ctrl?.abort();
      if (retryTimer) clearTimeout(retryTimer);
      sub.remove();
    };
  }, [client, workflowId, epoch]);

  return { events, connected, reconnect, clearEvents };
}

/**
 * Foreground-aware server stream for WatchMission (skips heartbeat frames cleanly).
 */
export function useMissionStream(missionId: string, initialAfterSeq = 0n) {
  const client = useConvergeClient();
  const [liveMessages, setLiveMessages] = useState<MissionMessage[]>([]);
  const [liveSummary, setLiveSummary] = useState<MissionSummary | null>(null);
  const [connected, setConnected] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const lastSeqRef = useRef<bigint>(initialAfterSeq);

  const reconnect = useCallback(() => {
    setEpoch((n) => n + 1);
  }, []);

  const clearLiveSummary = useCallback(() => {
    setLiveSummary(null);
    setEpoch((n) => n + 1);
  }, []);

  useEffect(() => {
    setLiveMessages([]);
    setLiveSummary(null);
    lastSeqRef.current = initialAfterSeq;
  }, [missionId, initialAfterSeq]);

  useEffect(() => {
    if (!client || !missionId) {
      return;
    }
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const start = async () => {
      if (stopped || (Platform.OS !== 'web' && AppState.currentState !== 'active')) {
        return;
      }
      ctrl?.abort();
      ctrl = new AbortController();
      setConnected(true);
      try {
        for await (const frame of client.watchMission(
          { missionId, afterSeq: lastSeqRef.current },
          { signal: ctrl.signal },
        )) {
          attempt = 0;
          if (frame.heartbeat) {
            continue;
          }
          if (frame.summary) {
            setLiveSummary(frame.summary);
          }
          if (frame.message) {
            const msg = frame.message;
            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
            }
            setLiveMessages((prev) => (prev.some((m) => m.seq === msg.seq) ? prev : [...prev, msg]));
          }
        }
      } catch {
        if (!ctrl.signal.aborted && !stopped) {
          attempt = Math.min(attempt + 1, 5);
          const delay = Math.min(1000 * 2 ** attempt, 30_000);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (ctrl && !ctrl.signal.aborted) {
          setConnected(false);
        }
      }
    };

    void start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void start();
      } else {
        ctrl?.abort();
        if (retryTimer) clearTimeout(retryTimer);
        setConnected(false);
      }
    });

    return () => {
      stopped = true;
      ctrl?.abort();
      if (retryTimer) clearTimeout(retryTimer);
      sub.remove();
    };
  }, [client, missionId, epoch]);

  return { liveMessages, liveSummary, connected, reconnect, clearLiveSummary };
}

export interface EconomicsRollupParams {
  startDate?: string;
  endDate?: string;
  repoPath?: string;
  origin?: string;
  team?: string;
}

export function useEconomicsRollup(params?: EconomicsRollupParams) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  return useQuery({
    queryKey: ['converge', 'economicsRollup', ...prefix, params ?? {}],
    enabled: Boolean(client),
    retry: false,
    queryFn: async () => {
      return await client!.getEconomicsRollup({
        startDate: params?.startDate ?? '',
        endDate: params?.endDate ?? '',
        repoPath: params?.repoPath ?? '',
        origin: params?.origin ?? '',
        team: params?.team ?? '',
      });
    },
  });
}

export function useRepoReadiness(query: string, windowDays = 30) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['repo-readiness', ...prefix, query, windowDays],
    enabled: Boolean(client),
    queryFn: async () => {
      const resp = await client!.listRepoReadiness({ query, windowDays });
      return resp.items ?? [];
    },
  });
}

export interface FailureMemoriesParams {
  repoScope?: string;
  graduationCandidatesOnly?: boolean;
  minPreventedRetries?: number;
  limit?: number;
}

export function useFailureMemories(params?: FailureMemoriesParams) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  return useQuery({
    queryKey: ['converge', 'failureMemories', ...prefix, params ?? {}],
    enabled: Boolean(client),
    retry: false,
    queryFn: async () => {
      return await client!.listFailureMemories({
        repoScope: params?.repoScope ?? '',
        graduationCandidatesOnly: Boolean(params?.graduationCandidatesOnly),
        minPreventedRetries: params?.minPreventedRetries ?? 0,
        limit: params?.limit ?? 50,
      });
    },
  });
}

export function useCompliancePosture() {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();
  return useQuery({
    queryKey: ['converge', 'compliancePosture', ...prefix],
    enabled: Boolean(client),
    retry: false,
    queryFn: async () => await client!.getCompliancePosture({}),
  });
}

export function useExportComplianceProof() {
  const client = useConvergeClient();
  return useMutation({
    mutationFn: async (params: { startDate?: string; endDate?: string; maxRecordsPerDay?: number }) => {
      if (!client) {
        throw new Error('No active Converge cell.');
      }
      return await client.exportComplianceProof({
        startDate: params.startDate ?? '',
        endDate: params.endDate ?? '',
        maxRecordsPerDay: params.maxRecordsPerDay ?? 1000,
      });
    },
  });
}

export function useRunAutoMergeExplanation(workflowId: string) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['run-automerge-explanation', ...prefix, workflowId],
    enabled: Boolean(client && workflowId),
    queryFn: async () => client!.getRunAutoMergeExplanation({ workflowId }),
  });
}

export interface ApplyRepoAutonomyActionInput {
  repoPath: string;
  action: AutonomyAction;
  targetStage: string;
  reason: string;
}

export function useApplyRepoAutonomyAction() {
  const client = useConvergeClient();
  const qc = useQueryClient();
  const onError = useReportMutationError();

  return useMutation({
    mutationFn: async (input: ApplyRepoAutonomyActionInput) => {
      if (!client) throw new Error('UNAUTHENTICATED: No active cell.');
      assertNoSensitiveData({
        repoPath: input.repoPath,
        targetStage: input.targetStage,
        reason: input.reason,
      });
      return client.applyRepoAutonomyAction({
        repoPath: input.repoPath,
        action: input.action,
        targetStage: input.targetStage,
        reason: input.reason,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['repo-readiness'] }),
        qc.invalidateQueries({ queryKey: ['catalogRepos'] }),
      ]);
    },
    onError,
  });
}

export const MAX_SANDBOX_LOG_LINES = 500;

export interface SandboxLogEntry {
  id: number;
  line: string;
  stream: string;
  timestampMs?: number;
}

export function useRunSandboxStatus(workflowId: string) {
  const client = useConvergeClient();
  const prefix = useCellQueryKeyPrefix();

  return useQuery({
    queryKey: ['run-sandbox-status', ...prefix, workflowId],
    enabled: Boolean(client && workflowId),
    retry: false,
    queryFn: async () => client!.getRunSandboxStatus({ workflowId }),
  });
}

/**
 * Streams DLP-scrubbed sandbox log lines over ConnectRPC server streaming.
 * - RAM-only ring buffer capped at MAX_SANDBOX_LOG_LINES (zero device/browser storage)
 * - Aborts cleanly when native app moves to background
 * - Ignores keepalive heartbeat frames and stops cleanly on truncated=true
 */
export function useRunSandboxLogStream(workflowId: string, enabled: boolean, follow = true) {
  const client = useConvergeClient();
  const [lines, setLines] = useState<SandboxLogEntry[]>([]);
  const [connected, setConnected] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const nextIdRef = useRef(1);

  const reconnect = useCallback(() => {
    setError(null);
    setTruncated(false);
    setEpoch((n) => n + 1);
  }, []);

  const clearLines = useCallback(() => {
    setLines([]);
  }, []);

  useEffect(() => {
    setLines([]);
    setTruncated(false);
    setError(null);
    nextIdRef.current = 1;
  }, [workflowId, enabled]);

  useEffect(() => {
    if (!enabled || !client || !workflowId) {
      setConnected(false);
      return;
    }
    let stopped = false;
    let ctrl: AbortController | null = null;

    const start = async () => {
      if (stopped || (Platform.OS !== 'web' && AppState.currentState !== 'active')) {
        return;
      }
      ctrl?.abort();
      ctrl = new AbortController();
      setConnected(true);
      setError(null);
      try {
        for await (const frame of client.streamRunSandboxLogs(
          { workflowId, tailLines: 200, follow },
          { signal: ctrl.signal },
        )) {
          if (frame.heartbeat) {
            continue;
          }
          if (frame.line) {
            const ts = frame.timestamp
              ? Number(frame.timestamp.seconds) * 1000 + Math.floor(frame.timestamp.nanos / 1_000_000)
              : undefined;
            const entry: SandboxLogEntry = {
              id: nextIdRef.current++,
              line: frame.line,
              stream: frame.stream || 'stdout',
              timestampMs: ts,
            };
            setLines((prev) => {
              const next = [...prev, entry];
              return next.length > MAX_SANDBOX_LOG_LINES
                ? next.slice(next.length - MAX_SANDBOX_LOG_LINES)
                : next;
            });
          }
          if (frame.truncated) {
            setTruncated(true);
            break;
          }
        }
      } catch (err) {
        if (!ctrl.signal.aborted && !stopped) {
          setError(err instanceof Error ? err.message : 'Sandbox log stream interrupted.');
        }
      } finally {
        if (ctrl && !ctrl.signal.aborted) {
          setConnected(false);
        }
      }
    };

    void start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void start();
      } else {
        ctrl?.abort();
        setConnected(false);
      }
    });

    return () => {
      stopped = true;
      ctrl?.abort();
      sub.remove();
      setConnected(false);
    };
  }, [client, workflowId, enabled, follow, epoch]);

  return { lines, connected, truncated, error, reconnect, clearLines };
}
