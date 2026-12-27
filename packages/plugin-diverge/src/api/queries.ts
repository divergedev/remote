import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { create } from '@bufbuild/protobuf';
import { DurationSchema } from '@bufbuild/protobuf/wkt';
import { createClient, type Client } from '@connectrpc/connect';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  assertNoSensitiveData,
  createRemoteTransport,
  parseConvergeError,
  useSessionStore,
  type CellConfig,
} from '@divergedev/remote-core';
import {
  AgentTaskPhase,
  AgentTaskService,
  type StreamTaskLogsResponse,
} from '../gen/diverge/v1alpha1/agenttask_pb';
import { ClusterService } from '../gen/diverge/v1alpha1/cluster_pb';
import {
  EnvironmentService,
  type Environment,
  type HookJob,
  type StreamLogsResponse,
} from '../gen/diverge/v1alpha1/environment_pb';
import { PreviewGroupService } from '../gen/diverge/v1alpha1/previewgroup_pb';
import { TunnelService } from '../gen/diverge/v1alpha1/tunnel_pb';

export type { HookJob, StreamLogsResponse, StreamTaskLogsResponse };

const MAX_LOG_LINES = 500;
const STREAM_BACKOFF_BASE_MS = 1000;
const STREAM_BACKOFF_MAX_MS = 15_000;

function splitAndCapLogLines(existing: string[], chunk: string): string[] {
  const normalized = chunk.replace(/\r\n/g, '\n').replace(/\n$/, '');
  if (!normalized) {
    return existing;
  }
  const incoming = normalized.split('\n');
  const next = existing.length + incoming.length > MAX_LOG_LINES
    ? [...existing, ...incoming].slice(-MAX_LOG_LINES)
    : [...existing, ...incoming];
  return next;
}

export function formatAgentTaskPhase(phase: AgentTaskPhase): string {
  switch (phase) {
    case AgentTaskPhase.PENDING:
      return 'PENDING';
    case AgentTaskPhase.PROVISIONING:
      return 'PROVISIONING';
    case AgentTaskPhase.ACTIVE:
      return 'ACTIVE';
    case AgentTaskPhase.PAUSING:
      return 'PAUSING';
    case AgentTaskPhase.PAUSED:
      return 'PAUSED';
    case AgentTaskPhase.COMPLETED:
      return 'COMPLETED';
    case AgentTaskPhase.FAILED:
      return 'FAILED';
    default:
      return 'UNKNOWN';
  }
}

export interface DivergeClients {
  cell: CellConfig;
  cluster: Client<typeof ClusterService>;
  environments: Client<typeof EnvironmentService>;
  previewGroups: Client<typeof PreviewGroupService>;
  agentTasks: Client<typeof AgentTaskService>;
  tunnels: Client<typeof TunnelService>;
}

export function useDivergeCell(): CellConfig | null {
  return useSessionStore((s) => s.getActiveCellForPlane('diverge'));
}

export function useDivergeClients(): DivergeClients | null {
  const cell = useDivergeCell();
  const setLastError = useSessionStore((s) => s.setLastError);

  return useMemo(() => {
    if (!cell) {
      return null;
    }
    const confirmOpts = {
      allowedOrigin: cell.webBaseUrl || cell.apiBaseUrl,
      plane: 'diverge',
    };
    const transport = createRemoteTransport(cell, {
      onUnauthorized: () => {
        setLastError({
          ...parseConvergeError(
            new Error('UNAUTHENTICATED: Your Diverge session has expired.'),
            confirmOpts,
          ),
          cellUrl: cell.apiBaseUrl,
          plane: 'diverge',
        });
      },
      onRedirectBlocked: () => {
        setLastError({
          ...parseConvergeError(
            new Error('REDIRECT_BLOCKED: Unexpected redirect from Diverge API endpoint.'),
            confirmOpts,
          ),
          cellUrl: cell.apiBaseUrl,
          plane: 'diverge',
        });
      },
    });
    return {
      cell,
      cluster: createClient(ClusterService, transport),
      environments: createClient(EnvironmentService, transport),
      previewGroups: createClient(PreviewGroupService, transport),
      agentTasks: createClient(AgentTaskService, transport),
      tunnels: createClient(TunnelService, transport),
    };
  }, [cell, setLastError]);
}

