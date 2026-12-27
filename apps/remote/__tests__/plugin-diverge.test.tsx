import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  authAdapter,
  createPluginRegistry,
  PluginSlots,
  RemoteAppProvider,
  SessionErrorBanner,
  useSessionStore,
  validateAuthDiscovery,
} from '@divergedev/remote-core';
import { convergePlugin } from '@divergedev/remote-plugin-converge';
import {
  DivergeEnvDetailScreen,
  DivergeGroupDetailScreen,
  DivergeHubScreen,
  divergePlugin,
  DivergeTaskDetailScreen,
  useDeleteEnvironment,
  useDivergeAgentTask,
  useDivergeAgentTasks,
  useDivergeClusterInfo,
  useDivergeCostSummary,
  useDivergeEnvLogStream,
  useDivergeEnvironment,
  useDivergeEnvironments,
  useDivergeHookJobs,
  useDivergePreviewGroup,
  useDivergePreviewGroups,
  useDivergeTaskLogStream,
  useDivergeTunnels,
  useGuideDivergeTask,
  usePauseDivergeTask,
  useRetryDivergeHook,
  useWatchDivergeEnvironments,
  useWatchDivergePreviewGroups,
} from '@divergedev/remote-plugin-diverge';
import { AgentTaskPhase } from '@divergedev/remote-plugin-diverge/gen/diverge/v1alpha1/agenttask_pb';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@divergedev/remote-plugin-diverge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-diverge/api/queries');
  return {
    ...actual,
    useDivergeClusterInfo: jest.fn(),
    useDivergeCostSummary: jest.fn(),
    useDivergeEnvironments: jest.fn(),
    useDivergeEnvironment: jest.fn(),
    useDivergeHookJobs: jest.fn(),
    useDivergePreviewGroups: jest.fn(),
    useDivergePreviewGroup: jest.fn(),
    useDivergeAgentTasks: jest.fn(),
    useDivergeAgentTask: jest.fn(),
    useDivergeTunnels: jest.fn(),
    useWatchDivergeEnvironments: jest.fn(() => ({ connected: true })),
    useWatchDivergePreviewGroups: jest.fn(() => ({ connected: true })),
    useDivergeEnvLogStream: jest.fn(() => ({
      lines: [],
      connected: true,
      error: null,
      clear: jest.fn(),
      reconnect: jest.fn(),
    })),
    useDivergeTaskLogStream: jest.fn(() => ({
      lines: [],
      connected: true,
      error: null,
      clear: jest.fn(),
      reconnect: jest.fn(),
    })),
    useExtendEnvironmentTTL: () => ({ isPending: false, mutateAsync: jest.fn() }),
    useDeleteEnvironment: jest.fn(() => ({ isPending: false, mutateAsync: jest.fn() })),
    useDeletePreviewGroup: () => ({ isPending: false, mutateAsync: jest.fn() }),
    useDeleteDivergeTask: () => ({ isPending: false, mutateAsync: jest.fn() }),
    useRetryDivergeHook: jest.fn(() => ({ isPending: false, mutateAsync: jest.fn() })),
    usePauseDivergeTask: jest.fn(() => ({ isPending: false, mutateAsync: jest.fn() })),
    useResumeDivergeTask: () => ({ isPending: false, mutateAsync: jest.fn() }),
    useGuideDivergeTask: jest.fn(() => ({ isPending: false, mutateAsync: jest.fn() })),
  };
});

const CONVERGE_CELL = {
  id: 'https://converge-api.example.com',
  plane: 'converge',
  apiBaseUrl: 'https://converge-api.example.com',
  webBaseUrl: 'https://converge.example.com',
  universalLinkHost: 'events.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Converge US',
};

