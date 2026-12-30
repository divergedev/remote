import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RemoteAppProvider, useSessionStore } from '@divergedev/remote-core';
import {
  convergePlugin,
  InboxScreen,
  useActionInbox,
  useCallerIdentity,
  useControlTask,
  useSteerTask,
} from '@divergedev/remote-plugin-converge';
import {
  divergePlugin,
  DivergeEnvDetailScreen,
  DivergeRunLinkSlot,
  useDeleteEnvironment,
  useDivergeAgentTasks,
  useDivergeCostSummary,
  useDivergeEnvLogStream,
  useDivergeEnvironment,
  useDivergeEnvironments,
  useDivergeHookJobs,
  useDivergePreviewGroups,
  useExtendEnvironmentTTL,
  useRetryDivergeHook,
  useWakeEnvironment,
} from '@divergedev/remote-plugin-diverge';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries');
  return {
    ...actual,
    useActionInbox: jest.fn(),
    useCallerIdentity: jest.fn(),
    useControlTask: jest.fn(),
    useSteerTask: jest.fn(),
  };
});

jest.mock('@divergedev/remote-plugin-diverge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-diverge/api/queries');
  return {
    ...actual,
    useDivergeEnvironment: jest.fn(),
    useDivergeEnvironments: jest.fn(),
    useDivergeHookJobs: jest.fn(),
    useDivergeCostSummary: jest.fn(),
    useDivergeAgentTasks: jest.fn(),
    useDivergePreviewGroups: jest.fn(),
    useExtendEnvironmentTTL: jest.fn(),
    useDeleteEnvironment: jest.fn(),
    useRetryDivergeHook: jest.fn(),
    useWakeEnvironment: jest.fn(),
    useDivergeEnvLogStream: jest.fn(),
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
  scopes: ['openid'],
  redirectUri: 'https://diverge.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Diverge US',
};

const makeTs = (ms: number) => ({
  seconds: BigInt(Math.floor(ms / 1000)),
  nanos: 0,
});

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderWithPlugins(ui: React.ReactElement) {
  const qc = makeQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <RemoteAppProvider appName="Converge" plugins={[convergePlugin, divergePlugin]}>
        {ui}
      </RemoteAppProvider>
    </QueryClientProvider>,
  );
}