function useDivergeKeyPrefix(): [string, string, number] {
  const cell = useDivergeCell();
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  return ['diverge', cell?.apiBaseUrl ?? 'unpaired', sessionEpoch];
}

export function useDivergeClusterInfo(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'cluster', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.cluster.getClusterInfo({ namespace }),
  });
}

export function useDivergeCostSummary(namespace = '', windowDays = 7) {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'cost', namespace, windowDays],
    enabled: Boolean(clients),
    queryFn: () =>
      clients!.cluster.getCostSummary({
        namespace,
        includeHistorical: true,
        windowDays,
      }),
  });
}

export function useDivergeEnvironments(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'environments', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.environments.listEnvironments({ namespace }),
  });
}

export function isEnvironmentHibernated(env?: Environment | null): boolean {
  if (!env) {
    return false;
  }
  if (env.status?.hibernatedAt) {
    return true;
  }
  return env.annotations?.['diverge.io/hibernated'] === 'true' ||
    env.annotations?.['divergedev.com/hibernated'] === 'true';
}

export function useDivergeEnvironment(
  namespace: string,
  name: string,
  options?: { refetchInterval?: number | false },
) {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'environments', 'detail', namespace, name],
    enabled: Boolean(clients && namespace && name),
    refetchInterval: options?.refetchInterval ?? false,
    queryFn: () => clients!.environments.getEnvironment({ namespace, name }),
  });
}

export function useWakeEnvironment() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.environments.wakeEnvironment({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: (_res, input) => {
      void qc.invalidateQueries({
        queryKey: [...prefix, 'environments', 'detail', input.namespace, input.name],
      });
      void qc.invalidateQueries({ queryKey: [...prefix, 'environments'] });
    },
  });
}

export function useDivergeHookJobs(namespace: string, environmentName: string) {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'hook-jobs', namespace, environmentName],
    enabled: Boolean(clients && namespace && environmentName),
    queryFn: () => clients!.environments.listHookJobs({ namespace, environmentName }),
  });
}

export function useRetryDivergeHook() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; environmentName: string; hookType: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.environments.retryHook({
        namespace: input.namespace,
        environmentName: input.environmentName,
        hookType: input.hookType,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'hook-jobs'] });
      await qc.invalidateQueries({ queryKey: [...prefix, 'environments'] });
    },
  });
}

export function useExtendEnvironmentTTL() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string; hours?: number }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      const hours = input.hours ?? 2;
      return clients.environments.extendTTL({
        namespace: input.namespace,
        name: input.name,
        extendBy: create(DurationSchema, {
          seconds: BigInt(Math.max(1, hours) * 3600),
          nanos: 0,
        }),
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'environments'] });
    },
  });
}

export function useDeleteEnvironment() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.environments.deleteEnvironment({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'environments'] });
      await qc.invalidateQueries({ queryKey: [...prefix, 'cluster'] });
    },
  });
}

export function useDivergePreviewGroups(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'preview-groups', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.previewGroups.listPreviewGroups({ namespace }),
  });
}

export function useDivergePreviewGroup(namespace: string, name: string) {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'preview-groups', 'detail', namespace, name],
    enabled: Boolean(clients && namespace && name),
    queryFn: () => clients!.previewGroups.getPreviewGroup({ namespace, name }),
  });
}

export function useDeletePreviewGroup() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.previewGroups.deletePreviewGroup({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'preview-groups'] });
      await qc.invalidateQueries({ queryKey: [...prefix, 'cluster'] });
    },
  });
}

export function useDivergeAgentTasks(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'agent-tasks', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.agentTasks.listTasks({ namespace }),
  });
}

export function useDivergeAgentTask(namespace: string, name: string) {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'agent-tasks', 'detail', namespace, name],
    enabled: Boolean(clients && namespace && name),
    queryFn: () => clients!.agentTasks.getTask({ namespace, name }),
  });
}

export function useDeleteDivergeTask() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.agentTasks.deleteTask({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'agent-tasks'] });
      await qc.invalidateQueries({ queryKey: [...prefix, 'cluster'] });
    },
  });
}

