import { useMemo } from 'react';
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
import { AgentTaskPhase, AgentTaskService } from '../gen/diverge/v1alpha1/agenttask_pb';
import { ClusterService } from '../gen/diverge/v1alpha1/cluster_pb';
import { EnvironmentService } from '../gen/diverge/v1alpha1/environment_pb';
import { PreviewGroupService } from '../gen/diverge/v1alpha1/previewgroup_pb';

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
    const transport = createRemoteTransport(cell, {
      onUnauthorized: () => {
        setLastError({
          ...parseConvergeError(new Error('UNAUTHENTICATED: Your Diverge session has expired.')),
          cellUrl: cell.apiBaseUrl,
          plane: 'diverge',
        });
      },
      onRedirectBlocked: () => {
        setLastError({
          ...parseConvergeError(
            new Error('REDIRECT_BLOCKED: Unexpected redirect from Diverge API endpoint.'),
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
        includeHistorical: false,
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

export function useDivergeAgentTasks(namespace = '') {
  const clients = useDivergeClients();
  const prefix = useDivergeKeyPrefix();
  return useQuery({
    queryKey: [...prefix, 'agent-tasks', namespace],
    enabled: Boolean(clients),
    queryFn: () => clients!.agentTasks.listTasks({ namespace }),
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
