import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { RemoteAppProvider, useSessionStore } from '@divergedev/remote-core';
import {
  convergePlugin,
  FloorScreen,
  InboxScreen,
  useActionInbox,
  useCallerIdentity,
  useControlFlags,
  useFactorySummary,
  useResetCanaryCircuit,
  useRuns,
  useSetControlFlags,
  WarRoomScreen,
} from '@divergedev/remote-plugin-converge';
import {
  divergePlugin,
  useDivergeCostSummary,
  useDivergeEnvironments,
  useExtendEnvironmentTTL,
} from '@divergedev/remote-plugin-diverge';

const mockPush = jest.fn();
let mockRouteParams: { id?: string } = { id: 'inc-101' };

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries');
  return {
    ...actual,
    useCallerIdentity: jest.fn(),
    useFactorySummary: jest.fn(),
    useControlFlags: jest.fn(),
    useRuns: jest.fn(),
    useActionInbox: jest.fn(),
    useEconomicsRollup: jest.fn(() => ({ data: undefined, isLoading: false, isError: false, error: null, refetch: jest.fn() })),
    useSetControlFlags: jest.fn(),
    useResetCanaryCircuit: jest.fn(),
  };
});

jest.mock('@divergedev/remote-plugin-diverge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-diverge/api/queries');
  return {
    ...actual,
    useDivergeEnvironments: jest.fn(),
    useDivergeCostSummary: jest.fn(),
    useExtendEnvironmentTTL: jest.fn(),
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

const mockSetFlagsMutate = jest.fn();
const mockResetCanaryMutate = jest.fn();
const mockExtendTtlMutate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = { id: 'inc-101' };

  const qc = makeQueryClient();
  useSessionStore.setState({
    pairedCells: [],
    activeCellUrl: null,
    principalId: null,
    lastError: null,
  });
  useSessionStore.getState().addOrUpdateCell(CONVERGE_CELL, qc, true);

  (useCallerIdentity as jest.Mock).mockReturnValue({
    data: {
      capabilities: {
        canWriteFlags: true,
        canResetCanary: true,
        elevationHints: {},
      },
    },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useFactorySummary as jest.Mock).mockReturnValue({
    data: {
      activeRuns: 3,
      queuedRuns: 1,
      waitingApprovalRuns: 2,
      pausedRuns: 4,
      escalatedRuns: 1,
      mergedRuns: 8,
      failedRuns: 2,
      canaryCircuitOpen: true,
      controlFlags: { paused: false, autoMergePaused: true },
    },
    isLoading: false,
    isRefetching: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useControlFlags as jest.Mock).mockReturnValue({
    data: { paused: false, autoMergePaused: true },
    isLoading: false,
    isRefetching: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useRuns as jest.Mock).mockReturnValue({
    data: [
      { workflowId: 'wf-run-1', repoPath: 'org/api', state: 'RUNNING', updatedAt: makeTs(1735000000000) },
      { workflowId: 'wf-paused-1', repoPath: 'org/web', state: 'PAUSED', updatedAt: makeTs(1735000000000) },
      { workflowId: 'wf-failed-1', repoPath: 'org/api', state: 'FAILED', updatedAt: makeTs(1735000000000) },
      { workflowId: 'wf-esc-1', repoPath: 'org/worker', state: 'ESCALATED', updatedAt: makeTs(1735000000000) },
    ],
    isLoading: false,
    isRefetching: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useActionInbox as jest.Mock).mockReturnValue({
    items: [
      {
        run: { workflowId: 'wf-inbox-1', repoPath: 'org/api', state: 'WAITING_APPROVAL', waitingOn: 'reviewer' },
        waitingOn: 'reviewer',
        requiredAction: 'approve',
        since: makeTs(1735000000000),
      },
    ],
    totalCount: 1,
    summary: {
      totalCount: 1,
      escalatedCount: 0,
      approvalsCount: 1,
      pausedCount: 0,
      externalCount: 0,
      oldestSince: makeTs(1735000000000),
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
    isLoading: false,
    isRefetching: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useSetControlFlags as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockSetFlagsMutate.mockResolvedValue({}),
  });

  (useResetCanaryCircuit as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockResetCanaryMutate.mockResolvedValue({}),
  });

  const soonMs = Date.now() + 30 * 60 * 1000;
  (useDivergeEnvironments as jest.Mock).mockReturnValue({
    data: {
      environments: [
        {
          namespace: 'team-alpha',
          name: 'env-broken',
          status: { phase: 'Failed' },
        },
        {
          namespace: 'team-alpha',
          name: 'env-expiring',
          status: { phase: 'Ready', expiresAt: makeTs(soonMs) },
        },
        {
          namespace: 'team-alpha',
          name: 'env-healthy',
          status: { phase: 'Ready', expiresAt: makeTs(Date.now() + 10 * 60 * 60 * 1000) },
        },
      ],
    },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useDivergeCostSummary as jest.Mock).mockReturnValue({
    data: {
      byNamespace: [
        {
          namespace: 'team-alpha',
          activeEnvironments: 3,
          budgetUtilizationPercent: 92,
          budgetWarning: true,
          warningReason: 'Approaching monthly quota.',
        },
      ],
    },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });

  (useExtendEnvironmentTTL as jest.Mock).mockReturnValue({
    isPending: false,
    mutateAsync: mockExtendTtlMutate.mockResolvedValue({}),
  });
});

describe('WarRoomScreen', () => {
  it('renders blast radius, canary/flags status, incident slot, and requires reason for SlideToConfirm', async () => {
    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, false);

    await renderWithPlugins(<WarRoomScreen />);

    expect(screen.getByText('Incident War Room')).toBeTruthy();
    expect(screen.getByText(/Incident: inc-101/)).toBeTruthy();
    expect(screen.getByText(/Target: Converge US/)).toBeTruthy();
    expect(screen.getByText('Factory: ACTIVE')).toBeTruthy();
    expect(screen.getByText('Auto-Merge: PAUSED')).toBeTruthy();
    expect(screen.getByText('Canary Breaker: OPEN')).toBeTruthy();
    expect(screen.getByText(/4 recent runs across 3 repos/)).toBeTruthy();
    expect(screen.getByText('wf-esc-1')).toBeTruthy();
    expect(screen.getByText('wf-failed-1')).toBeTruthy();

    // Diverge incident.detail.sections slot mounted
    expect(screen.getByText('Diverge Environment Health')).toBeTruthy();
    expect(screen.getByText('env-broken')).toBeTruthy();
    expect(screen.getByText('env-expiring')).toBeTruthy();
    expect(screen.queryByText('env-healthy')).toBeNull();
    expect(screen.getByText('Budget warning: team-alpha')).toBeTruthy();

    // Single press or missing reason does NOT mutate
    const freezeBtn = screen.getByLabelText('Freeze: Freeze Factory');
    await fireEvent(freezeBtn, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(mockSetFlagsMutate).not.toHaveBeenCalled();

    const resetBtn = screen.getByLabelText('Reset: Reset Canary Circuit');
    await fireEvent(resetBtn, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(mockResetCanaryMutate).not.toHaveBeenCalled();

    // Providing audit reason enables confirmation via explicit activate action
    await fireEvent.changeText(
      screen.getByLabelText('Reason for factory freeze / resume'),
      'mitigating inc-101',
    );
    await fireEvent(freezeBtn, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(mockSetFlagsMutate).toHaveBeenCalledWith({
      paused: true,
      autoMergePaused: true,
      reason: 'mitigating inc-101',
    });

    await fireEvent.changeText(
      screen.getByLabelText('Reason for resetting canary circuit'),
      'verified recovery',
    );
    await fireEvent(resetBtn, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(mockResetCanaryMutate).toHaveBeenCalledWith('verified recovery');
  });

  it('hides Diverge incident slot and makes zero Diverge queries when unpaired', async () => {
    await renderWithPlugins(<WarRoomScreen />);

    expect(screen.queryByText('Diverge Environment Health')).toBeNull();
    expect(useDivergeEnvironments).not.toHaveBeenCalled();
    expect(useDivergeCostSummary).not.toHaveBeenCalled();
  });

  it('disables containment actions when capabilities are missing', async () => {
    (useCallerIdentity as jest.Mock).mockReturnValue({
      data: {
        capabilities: {
          canWriteFlags: false,
          canResetCanary: false,
          elevationHints: {
            'flags:write': 'Requires operator role',
            'canary:reset': 'Requires release manager role',
          },
        },
      },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    await renderWithPlugins(<WarRoomScreen />);

    await fireEvent.changeText(
      screen.getByLabelText('Reason for factory freeze / resume'),
      'test reason',
    );
    await fireEvent.press(screen.getByLabelText('Freeze: Freeze Factory'));
    expect(mockSetFlagsMutate).not.toHaveBeenCalled();
    expect(screen.getByText('Requires operator role')).toBeTruthy();
    expect(screen.getByText('Requires release manager role')).toBeTruthy();
  });
});

describe('InboxScreen unified inbox.sections slot', () => {
  it('issues zero Diverge queries and hides section when no Diverge cell is paired', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText('Action Inbox')).toBeTruthy();
    expect(screen.getByText('wf-inbox-1')).toBeTruthy();
    expect(screen.queryByText(/DIVERGE ATTENTION/)).toBeNull();
    expect(useDivergeEnvironments).not.toHaveBeenCalled();
    expect(useDivergeCostSummary).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('renders Diverge expiring/failed environments, budget warnings, and +2h TTL action when paired', async () => {
    const qc = makeQueryClient();
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, false);

    await renderWithPlugins(<InboxScreen />);

    expect(screen.getByText(/DIVERGE ATTENTION — Diverge US/)).toBeTruthy();
    expect(screen.getByText('env-broken')).toBeTruthy();
    expect(screen.getByText('env-expiring')).toBeTruthy();
    expect(screen.queryByText('env-healthy')).toBeNull();
    expect(screen.getByText('Budget warning: team-alpha')).toBeTruthy();
    expect(screen.getByText('Approaching monthly quota.')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Extend TTL for env-expiring'));
    expect(mockExtendTtlMutate).toHaveBeenCalledWith({
      namespace: 'team-alpha',
      name: 'env-expiring',
      hours: 2,
    });
  });
});

describe('FloorScreen pausedRuns KPI and state filters', () => {
  it('displays pausedRuns KPI and filters runs by All, Running, Paused, and Failed', async () => {
    await renderWithPlugins(<FloorScreen />);

    expect(screen.getAllByText('Paused').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('4')).toBeTruthy();

    expect(screen.getByText('wf-run-1')).toBeTruthy();
    expect(screen.getByText('wf-paused-1')).toBeTruthy();
    expect(screen.getByText('wf-failed-1')).toBeTruthy();
    expect(screen.getByText('wf-esc-1')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Filter runs: Running'));
    expect(screen.getByText('wf-run-1')).toBeTruthy();
    expect(screen.queryByText('wf-paused-1')).toBeNull();
    expect(screen.queryByText('wf-failed-1')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Filter runs: Paused'));
    expect(screen.getByText('wf-paused-1')).toBeTruthy();
    expect(screen.queryByText('wf-run-1')).toBeNull();
    expect(screen.queryByText('wf-failed-1')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Filter runs: Failed'));
    expect(screen.getByText('wf-failed-1')).toBeTruthy();
    expect(screen.queryByText('wf-run-1')).toBeNull();
    expect(screen.queryByText('wf-paused-1')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Filter runs: All'));
    expect(screen.getByText('wf-run-1')).toBeTruthy();
    expect(screen.getByText('wf-paused-1')).toBeTruthy();
    expect(screen.getByText('wf-failed-1')).toBeTruthy();
    expect(screen.getByText('wf-esc-1')).toBeTruthy();
  });
});