export function usePauseDivergeTask() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.agentTasks.pauseTask({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'agent-tasks'] });
    },
  });
}

export function useResumeDivergeTask() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      return clients.agentTasks.resumeTask({
        namespace: input.namespace,
        name: input.name,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'agent-tasks'] });
    },
  });
}

export function useGuideDivergeTask() {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const prefix = useDivergeKeyPrefix();
  return useMutation({
    mutationFn: async (input: { namespace: string; name: string; message: string }) => {
      if (!clients) {
        throw new Error('No Diverge endpoint paired.');
      }
      assertNoSensitiveData({ message: input.message });
      return clients.agentTasks.guideTask({
        namespace: input.namespace,
        name: input.name,
        message: input.message.trim(),
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [...prefix, 'agent-tasks'] });
    },
  });
}

export function useDivergeTunnels(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'tunnels', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.tunnels.listTunnels({ namespace, previewId: '', service: '' }),
  });
}

/**
 * Foreground-aware watch stream for Diverge Environments.
 * Invalidates environment queries on non-empty watch frames and backs off 1s -> 15s.
 */
export function useWatchDivergeEnvironments(namespace = ''): { connected: boolean } {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const cellUrl = useDivergeCell()?.apiBaseUrl ?? 'unpaired';
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!clients) {
      setConnected(false);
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
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      ctrl?.abort();
      const localCtrl = new AbortController();
      ctrl = localCtrl;
      const markConnected = () => {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(true);
        }
      };
      try {
        for await (const frame of clients.environments.watchEnvironments(
          { namespace, labelSelector: '', resourceVersion: '' },
          { signal: localCtrl.signal, onHeader: markConnected },
        )) {
          if (stopped || ctrl !== localCtrl || localCtrl.signal.aborted) {
            break;
          }
          markConnected();
          attempt = 0;
          if (!frame.environment) {
            continue;
          }
          void qc.invalidateQueries({ queryKey: ['diverge', cellUrl, sessionEpoch, 'environments'] });
        }
      } catch {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          const delay = Math.min(STREAM_BACKOFF_BASE_MS * 2 ** attempt, STREAM_BACKOFF_MAX_MS);
          attempt = Math.min(attempt + 1, 5);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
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
  }, [clients, namespace, qc, cellUrl, sessionEpoch]);

  return { connected };
}

/**
 * Foreground-aware watch stream for Diverge PreviewGroups.
 * Invalidates preview-group queries on non-empty watch frames and backs off 1s -> 15s.
 */
export function useWatchDivergePreviewGroups(namespace = ''): { connected: boolean } {
  const clients = useDivergeClients();
  const qc = useQueryClient();
  const cellUrl = useDivergeCell()?.apiBaseUrl ?? 'unpaired';
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!clients) {
      setConnected(false);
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
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      ctrl?.abort();
      const localCtrl = new AbortController();
      ctrl = localCtrl;
      const markConnected = () => {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(true);
        }
      };
      try {
        for await (const frame of clients.previewGroups.watchPreviewGroups(
          { namespace, labelSelector: '', resourceVersion: '' },
          { signal: localCtrl.signal, onHeader: markConnected },
        )) {
          if (stopped || ctrl !== localCtrl || localCtrl.signal.aborted) {
            break;
          }
          markConnected();
          attempt = 0;
          if (!frame.previewGroup) {
            continue;
          }
          void qc.invalidateQueries({ queryKey: ['diverge', cellUrl, sessionEpoch, 'preview-groups'] });
        }
      } catch {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          const delay = Math.min(STREAM_BACKOFF_BASE_MS * 2 ** attempt, STREAM_BACKOFF_MAX_MS);
          attempt = Math.min(attempt + 1, 5);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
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
  }, [clients, namespace, qc, cellUrl, sessionEpoch]);

  return { connected };
}

/**
 * Foreground-aware live log tail for a Diverge Environment (RAM-only ring buffer capped at 500 lines).
 */