const DIVERGE_CELL = {
  id: 'https://diverge.example.com',
  plane: 'diverge',
  apiBaseUrl: 'https://diverge.example.com',
  webBaseUrl: 'https://diverge.example.com',
  universalLinkHost: 'diverge.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'diverge-cli',
  scopes: ['openid', 'profile', 'email'],
  redirectUri: 'https://diverge.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Diverge US',
};

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(() => {
  jest.clearAllMocks();
  const qc = makeQueryClient();
  useSessionStore.setState({
    pairedCells: [],
    activeCellUrl: null,
    principalId: null,
    sessionEpoch: 0,
    lastError: null,
  });
  qc.clear();

  (useDivergeClusterInfo as jest.Mock).mockReturnValue({
    data: {
      controllerHealthy: true,
      controllerVersion: 'v0.42.0',
      environmentCount: 2,
      previewGroupCount: 1,
    },
    isLoading: false,
  });
  (useDivergeCostSummary as jest.Mock).mockReturnValue({
    data: {
      totalHourlyCostUsd: 1.25,
      monthlyRunRateUsd: 900,
      hibernationSavingsHourlyUsd: 0.75,
      totalAccruedCostUsd: 18.5,
      agentTaskCostUsd: 2.1,
      activeEnvironments: 1,
      hibernatedEnvironments: 1,
      totalEnvironments: 2,
      historicalAccruedCostUsd: 142.3,
      historicalSavingsUsd: 88.4,
      historicalEnvironments: 19,
      dailyTrend: [
        { date: '2026-12-20', accruedCostUsd: 12.0, hibernationSavingsUsd: 4.5 },
        { date: '2026-12-21', accruedCostUsd: 24.0, hibernationSavingsUsd: 9.0 },
      ],
      byCluster: [
        {
          cluster: 'cluster-us-west',
          activeEnvironments: 1,
          hibernatedEnvironments: 1,
          hourlyCostUsd: 1.25,
          accruedCostUsd: 18.5,
        },
      ],
      historicalConsumers: [
        {
          name: 'env-old-9',
          namespace: 'team-alpha',
          branch: 'chore/cleanup',
          cluster: 'cluster-us-west',
          accruedCostUsd: 14.2,
          terminatedAt: '2026-12-19T12:00:00Z',
        },
      ],
      byNamespace: [
        {
          namespace: 'team-alpha',
          activeEnvironments: 1,
          hibernatedEnvironments: 1,
          hourlyCostUsd: 1.25,
          budgetUtilizationPercent: 62,
          budgetWarning: false,
          warningReason: '',
        },
      ],
    },
    isLoading: false,
  });
  (useDivergeEnvironments as jest.Mock).mockReturnValue({
    data: {
      environments: [
        {
          name: 'env-mr-42',
          namespace: 'team-alpha',
          spec: { source: { branch: 'feat/demo', mr: 42 } },
          status: { phase: 'Ready', services: ['api', 'web'], url: 'https://mr-42.preview.example.com' },
        },
      ],
    },
    isLoading: false,
  });
  (useDivergeEnvironment as jest.Mock).mockReturnValue({
    data: {
      environment: {
        name: 'env-mr-42',
        namespace: 'team-alpha',
        spec: { source: { branch: 'feat/demo', mr: 42 } },
        status: {
          phase: 'Ready',
          services: ['api', 'web'],
          url: 'https://mr-42.preview.example.com',
          targetCluster: 'cluster-us-west',
        },
      },
    },
    isLoading: false,
  });
  (useDivergeHookJobs as jest.Mock).mockReturnValue({
    data: {
      jobs: [
        {
          name: 'migrate-1',
          type: 'migration',
          phase: 'Failed',
          durationSeconds: 37,
          message: 'timeout waiting for database',
        },
      ],
    },
    isLoading: false,
  });
  (useDivergePreviewGroups as jest.Mock).mockReturnValue({
    data: {
      previewGroups: [
        {
          name: 'grp-checkout',
          namespace: 'team-alpha',
          spec: { owner: 'alice' },
          labels: {},
          status: {
            phase: 'Ready',
            serviceCount: 2,
            services: [{ name: 'api', phase: 'Ready', url: 'https://api.grp.example.com' }],
          },
        },
      ],
    },
    isLoading: false,
  });
  (useDivergePreviewGroup as jest.Mock).mockReturnValue({
    data: {
      previewGroup: {
        name: 'grp-checkout',
        namespace: 'team-alpha',
        spec: { owner: 'alice', source: { branch: 'feat/checkout', mr: 77 } },
        status: {
          phase: 'Ready',
          serviceCount: 1,
          services: [
            {
              name: 'api',
              phase: 'Ready',
              url: 'https://api.grp.example.com',
              reason: '',
              message: '',
            },
          ],
        },
      },
    },
    isLoading: false,
  });
  (useDivergeAgentTasks as jest.Mock).mockReturnValue({
    data: {
      tasks: [
        {
          name: 'task-fix-1',
          namespace: 'team-alpha',
          spec: { objective: 'Fix retry timeout' },
          status: { phase: AgentTaskPhase.ACTIVE, iteration: 3, costUsd: '0.42' },
        },
      ],
    },
    isLoading: false,
  });
  (useDivergeAgentTask as jest.Mock).mockReturnValue({
    data: {
      task: {
        name: 'task-fix-1',
        namespace: 'team-alpha',
        spec: { objective: 'Fix retry timeout' },
        status: {
          phase: AgentTaskPhase.ACTIVE,
          iteration: 3,
          costUsd: '0.42',
          tokensConsumed: 1200n,
          prUrl: 'https://vcs.example.com/org/repo/pulls/99',
        },
      },
    },
    isLoading: false,
  });
  (useDivergeTunnels as jest.Mock).mockReturnValue({
    data: {
      tunnels: [
        {
          tunnelId: 'tun-abc-123',
          namespace: 'team-alpha',
          previewId: 'mr-42',
          service: 'api',
          port: 8080,
          owner: 'alice',
          holderPod: 'tunnel-proxy-0',
        },
      ],
    },
    isLoading: false,
  });
  (useWatchDivergeEnvironments as jest.Mock).mockReturnValue({ connected: true });
  (useWatchDivergePreviewGroups as jest.Mock).mockReturnValue({ connected: true });
  (useDivergeEnvLogStream as jest.Mock).mockReturnValue({
    lines: ['starting api server', 'listening on :8080'],
    connected: true,
    error: null,
    clear: jest.fn(),
    reconnect: jest.fn(),
  });
  (useDivergeTaskLogStream as jest.Mock).mockReturnValue({
    lines: ['step 1: cloned repository', 'step 2: running tests'],
    connected: true,
    error: null,
    clear: jest.fn(),
    reconnect: jest.fn(),
  });
});

