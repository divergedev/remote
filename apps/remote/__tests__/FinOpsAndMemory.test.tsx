import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import { RemoteAppProvider } from '@divergedev/remote-core';
import {
  convergePlugin,
  EconomicsSummaryCard,
  FailureMemoryCard,
  useEconomicsRollup,
  useFailureMemories,
} from '@divergedev/remote-plugin-converge';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries');
  return {
    ...actual,
    useEconomicsRollup: jest.fn(),
    useFailureMemories: jest.fn(),
  };
});

async function renderWithProvider(node: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return await render(
    <QueryClientProvider client={qc}>
      <RemoteAppProvider appName="Diverge Remote" plugins={[convergePlugin]}>
        {node}
      </RemoteAppProvider>
    </QueryClientProvider>,
  );
}

describe('EconomicsSummaryCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders KPIs, repo breakdown, and switches between 7d and 30d windows', async () => {
    (useEconomicsRollup as jest.Mock).mockReturnValue({
      data: {
        dataRegion: 'us',
        recordsSkipped: 1,
        total: {
          runCount: 5,
          mergedCount: 4,
          totalLlmCostUsd: 8.0,
          totalSandboxComputeUsd: 1.5,
          totalPreviewComputeUsd: 0.5,
          totalCombinedCostUsd: 10.0,
          costPerMergedRunUsd: 2.5,
          avgPromptCacheHitRatio: 0.725,
          revertRate: 0.25,
          humanTouchRate: 0.2,
        },
        byRepo: {
          'acme/api': {
            runCount: 3,
            mergedCount: 3,
            totalCombinedCostUsd: 7.0,
          },
          'acme/web': {
            runCount: 2,
            mergedCount: 1,
            totalCombinedCostUsd: 3.0,
          },
        },
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await renderWithProvider(<EconomicsSummaryCard />);

    expect(screen.getByText('FinOps Unit Economics')).toBeTruthy();
    expect(screen.getByText('US')).toBeTruthy();
    expect(screen.getByText('$2.50')).toBeTruthy();
    expect(screen.getByText('$10.00')).toBeTruthy();
    expect(screen.getByText('72.5%')).toBeTruthy();
    expect(screen.getByText('25.0%')).toBeTruthy();
    expect(screen.getByText('20.0%')).toBeTruthy();
    expect(screen.getByText('4 / 5')).toBeTruthy();
    expect(screen.getByText('acme/api')).toBeTruthy();
    expect(screen.getByText(/1 record\(s\) skipped/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('FinOps window: 30d'));
    const calls = (useEconomicsRollup as jest.Mock).mock.calls;
    const lastParams = calls[calls.length - 1][0];
    const diffDays =
      (Date.parse(lastParams.endDate) - Date.parse(lastParams.startDate)) / (24 * 60 * 60 * 1000) + 1;
    expect(diffDays).toBe(30);
  });

  it('shows non-alarming notice when unimplemented', async () => {
    (useEconomicsRollup as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ConnectError('economics provider not configured', Code.Unimplemented),
      refetch: jest.fn(),
    });
    await renderWithProvider(<EconomicsSummaryCard />);
    expect(screen.getByText('FinOps telemetry not enabled on this cell.')).toBeTruthy();
  });

  it('shows retry button on real errors', async () => {
    const refetch = jest.fn();
    (useEconomicsRollup as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('network timeout'),
      refetch,
    });
    await renderWithProvider(<EconomicsSummaryCard />);
    expect(screen.getByText(/Failed to load FinOps rollup: network timeout/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Retry FinOps rollup'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe('FailureMemoryCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders memories, region badge, and toggles Graduation Candidates filter', async () => {
    (useFailureMemories as jest.Mock).mockReturnValue({
      data: {
        dataRegion: 'us',
        totalPreventedRetries: 4,
        graduationCandidateCount: 1,
        memories: [
          {
            memoryId: 'fm-1',
            repoScope: 'acme/api',
            toolName: 'ci',
            errorSignature: 'undefined: FooBar',
            verifiedFixHint: 'Import package foo.',
            preventedRetries: 3,
            timesRetrieved: 4,
            graduatedToSkill: false,
          },
          {
            memoryId: 'fm-2',
            repoScope: 'acme/web',
            toolName: 'jest',
            errorSignature: 'missing mock',
            verifiedFixHint: 'Mock query hook.',
            preventedRetries: 1,
            timesRetrieved: 2,
            graduatedToSkill: true,
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await renderWithProvider(<FailureMemoryCard />);

    expect(screen.getByText('L2 Failure Memory')).toBeTruthy();
    expect(screen.getByText('US')).toBeTruthy();
    expect(screen.getByText('Ready to Graduate')).toBeTruthy();
    expect(screen.getByText('Graduated')).toBeTruthy();
    expect(screen.getByText('acme/api · ci')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Filter failure memories: Graduation Candidates'));
    const calls = (useFailureMemories as jest.Mock).mock.calls;
    expect(calls[calls.length - 1][0]).toEqual(
      expect.objectContaining({ graduationCandidatesOnly: true }),
    );
  });

  it('shows non-alarming notice when unimplemented', async () => {
    (useFailureMemories as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ConnectError('failure memory store not configured', Code.Unimplemented),
      refetch: jest.fn(),
    });
    await renderWithProvider(<FailureMemoryCard />);
    expect(screen.getByText('L2 Failure Memory not enabled on this cell.')).toBeTruthy();
  });

  it('shows retry button on real errors', async () => {
    const refetch = jest.fn();
    (useFailureMemories as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('db offline'),
      refetch,
    });
    await renderWithProvider(<FailureMemoryCard />);
    expect(screen.getByText(/Failed to load failure memories: db offline/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Retry failure memories'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