export function useDivergeEnvLogStream(
  namespace: string,
  environmentName: string,
  serviceName = '',
  paused = false,
) {
  const clients = useDivergeClients();
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const clear = useCallback(() => setLines([]), []);
  const reconnect = useCallback(() => {
    setError(null);
    setEpoch((n) => n + 1);
  }, []);

  useEffect(() => {
    setLines([]);
    setError(null);
  }, [namespace, environmentName, serviceName]);

  useEffect(() => {
    if (!clients || !namespace || !environmentName || paused) {
      setConnected(false);
      return;
    }
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const start = async () => {
      if (stopped || pausedRef.current || (Platform.OS !== 'web' && AppState.currentState !== 'active')) {
        return;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      ctrl?.abort();
      const localCtrl = new AbortController();
      ctrl = localCtrl;
      setError(null);
      const markConnected = () => {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(true);
        }
      };
      try {
        for await (const frame of clients.environments.streamLogs(
          {
            namespace,
            environmentName,
            serviceName,
            container: '',
            follow: true,
            tailLines: 200n,
            timestamps: false,
            previous: false,
            hookType: '',
          },
          { signal: localCtrl.signal, onHeader: markConnected },
        )) {
          if (stopped || ctrl !== localCtrl || localCtrl.signal.aborted) {
            break;
          }
          markConnected();
          attempt = 0;
          if (!frame.content) {
            continue;
          }
          setLines((prev) => splitAndCapLogLines(prev, frame.content));
        }
      } catch (err) {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
          const delay = Math.min(STREAM_BACKOFF_BASE_MS * 2 ** attempt, STREAM_BACKOFF_MAX_MS);
          attempt = Math.min(attempt + 1, 5);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(false);
        }
      }
    };

    void start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !pausedRef.current) {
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
  }, [clients, namespace, environmentName, serviceName, paused, epoch]);

  return { lines, connected, error, clear, reconnect };
}

/**
 * Foreground-aware live log tail for a Diverge AgentTask (RAM-only ring buffer capped at 500 lines).
 * Decodes Uint8Array chunks using TextDecoder and skips empty keepalive frames.
 */
export function useDivergeTaskLogStream(namespace: string, name: string, paused = false) {
  const clients = useDivergeClients();
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const clear = useCallback(() => setLines([]), []);
  const reconnect = useCallback(() => {
    setError(null);
    setEpoch((n) => n + 1);
  }, []);

  useEffect(() => {
    setLines([]);
    setError(null);
  }, [namespace, name]);

  useEffect(() => {
    if (!clients || !namespace || !name || paused) {
      setConnected(false);
      return;
    }
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const start = async () => {
      if (stopped || pausedRef.current || (Platform.OS !== 'web' && AppState.currentState !== 'active')) {
        return;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      ctrl?.abort();
      const localCtrl = new AbortController();
      ctrl = localCtrl;
      const decoder = new TextDecoder('utf-8', { fatal: false });
      setError(null);
      const markConnected = () => {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(true);
        }
      };
      try {
        for await (const frame of clients.agentTasks.streamTaskLogs(
          {
            namespace,
            name,
            follow: true,
            tailLines: 200n,
          },
          { signal: localCtrl.signal, onHeader: markConnected },
        )) {
          if (stopped || ctrl !== localCtrl || localCtrl.signal.aborted) {
            break;
          }
          markConnected();
          attempt = 0;
          if (!frame.chunk || frame.chunk.byteLength === 0) {
            continue;
          }
          const text = decoder.decode(frame.chunk, { stream: true });
          if (!text) {
            continue;
          }
          setLines((prev) => splitAndCapLogLines(prev, text));
        }
      } catch (err) {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
          const delay = Math.min(STREAM_BACKOFF_BASE_MS * 2 ** attempt, STREAM_BACKOFF_MAX_MS);
          attempt = Math.min(attempt + 1, 5);
          retryTimer = setTimeout(() => void start(), delay);
        }
      } finally {
        if (!stopped && ctrl === localCtrl && !localCtrl.signal.aborted) {
          setConnected(false);
        }
      }
    };

    void start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !pausedRef.current) {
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
  }, [clients, namespace, name, paused, epoch]);

  return { lines, connected, error, clear, reconnect };
}