describe('multi-plane discovery & session store', () => {
  it('parses Diverge /auth/config discovery and keeps Converge fail-closed', () => {
    const divergeCfg = validateAuthDiscovery(
      {
        oidcEnabled: true,
        issuerUrl: 'https://id.example.com',
        cliClientId: 'diverge-cli-public',
        cellRegion: 'us',
        scopes: ['openid', 'profile', 'email'],
      },
      'https://diverge.example.com',
    );
    expect(divergeCfg.plane).toBe('diverge');
    expect(divergeCfg.issuer).toBe('https://id.example.com');
    expect(divergeCfg.mobileClientId).toBe('diverge-cli-public');
    expect(divergeCfg.redirectUri).toBe('https://diverge.example.com/auth/mobile/callback');

    expect(() =>
      validateAuthDiscovery(
        {
          oidcEnabled: true,
          issuerUrl: 'https://id.example.com',
          cliClientId: 'diverge-cli-public',
        },
        'https://diverge.example.com',
      ),
    ).toThrow(/cellRegion/);

    expect(() =>
      validateAuthDiscovery(
        {
          issuer: 'https://id.example.com',
          cliClientId: 'should-not-fallback-for-converge',
          cellRegion: 'us',
        },
        'https://converge.example.com',
      ),
    ).toThrow(/mobileClientId/);
  });

  it('skips Converge push unregistration when unpairing a Diverge cell', async () => {
    await expect(convergePlugin.onCellUnpair?.(DIVERGE_CELL)).resolves.toBeUndefined();
  });

  it('attributes Diverge session errors to the failing Diverge cell and clears on removal', async () => {
    const qc = makeQueryClient();
    const store = useSessionStore.getState();
    store.addOrUpdateCell(CONVERGE_CELL, qc, true);
    store.addOrUpdateCell(DIVERGE_CELL, qc, false);
    const stepUpSpy = jest.spyOn(authAdapter, 'stepUp').mockResolvedValue(null);

    useSessionStore.getState().setLastError({
      kind: 'UNAUTHENTICATED',
      code: 'UNAUTHENTICATED',
      message: 'Your Diverge session has expired.',
      cellUrl: DIVERGE_CELL.apiBaseUrl,
      plane: 'diverge',
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: false,
    });

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <SessionErrorBanner plane="converge" />
          <SessionErrorBanner plane="diverge" />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getAllByText('Your Diverge session has expired.')).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('Re-authenticate'));
    expect(stepUpSpy).toHaveBeenCalledWith(DIVERGE_CELL);
    stepUpSpy.mockRestore();

    useSessionStore.getState().setLastError({
      kind: 'UNAUTHENTICATED',
      code: 'UNAUTHENTICATED',
      message: 'Expired again.',
      cellUrl: DIVERGE_CELL.apiBaseUrl,
      plane: 'diverge',
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: false,
    });
    expect(useSessionStore.getState().lastError).not.toBeNull();
    useSessionStore.getState().removeCell(DIVERGE_CELL.apiBaseUrl, qc);
    expect(useSessionStore.getState().lastError).toBeNull();
  });

  it('allows coexisting converge and diverge cells in the same region', () => {
    const qc = makeQueryClient();
    const store = useSessionStore.getState();
    store.addOrUpdateCell(CONVERGE_CELL, qc, true);
    store.addOrUpdateCell(DIVERGE_CELL, qc, false);

    expect(useSessionStore.getState().getActiveCellForPlane('converge')?.apiBaseUrl).toBe(
      CONVERGE_CELL.apiBaseUrl,
    );
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')?.apiBaseUrl).toBe(
      DIVERGE_CELL.apiBaseUrl,
    );
  });

  it('hides Diverge tab until a Diverge endpoint is paired and registers detail routes', () => {
    const registry = createPluginRegistry([divergePlugin]);
    expect(
      registry.getTabs({ activeCell: CONVERGE_CELL, pairedCells: [CONVERGE_CELL], isWeb: false }),
    ).toEqual([]);
    expect(
      registry
        .getTabs({
          activeCell: CONVERGE_CELL,
          pairedCells: [CONVERGE_CELL, DIVERGE_CELL],
          isWeb: false,
        })
        .map((t) => t.id),
    ).toEqual(['diverge']);

    expect(registry.matchRoute('diverge', 'envs/team-alpha/env-mr-42')?.params).toEqual({
      namespace: 'team-alpha',
      name: 'env-mr-42',
    });
    expect(registry.matchRoute('diverge', 'groups/team-alpha/grp-checkout')?.params).toEqual({
      namespace: 'team-alpha',
      name: 'grp-checkout',
    });
    expect(registry.matchRoute('diverge', 'tasks/team-alpha/task-fix-1')?.params).toEqual({
      namespace: 'team-alpha',
      name: 'task-fix-1',
    });
  });
});

