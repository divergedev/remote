import { useCallback, useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  authAdapter,
  parseConvergeError,
  useSessionStore,
  type CellConfig,
} from '@divergedev/remote-core';
import { CandelaApiError, createCandelaClient, type CandelaClient } from './client';
import type { CandelaModelCatalogEntry } from './types';

let activeQueryClient: QueryClient | null = null;

/**
 * Tracks the active RAM-only QueryClient so plugin onCellUnpair can purge ['candela'] caches.
 */
export function registerCandelaQueryClient(qc: QueryClient): void {
  activeQueryClient = qc;
}

export function purgeCandelaQueries(): void {
  activeQueryClient?.removeQueries({ queryKey: ['candela'] });
}

export function isCandelaCell(cell: CellConfig | null | undefined): cell is CellConfig {
  return Boolean(cell && (cell.plane ?? '').trim().toLowerCase() === 'candela');
}

export function useCandelaCell(): CellConfig | null {
  const cell = useSessionStore((s) => s.getActiveCellForPlane('candela'));
  return isCandelaCell(cell) ? cell : null;
}

function useCandelaKeyPrefix(): {
  cell: CellConfig | null;
  sessionEpoch: number;
  prefix: [string, string, number];
} {
  const qc = useQueryClient();
  useEffect(() => {
    registerCandelaQueryClient(qc);
  }, [qc]);

  const cell = useCandelaCell();
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const prefix = useMemo<[string, string, number]>(
    () => ['candela', cell?.apiBaseUrl ?? 'unpaired', sessionEpoch],
    [cell?.apiBaseUrl, sessionEpoch],
  );
  return { cell, sessionEpoch, prefix };
}

/**
 * Resolves the bearer access token strictly in RAM for the paired Candela cell.
 * Disabled when no Candela cell is paired so zero auth lookups or network calls occur.
 */
export function useCandelaAuthToken() {
  const { cell, prefix } = useCandelaKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'auth-token'],
    enabled: Boolean(cell),
    staleTime: 20_000,
    retry: false,
    queryFn: async () => {
      if (!cell) {
        return null;
      }
      try {
        const token = await authAdapter.getValidAccessToken(cell);
        return token && token.trim().length > 0 ? token : null;
      } catch {
        return null;
      }
    },
  });
}

function useCandelaClient(): {
  cell: CellConfig | null;
  prefix: [string, string, number];
  token: string | null;
  client: CandelaClient | null;
  handleAuthError: (err: unknown) => void;
} {
  const { cell, prefix } = useCandelaKeyPrefix();
  const tokenQ = useCandelaAuthToken();
  const token = tokenQ.data ?? null;
  const setLastError = useSessionStore((s) => s.setLastError);

  const client = useMemo(() => {
    if (!cell || !token) {
      return null;
    }
    return createCandelaClient({
      baseUrl: cell.apiBaseUrl,
      getToken: async () => {
        try {
          const fresh = await authAdapter.getValidAccessToken(cell);
          return fresh && fresh.trim().length > 0 ? fresh : token;
        } catch {
          return token;
        }
      },
    });
  }, [cell, token]);

  const handleAuthError = useCallback(
    (err: unknown) => {
      if (cell && err instanceof CandelaApiError && err.status === 401) {
        setLastError({
          ...parseConvergeError(new Error(`UNAUTHENTICATED: ${err.message}`)),
          cellUrl: cell.apiBaseUrl,
          plane: 'candela',
        });
      }
    },
    [cell, setLastError],
  );

  return { cell, prefix, token, client, handleAuthError };
}

function buildWindowTimeRange(windowHours: number) {
  const end = new Date();
  const start = new Date(end.getTime() - windowHours * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function useCandelaUsageSummary(windowHours = 24) {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'usage-summary', windowHours],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.getUsageSummary(
          { timeRange: buildWindowTimeRange(windowHours) },
          signal,
        );
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}

export function useCandelaModelBreakdown(windowHours = 24) {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'model-breakdown', windowHours],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.getModelBreakdown(
          { timeRange: buildWindowTimeRange(windowHours) },
          signal,
        );
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}

export function useCandelaJobLeaderboard(windowHours = 24, limit = 20) {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'job-leaderboard', windowHours, limit],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.getJobLeaderboard(
          { timeRange: buildWindowTimeRange(windowHours), limit },
          signal,
        );
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}

export function useCandelaModelCatalog(includeDisabled = true) {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'model-catalog', includeDisabled],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.listModelCatalog({ includeDisabled }, signal);
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}

export function useUpdateCandelaModelEnabled() {
  const qc = useQueryClient();
  const { cell, prefix, client, handleAuthError } = useCandelaClient();

  return useMutation({
    mutationFn: async (input: { entry: CandelaModelCatalogEntry; enabled: boolean }) => {
      if (!cell || !client) {
        throw new Error('No authenticated Candela endpoint paired.');
      }
      try {
        return await client.updateModelCatalogEntry(input.entry, input.enabled);
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'model-catalog'] });
    },
  });
}

export function useCandelaProjects() {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'projects'],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.listProjects({}, signal);
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}

export function useCandelaMyBudget() {
  const { cell, prefix, token, client, handleAuthError } = useCandelaClient();
  return useQuery({
    queryKey: [...prefix, 'my-budget'],
    enabled: Boolean(cell && token && client),
    queryFn: async ({ signal }) => {
      try {
        return await client!.getMyBudget({}, signal);
      } catch (err) {
        handleAuthError(err);
        throw err;
      }
    },
  });
}