const mockWakeMutateAsync = jest.fn();
const mockControlMutateAsync = jest.fn();
const mockSteerMutateAsync = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  const qc = makeQueryClient();
  useSessionStore.setState({
    pairedCells: [],
    activeCellUrl: null,
    principalId: null,
    lastError: null,
    orgPolicy: {},
  });
  useSessionStore.getState().addOrUpdateCell(CONVERGE_CELL, qc, true);
  useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, false);

  (useWakeEnvironment as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockWakeMutateAsync.mockResolvedValue({ status: 'waking' }),
  });
  (useExtendEnvironmentTTL as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: jest.fn().mockResolvedValue({}),
  });
  (useDeleteEnvironment as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: jest.fn().mockResolvedValue({}),
  });
  (useRetryDivergeHook as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: jest.fn().mockResolvedValue({}),
  });
  (useDivergeHookJobs as jest.Mock).mockReturnValue({
    data: { jobs: [] },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  (useDivergeEnvLogStream as jest.Mock).mockReturnValue({
    lines: [],
    connected: false,
    error: null,
    clear: jest.fn(),
  });
  (useDivergeCostSummary as jest.Mock).mockReturnValue({
    data: { byNamespace: [] },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
  (useDivergeAgentTasks as jest.Mock).mockReturnValue({
    data: { tasks: [] },
    isLoading: false,
    isError: false,
  });
  (useDivergePreviewGroups as jest.Mock).mockReturnValue({
    data: { previewGroups: [] },
    isLoading: false,
    isError: false,
  });
  (useDivergeEnvironments as jest.Mock).mockReturnValue({
    data: { environments: [] },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useCallerIdentity as jest.Mock).mockReturnValue({
    data: {
      capabilities: {
        canSteerTask: true,
        elevationHints: {},
      },
    },
    isLoading: false,
    isError: false,
  });
  (useControlTask as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockControlMutateAsync.mockResolvedValue({ applied: true }),
  });
  (useSteerTask as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockSteerMutateAsync.mockResolvedValue({ applied: true }),
  });
});

describe('Mobile Wake Preview', () => {
  it('shows Wake Preview for hibernated environment, wakes it, and switches to Open Preview when awake', async () => {
    const hibernatedEnv = {
      name: 'pr-42',
      namespace: 'previews',
      annotations: {},
      status: {
        phase: 'Running',
        url: 'https://pr-42.preview.example.com',
        services: ['api'],
        hibernatedAt: makeTs(Date.now() - 60_000),
      },
    };
    const awakeEnv = {
      ...hibernatedEnv,
      status: {
        phase: 'Running',
        url: 'https://pr-42.preview.example.com',
        services: ['api'],
        hibernatedAt: undefined,
      },
    };

    (useDivergeEnvironment as jest.Mock).mockReturnValue({
      data: { environment: hibernatedEnv },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const { rerender } = await renderWithPlugins(
      <DivergeEnvDetailScreen params={{ namespace: 'previews', name: 'pr-42' }} />,
    );

    const wakeBtn = screen.getByLabelText('Wake preview for pr-42');
    expect(wakeBtn).toBeTruthy();
    fireEvent.press(wakeBtn);

    await waitFor(() => {
      expect(mockWakeMutateAsync).toHaveBeenCalledWith({
        namespace: 'previews',
        name: 'pr-42',
      });
    });

    expect(screen.getByText('Waking…')).toBeTruthy();

    (useDivergeEnvironment as jest.Mock).mockReturnValue({
      data: { environment: awakeEnv },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    await rerender(
      <QueryClientProvider client={makeQueryClient()}>
        <RemoteAppProvider appName="Converge" plugins={[convergePlugin, divergePlugin]}>
          <DivergeEnvDetailScreen params={{ namespace: 'previews', name: 'pr-42' }} />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Open preview for pr-42')).toBeTruthy();
    });
  });

  it('correlates hibernated Diverge environment in DivergeRunLinkSlot and triggers wake', async () => {
    (useDivergeEnvironments as jest.Mock).mockReturnValue({
      data: {
        environments: [
          {
            name: 'env-run-77',
            namespace: 'previews',
            labels: { 'converge.divergedev.io/run-id': 'run-77' },
            annotations: {},
            status: {
              phase: 'Running',
              url: 'https://env-run-77.preview.example.com',
              hibernatedAt: makeTs(Date.now() - 120_000),
            },
          },
        ],
      },
      isLoading: false,
      isError: false,
    });

    await renderWithPlugins(
      <DivergeRunLinkSlot context={{ runId: 'factory-run-run-77' }} />,
    );

    const wakeBtn = screen.getByLabelText('Wake preview for env-run-77');
    fireEvent.press(wakeBtn);

    await waitFor(() => {
      expect(mockWakeMutateAsync).toHaveBeenCalledWith({
        namespace: 'previews',
        name: 'env-run-77',
      });
    });
  });

  it('does not correlate unlabeled environments by name prefix in DivergeRunLinkSlot', async () => {
    (useDivergeEnvironments as jest.Mock).mockReturnValue({
      data: {
        environments: [
          {
            name: 'env-run-77-2',
            namespace: 'previews',
            labels: {},
            annotations: {},
            status: {
              phase: 'Running',
              url: 'https://env-run-77-2.preview.example.com',
              hibernatedAt: makeTs(Date.now() - 120_000),
            },
          },
        ],
      },
      isLoading: false,
      isError: false,
    });

    await renderWithPlugins(
      <DivergeRunLinkSlot context={{ runId: 'factory-run-run-77' }} />,
    );

    expect(screen.queryByLabelText('Wake preview for env-run-77-2')).toBeNull();
  });
});

describe('Sub-30s Mobile Inbox Triage', () => {
  const sampleItems = [
    {
      run: {
        workflowId: 'wf-esc-1',
        missionId: 'm-1',
        repoPath: 'org/service-a',
        state: 'ESCALATED',
        waitingOn: 'oncall',
        headSha: 'abc123',
        updatedAt: makeTs(Date.UTC(2026, 11, 25, 10, 0, 0)),
      },
      requiredAction: 'escalate',
      waitingOn: 'oncall',
      since: makeTs(Date.UTC(2026, 11, 25, 10, 0, 0)),
    },
    {
      run: {
        workflowId: 'wf-paused-2',
        missionId: 'm-2',
        repoPath: 'org/service-b',
        state: 'PAUSED',
        waitingOn: 'reviewer',
        headSha: 'def456',
        updatedAt: makeTs(Date.UTC(2026, 11, 25, 11, 0, 0)),
      },
      requiredAction: 'review',
      waitingOn: 'reviewer',
      since: makeTs(Date.UTC(2026, 11, 25, 11, 0, 0)),
    },
  ];

  it('renders summary strip, filters items, triggers Pause/Resume, and blocks sensitive Quick Steer', async () => {
    (useActionInbox as jest.Mock).mockReturnValue({
      items: sampleItems,
      totalCount: sampleItems.length,
      summary: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: jest.fn(),
      isLoading: false,
      isRefetching: false,
      refetch: jest.fn(),
    });

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('2 awaiting')).toBeTruthy();
    expect(screen.getByText('1 escalated')).toBeTruthy();
    expect(screen.getByText('1 paused')).toBeTruthy();

    // Filter to Escalated
    await fireEvent.press(screen.getByLabelText('Filter inbox by Escalated'));
    await waitFor(() => {
      expect(screen.getByText('wf-esc-1')).toBeTruthy();
      expect(screen.queryByText('wf-paused-2')).toBeNull();
    });

    // Inline Pause
    await fireEvent.press(screen.getByLabelText('Pause wf-esc-1'));
    await waitFor(() => {
      expect(mockControlMutateAsync).toHaveBeenCalledWith({
        missionId: 'm-1',
        workflowId: 'wf-esc-1',
        action: 'pause',
        reason: 'Paused from mobile inbox',
        expectedHeadSha: 'abc123',
      });
    });

    // Inline Quick Steer DLP fail-closed check
    await fireEvent.press(screen.getByLabelText('Quick steer wf-esc-1'));
    await fireEvent.changeText(
      screen.getByLabelText('Steering instructions for wf-esc-1'),
      'use token glpat-secret123456789',
    );
    await fireEvent.press(screen.getByLabelText('Send steer for wf-esc-1'));

    await waitFor(() => {
      expect(screen.getByText(/Blocked before sending:.*secret_token_pattern/)).toBeTruthy();
    });
    expect(mockSteerMutateAsync).not.toHaveBeenCalled();

    // Valid Quick Steer succeeds
    await fireEvent.changeText(
      screen.getByLabelText('Steering instructions for wf-esc-1'),
      'Retry with stricter timeout on integration test.',
    );
    await fireEvent.press(screen.getByLabelText('Send steer for wf-esc-1'));

    await waitFor(() => {
      expect(mockSteerMutateAsync).toHaveBeenCalledWith({
        missionId: 'm-1',
        workflowId: 'wf-esc-1',
        expectedHeadSha: 'abc123',
        instructions: 'Retry with stricter timeout on integration test.',
      });
    });

    // Filter to Paused and inline Resume
    await fireEvent.press(screen.getByLabelText('Filter inbox by Paused'));
    await waitFor(() => {
      expect(screen.getByText('wf-paused-2')).toBeTruthy();
      expect(screen.queryByText('wf-esc-1')).toBeNull();
    });

    await fireEvent.press(screen.getByLabelText('Resume wf-paused-2'));
    await waitFor(() => {
      expect(mockControlMutateAsync).toHaveBeenCalledWith({
        missionId: 'm-2',
        workflowId: 'wf-paused-2',
        action: 'resume',
        reason: 'Resumed from mobile inbox',
        expectedHeadSha: 'def456',
      });
    });
  });

  it('shows server-side summary totals, full UTC oldest timestamp, pagination, and External MR controls', async () => {
    const mockFetchNextPage = jest.fn().mockResolvedValue({});
    const extItems = [
      {
        run: {
          workflowId: 'adopt-org-api-mr-42',
          repoPath: 'org/api',
          kind: 'adopt_external_change',
          origin: 'external',
          state: 'ESCALATED',
          changeUrl: 'https://example.com/org/api/-/merge_requests/42',
          updatedAt: makeTs(Date.UTC(2026, 11, 29, 5, 6, 16)),
        },
        requiredAction: 'review_mr',
        waitingOn: '',
        reasonCode: 'ci_failed',
        since: makeTs(Date.UTC(2026, 11, 29, 5, 6, 16)),
      },
      {
        run: {
          workflowId: 'adopt-org-web-mr-7',
          repoPath: 'org/web',
          kind: 'adopt_external_change',
          origin: 'external',
          state: 'ESCALATED',
          changeUrl: 'javascript:alert(1)',
          updatedAt: makeTs(Date.UTC(2026, 11, 29, 4, 0, 0)),
        },
        requiredAction: 'review_mr',
        waitingOn: '',
        reasonCode: 'review_timeout',
        since: makeTs(Date.UTC(2026, 11, 29, 4, 0, 0)),
      },
    ];

    (useActionInbox as jest.Mock).mockReturnValue({
      items: extItems,
      totalCount: 125,
      summary: {
        totalCount: 125,
        escalatedCount: 2,
        approvalsCount: 1,
        pausedCount: 1,
        externalCount: 121,
        oldestSince: makeTs(Date.UTC(2026, 11, 28, 3, 1, 0)),
      },
      hasNextPage: true,
      isFetchingNextPage: false,
      fetchNextPage: mockFetchNextPage,
      isLoading: false,
      isRefetching: false,
      refetch: jest.fn(),
    });

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('125 awaiting')).toBeTruthy();
    expect(screen.getByText('2 escalated')).toBeTruthy();
    expect(screen.getByText('1 approvals')).toBeTruthy();
    expect(screen.getByText('1 paused')).toBeTruthy();
    expect(screen.getByText('121 external MRs')).toBeTruthy();
    expect(screen.getByText('Showing 2 of 125')).toBeTruthy();
    expect(screen.getByText('Oldest: 2026-12-28 03:01 UTC')).toBeTruthy();

    expect(screen.getAllByText('EXTERNAL MR')).toHaveLength(2);
    expect(screen.getByText('Reason: ci_failed')).toBeTruthy();
    expect(screen.getByLabelText('Open MR for adopt-org-api-mr-42')).toBeTruthy();
    expect(screen.queryByLabelText('Open MR for adopt-org-web-mr-7')).toBeNull();

    // Exited external ESCALATED runs must not show Pause / Quick Steer
    expect(screen.queryByLabelText('Pause adopt-org-api-mr-42')).toBeNull();
    expect(screen.queryByLabelText('Quick steer adopt-org-api-mr-42')).toBeNull();

    // Load more triggers pagination
    await fireEvent.press(screen.getByLabelText('Load more inbox items'));
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);

    // Switching to External MRs requests server-side filter
    await fireEvent.press(screen.getByLabelText('Filter inbox by External MRs'));
    await waitFor(() => {
      expect(useActionInbox).toHaveBeenLastCalledWith({ limit: 50, filter: 'external' });
    });
  });

  it('shows retry alert on query error instead of empty inbox state', async () => {
    const mockRefetch = jest.fn().mockResolvedValue({});
    (useActionInbox as jest.Mock).mockReturnValue({
      items: [],
      totalCount: 0,
      summary: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: jest.fn(),
      isLoading: false,
      isRefetching: false,
      isError: true,
      error: new Error('network unavailable'),
      refetch: mockRefetch,
    });

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('network unavailable')).toBeTruthy();
    expect(screen.queryByText('No runs are currently waiting on human action in your scope.')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Retry loading inbox'));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('retains loaded items and shows retry alert on pagination error', async () => {
    const mockFetchNextPage = jest.fn().mockResolvedValue({});
    (useActionInbox as jest.Mock).mockReturnValue({
      items: sampleItems,
      totalCount: 60,
      summary: {
        totalCount: 60,
        escalatedCount: 1,
        approvalsCount: 0,
        pausedCount: 1,
        externalCount: 58,
        oldestSince: makeTs(Date.UTC(2026, 11, 25, 10, 0, 0)),
      },
      hasNextPage: true,
      isFetchingNextPage: false,
      isFetchNextPageError: true,
      fetchNextPage: mockFetchNextPage,
      isLoading: false,
      isRefetching: false,
      isError: true,
      error: new Error('page fetch failed'),
      refetch: jest.fn(),
    });

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('wf-esc-1')).toBeTruthy();
    expect(screen.getByText('page fetch failed')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Retry loading inbox'));
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('hides Open MR link when orgPolicy.disableExternalLinks is enabled', async () => {
    useSessionStore.setState({ orgPolicy: { disableExternalLinks: true } });
    (useActionInbox as jest.Mock).mockReturnValue({
      items: [
        {
          run: {
            workflowId: 'adopt-org-api-mr-99',
            repoPath: 'org/api',
            kind: 'adopt_external_change',
            origin: 'external',
            state: 'ESCALATED',
            changeUrl: 'https://example.com/org/api/-/merge_requests/99',
            updatedAt: makeTs(Date.UTC(2026, 11, 29, 5, 6, 16)),
          },
          requiredAction: 'review_mr',
          waitingOn: '',
          reasonCode: 'ci_failed',
          since: makeTs(Date.UTC(2026, 11, 29, 5, 6, 16)),
        },
      ],
      totalCount: 1,
      summary: {
        totalCount: 1,
        escalatedCount: 0,
        approvalsCount: 0,
        pausedCount: 0,
        externalCount: 1,
        oldestSince: makeTs(Date.UTC(2026, 11, 29, 5, 6, 16)),
      },
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: jest.fn(),
      isLoading: false,
      isRefetching: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('adopt-org-api-mr-99')).toBeTruthy();
    expect(screen.queryByLabelText('Open MR for adopt-org-api-mr-99')).toBeNull();
  });

  it('disables Load more during refresh and Refresh during pagination', async () => {
    const mockFetchNextPage = jest.fn().mockResolvedValue({});
    const mockRefetch = jest.fn().mockResolvedValue({});

    (useActionInbox as jest.Mock).mockReturnValue({
      items: sampleItems,
      totalCount: 60,
      summary: {
        totalCount: 60,
        escalatedCount: 1,
        approvalsCount: 0,
        pausedCount: 1,
        externalCount: 58,
        oldestSince: makeTs(Date.UTC(2026, 11, 25, 10, 0, 0)),
      },
      hasNextPage: true,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: mockFetchNextPage,
      isLoading: false,
      isRefetching: true,
      isError: false,
      error: null,
      refetch: mockRefetch,
    });

    const view = await renderWithPlugins(<InboxScreen />);
    await fireEvent.press(screen.getByLabelText('Load more inbox items'));
    expect(mockFetchNextPage).not.toHaveBeenCalled();

    (useActionInbox as jest.Mock).mockReturnValue({
      items: sampleItems,
      totalCount: 60,
      summary: {
        totalCount: 60,
        escalatedCount: 1,
        approvalsCount: 0,
        pausedCount: 1,
        externalCount: 58,
        oldestSince: makeTs(Date.UTC(2026, 11, 25, 10, 0, 0)),
      },
      hasNextPage: true,
      isFetchingNextPage: true,
      isFetchNextPageError: false,
      fetchNextPage: mockFetchNextPage,
      isLoading: false,
      isRefetching: false,
      isError: false,
      error: null,
      refetch: mockRefetch,
    });

    view.unmount();
    await renderWithPlugins(<InboxScreen />);
    await fireEvent.press(screen.getByLabelText('Refresh Inbox'));
    expect(mockRefetch).not.toHaveBeenCalled();
  });
});