describe('DivergeHubScreen & cross-plane run slot', () => {
  it('renders empty state and hides cross-plane slot when no Diverge endpoint is paired', async () => {
    const qc = makeQueryClient();
    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeHubScreen />
          <PluginSlots slot="run.detail.links" context={{ runId: 'wf-1' }} />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('No Diverge Endpoint Paired')).toBeTruthy();
    expect(screen.queryByText('DIVERGE SANDBOXES & PREVIEWS')).toBeNull();
  });

  it('correlates matched AgentTasks and PreviewGroups in DivergeRunLinkSlot and navigates to detail screens', async () => {
    (useDivergeAgentTasks as jest.Mock).mockReturnValue({
      data: {
        tasks: [
          {
            name: 'converge-run-42-agent',
            namespace: 'team-alpha',
            spec: { objective: 'Apply patch' },
            status: { phase: AgentTaskPhase.ACTIVE, iteration: 2, costUsd: '0.55' },
          },
          {
            name: 'unrelated-task',
            namespace: 'team-alpha',
            spec: { objective: 'Other work' },
            status: { phase: AgentTaskPhase.ACTIVE, iteration: 1, costUsd: '0.10' },
          },
        ],
      },
      isLoading: false,
    });
    (useDivergePreviewGroups as jest.Mock).mockReturnValue({
      data: {
        previewGroups: [
          {
            name: 'preview-billing',
            namespace: 'team-alpha',
            labels: { 'converge.divergedev.io/run-id': 'run-42' },
            status: {
              phase: 'Ready',
              serviceCount: 2,
              services: [{ name: 'api', phase: 'Ready', url: 'https://preview-42.example.com' }],
            },
          },
          {
            name: 'unrelated-group',
            namespace: 'team-alpha',
            labels: {},
            status: { phase: 'Ready', serviceCount: 1, services: [] },
          },
        ],
      },
      isLoading: false,
    });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <PluginSlots
            slot="run.detail.links"
            context={{ runId: 'factory-run-run-42', normalizedRunId: 'run-42' }}
          />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('converge-run-42-agent')).toBeTruthy();
    expect(screen.getByText('preview-billing')).toBeTruthy();
    expect(screen.queryByText('unrelated-task')).toBeNull();
    expect(screen.queryByText('unrelated-group')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Inspect task converge-run-42-agent'));
    expect(mockPush).toHaveBeenCalledWith('/p/diverge/tasks/team-alpha/converge-run-42-agent');

    await fireEvent.press(screen.getByLabelText('Inspect group preview-billing'));
    expect(mockPush).toHaveBeenCalledWith('/p/diverge/groups/team-alpha/preview-billing');
  });

  it('enforces identifier boundaries and authoritative labels in DivergeRunLinkSlot', async () => {
    (useDivergeAgentTasks as jest.Mock).mockReturnValue({
      data: {
        tasks: [
          {
            name: 'converge-run-420-agent',
            namespace: 'team-alpha',
            spec: { objective: 'Prefix collision task' },
            status: { phase: AgentTaskPhase.ACTIVE, iteration: 1, costUsd: '0.10' },
          },
          {
            name: 'run-420',
            namespace: 'team-alpha',
            spec: { objective: 'Exact collision task' },
            status: { phase: AgentTaskPhase.ACTIVE, iteration: 1, costUsd: '0.10' },
          },
        ],
      },
      isLoading: false,
    });
    (useDivergePreviewGroups as jest.Mock).mockReturnValue({
      data: {
        previewGroups: [
          {
            name: 'preview-run-42',
            namespace: 'team-alpha',
            labels: { 'converge.divergedev.io/run-id': 'run-420' },
            status: { phase: 'Ready', serviceCount: 1, services: [] },
          },
          {
            name: 'preview-run-420',
            namespace: 'team-alpha',
            labels: {},
            status: { phase: 'Ready', serviceCount: 1, services: [] },
          },
          {
            name: 'preview-myrun-42',
            namespace: 'team-alpha',
            labels: {},
            status: { phase: 'Ready', serviceCount: 1, services: [] },
          },
          {
            name: 'preview-run-42-api',
            namespace: 'team-alpha',
            labels: {},
            status: { phase: 'Ready', serviceCount: 1, services: [] },
          },
        ],
      },
      isLoading: false,
    });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <PluginSlots
            slot="run.detail.links"
            context={{ runId: 'factory-run-run-42', normalizedRunId: 'run-42' }}
          />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByText('converge-run-420-agent')).toBeNull();
    expect(screen.queryByText('run-420')).toBeNull();
    expect(screen.queryByText('preview-run-42')).toBeNull();
    expect(screen.queryByText('preview-run-420')).toBeNull();
    expect(screen.queryByText('preview-myrun-42')).toBeNull();
    expect(screen.getByText('preview-run-42-api')).toBeTruthy();
  });

  it('renders Environments, PreviewGroups, AgentTasks, Tunnels, Historical FinOps, Live badge, and fallback slot', async () => {
    const pauseAsync = jest.fn(async () => ({}));
    const guideAsync = jest.fn(async () => ({}));
    const deleteEnvAsync = jest.fn(async () => ({}));
    (usePauseDivergeTask as jest.Mock).mockReturnValue({ isPending: false, mutateAsync: pauseAsync });
    (useGuideDivergeTask as jest.Mock).mockReturnValue({ isPending: false, mutateAsync: guideAsync });
    (useDeleteEnvironment as jest.Mock).mockReturnValue({
      isPending: false,
      mutateAsync: deleteEnvAsync,
    });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeHubScreen />
          <PluginSlots slot="run.detail.links" context={{ runId: 'wf-unmatched' }} />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Diverge — Diverge US')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('env-mr-42')).toBeTruthy();
    expect(screen.getByText('DIVERGE SANDBOXES & PREVIEWS')).toBeTruthy();

    // SlideToConfirm guards DeleteEnvironment
    await fireEvent(screen.getByLabelText('Delete: delete env-mr-42'), 'accessibilityAction', {
      nativeEvent: { actionName: 'activate' },
    });
    expect(deleteEnvAsync).toHaveBeenCalledWith({ namespace: 'team-alpha', name: 'env-mr-42' });

    await fireEvent.press(screen.getByLabelText('Inspect env-mr-42'));
    expect(mockPush).toHaveBeenCalledWith('/p/diverge/envs/team-alpha/env-mr-42');

    await fireEvent.press(screen.getByLabelText('Inspect Diverge sandboxes and previews'));
    expect(mockPush).toHaveBeenCalledWith('/p/diverge/hub');

    await fireEvent.press(screen.getByText('PreviewGroups'));
    expect(screen.getByText('grp-checkout')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Inspect grp-checkout'));
    expect(mockPush).toHaveBeenCalledWith('/p/diverge/groups/team-alpha/grp-checkout');

    await fireEvent.press(screen.getByText('AgentTasks'));
    expect(screen.getByText('task-fix-1')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Pause task-fix-1'));
    expect(pauseAsync).toHaveBeenCalledWith({ namespace: 'team-alpha', name: 'task-fix-1' });

    await fireEvent.changeText(screen.getByLabelText('Guidance for task-fix-1'), 'Check edge case');
    await fireEvent.press(screen.getByLabelText('Send guidance to task-fix-1'));
    expect(guideAsync).toHaveBeenCalledWith({
      namespace: 'team-alpha',
      name: 'task-fix-1',
      message: 'Check edge case',
    });

    await fireEvent.press(screen.getByText('Tunnels'));
    expect(screen.getByText('api:8080')).toBeTruthy();
    expect(screen.getByText('ID: tun-abc-123')).toBeTruthy();

    await fireEvent.press(screen.getByText('FinOps'));
    expect(screen.getByText('Spend & Savings')).toBeTruthy();
    expect(screen.getByText(/Historical accrued: \$142\.30/)).toBeTruthy();
    expect(screen.getByText('Daily Cost Trend')).toBeTruthy();
    expect(screen.getByText('2026-12-21')).toBeTruthy();
    expect(screen.getByText('cluster-us-west')).toBeTruthy();
    expect(screen.getByText('env-old-9')).toBeTruthy();
    expect(screen.getByText('team-alpha')).toBeTruthy();
  });

  it('shows query errors with retry instead of empty states', async () => {
    const refetchEnvs = jest.fn(async () => ({}));
    (useDivergeEnvironments as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('permission denied'),
      refetch: refetchEnvs,
    });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeHubScreen />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByText('No environments found.')).toBeNull();
    expect(screen.getByText(/Failed to load environments: permission denied/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Retry loading environments'));
    expect(refetchEnvs).toHaveBeenCalledTimes(1);
  });

  it('preserves newer guidance draft typed while a previous send is in flight', async () => {
    let resolveGuide!: () => void;
    const guideAsync = jest.fn(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveGuide = () => resolve({});
        }),
    );
    (useGuideDivergeTask as jest.Mock).mockReturnValue({ isPending: false, mutateAsync: guideAsync });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeHubScreen />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    await fireEvent.press(screen.getByText('AgentTasks'));
    const input = screen.getByLabelText('Guidance for task-fix-1');
    await fireEvent.changeText(input, 'Draft A');
    await fireEvent.press(screen.getByLabelText('Send guidance to task-fix-1'));
    await fireEvent.changeText(input, 'Draft B');
    resolveGuide();
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByLabelText('Guidance for task-fix-1').props.value).toBe('Draft B');
  });
});

describe('Diverge detail screens', () => {
  it('renders HookJobs and triggers RetryHook on DivergeEnvDetailScreen', async () => {
    const retryAsync = jest.fn(async () => ({}));
    (useRetryDivergeHook as jest.Mock).mockReturnValue({ isPending: false, mutateAsync: retryAsync });

    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeEnvDetailScreen
            pluginId="diverge"
            path="envs/team-alpha/env-mr-42"
            params={{ namespace: 'team-alpha', name: 'env-mr-42' }}
          />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('env-mr-42')).toBeTruthy();
    expect(screen.getByText('HookJobs')).toBeTruthy();
    expect(screen.getByText('migrate-1 (migration)')).toBeTruthy();
    expect(screen.getByText('starting api server')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Retry hook migration'));
    expect(retryAsync).toHaveBeenCalledWith({
      namespace: 'team-alpha',
      environmentName: 'env-mr-42',
      hookType: 'migration',
    });
  });

  it('renders services on DivergeGroupDetailScreen', async () => {
    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeGroupDetailScreen
            pluginId="diverge"
            path="groups/team-alpha/grp-checkout"
            params={{ namespace: 'team-alpha', name: 'grp-checkout' }}
          />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('grp-checkout')).toBeTruthy();
    expect(screen.getByText('Owner: alice')).toBeTruthy();
    expect(screen.getByText('api')).toBeTruthy();
  });

  it('renders live log lines on DivergeTaskDetailScreen', async () => {
    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Diverge Remote" plugins={[divergePlugin]}>
          <DivergeTaskDetailScreen
            pluginId="diverge"
            path="tasks/team-alpha/task-fix-1"
            params={{ namespace: 'team-alpha', name: 'task-fix-1' }}
          />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('task-fix-1')).toBeTruthy();
    expect(screen.getByText('Fix retry timeout')).toBeTruthy();
    expect(screen.getByText('step 1: cloned repository')).toBeTruthy();
    expect(screen.getByText('step 2: running tests')).toBeTruthy();
  });
});
