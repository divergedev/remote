import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  authAdapter,
  createPluginRegistry,
  PluginSlots,
  RemoteAppProvider,
  useSessionStore,
} from '@divergedev/remote-core';
import {
  CANDELA_ENDPOINTS,
  CandelaBudgetsScreen,
  CandelaModelsScreen,
  CandelaOverviewScreen,
  candelaPlugin,
  computeCacheHitRatio,
} from '@divergedev/remote-plugin-candela';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn() }),
}));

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

const CANDELA_CELL = {
  id: 'https://candela.example.com',
  plane: 'candela',
  apiBaseUrl: 'https://candela.example.com',
  webBaseUrl: 'https://candela.example.com',
  universalLinkHost: 'candela.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'candela-mobile',
  scopes: ['openid', 'profile', 'email'],
  redirectUri: 'https://candela.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Candela US',
};

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

async function wrap(ui: React.ReactElement, qc = makeQueryClient()) {
  return render(
    <QueryClientProvider client={qc}>
      <RemoteAppProvider appName="Remote" plugins={[candelaPlugin]}>
        {ui}
      </RemoteAppProvider>
    </QueryClientProvider>,
  );
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  jest.clearAllMocks();
  globalThis.fetch = jest.fn() as typeof fetch;
  useSessionStore.setState({
    pairedCells: [CONVERGE_CELL],
    activeCellUrl: CONVERGE_CELL.apiBaseUrl,
    sessionEpoch: 1,
    lastError: null,
  });
  jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok-candela-123');
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('computeCacheHitRatio', () => {
  it('uses promptTokens denominator when present and clamps to [0, 1]', () => {
    expect(computeCacheHitRatio(800, 1000, 200)).toBeCloseTo(0.8);
    // Clamps even if upstream reports anomalous cacheRead > promptTokens
    expect(computeCacheHitRatio(1500, 1000, 200)).toBe(1);
    // Falls back to inputTokens + cacheReadTokens when promptTokens is 0/absent
    expect(computeCacheHitRatio(300, 0, 700)).toBeCloseTo(0.3);
    // Handles stringified int64 wire values and zeros safely
    expect(computeCacheHitRatio('250', '1000', '750')).toBeCloseTo(0.25);
    expect(computeCacheHitRatio(0, 0, 0)).toBe(0);
    expect(computeCacheHitRatio(-50, 0, 100)).toBe(0);
  });
});

describe('candelaPlugin unpaired state', () => {
  it('hides Spend tab, renders null in run.detail.links, and fires zero fetch calls', async () => {
    const registry = createPluginRegistry([candelaPlugin]);
    const tabs = registry.getTabs({
      activeCell: CONVERGE_CELL,
      pairedCells: [CONVERGE_CELL],
      isWeb: true,
    });
    expect(tabs).toHaveLength(0);

    const { toJSON } = await wrap(
      <PluginSlots slot="run.detail.links" context={{ runId: 'factory-run-abc123' }} />,
    );
    expect(toJSON()).toBeNull();
    expect(authAdapter.getValidAccessToken).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('candelaPlugin paired state', () => {
  beforeEach(() => {
    useSessionStore.setState({
      pairedCells: [CONVERGE_CELL, CANDELA_CELL],
      activeCellUrl: CONVERGE_CELL.apiBaseUrl,
      sessionEpoch: 2,
      lastError: null,
    });
  });

  it('shows Spend tab and renders Overview with promptTokens-based cache hit %', async () => {
    const registry = createPluginRegistry([candelaPlugin]);
    const tabs = registry.getTabs({
      activeCell: CONVERGE_CELL,
      pairedCells: [CONVERGE_CELL, CANDELA_CELL],
      isWeb: true,
    });
    expect(tabs.map((t) => t.label)).toEqual(['Spend']);

    (globalThis.fetch as jest.Mock).mockImplementation(async (url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (url.endsWith(CANDELA_ENDPOINTS.getUsageSummary)) {
        expect(body.timeRange?.start).toBeTruthy();
        expect(body.timeRange?.end).toBeTruthy();
        expect(body.windowHours).toBeUndefined();
        return mockJsonResponse({
          totalCostUsd: 12.34,
          totalLlmCalls: '42',
          errorRate: 0.02,
          avgLatencyMs: 650,
          totalCacheReadTokens: '750',
          totalPromptTokens: '1000',
          totalInputTokens: '250',
        });
      }
      if (url.endsWith(CANDELA_ENDPOINTS.getModelBreakdown)) {
        return mockJsonResponse({
          models: [
            {
              model: 'claude-sonnet-4',
              provider: 'anthropic',
              callCount: '30',
              costUsd: 9.5,
              cacheReadTokens: '800',
              promptTokens: '1000',
              inputTokens: '200',
            },
          ],
        });
      }
      return mockJsonResponse({});
    });

    await wrap(<CandelaOverviewScreen />);

    await waitFor(() => {
      expect(screen.getByText('$12.34')).toBeTruthy();
    });
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText('650 ms')).toBeTruthy();
    expect(screen.getByText('claude-sonnet-4')).toBeTruthy();
    expect(screen.getByText('30 calls · 80% cache hit')).toBeTruthy();
  });

  it('requires SlideToConfirm before calling UpdateModelCatalogEntry when adminEditable', async () => {
    const fetchMock = globalThis.fetch as jest.Mock;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith(CANDELA_ENDPOINTS.listModelCatalog)) {
        return mockJsonResponse({
          adminEditable: true,
          source: 'postgres',
          models: [
            {
              modelId: 'gemini-2.5-pro',
              provider: 'google',
              inputPerMillion: 1.25,
              outputPerMillion: 10.0,
              enabled: true,
            },
          ],
        });
      }
      if (url.endsWith(CANDELA_ENDPOINTS.updateModelCatalogEntry)) {
        return mockJsonResponse({
          entry: {
            modelId: 'gemini-2.5-pro',
            provider: 'google',
            enabled: false,
          },
        });
      }
      return mockJsonResponse({});
    });

    await wrap(<CandelaModelsScreen />);

    await waitFor(() => {
      expect(screen.getByText('gemini-2.5-pro')).toBeTruthy();
    });
    expect(screen.getByText('Input: $1.25/1M')).toBeTruthy();
    expect(screen.getByText('Output: $10.00/1M')).toBeTruthy();

    // Pressing the track label itself must NOT fire the mutation.
    fireEvent.press(screen.getByText('Slide to disable gemini-2.5-pro'));
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).endsWith(CANDELA_ENDPOINTS.updateModelCatalogEntry)),
    ).toBe(false);

    // Completing SlideToConfirm via its accessible activate action fires UpdateModelCatalogEntry (single press must not).
    const confirmCtrl = screen.getByLabelText('Disable: disable gemini-2.5-pro');
    await act(async () => {
      fireEvent.press(confirmCtrl);
    });
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).endsWith(CANDELA_ENDPOINTS.updateModelCatalogEntry)),
    ).toBe(false);
    await act(async () => {
      fireEvent(confirmCtrl, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    });

    await waitFor(() => {
      const updateCall = fetchMock.mock.calls.find(([u]) =>
        String(u).endsWith(CANDELA_ENDPOINTS.updateModelCatalogEntry),
      );
      expect(updateCall).toBeTruthy();
      const payload = JSON.parse(String(updateCall[1]?.body ?? '{}'));
      expect(payload).toMatchObject({
        entry: { modelId: 'gemini-2.5-pro', enabled: false },
        updateMask: { paths: ['enabled'] },
      });
    });
  });

  it('renders Budgets screen and matches run spend in CandelaRunSpendSlot', async () => {
    (globalThis.fetch as jest.Mock).mockImplementation(async (url: string) => {
      if (url.endsWith(CANDELA_ENDPOINTS.getMyBudget)) {
        return mockJsonResponse({
          totalRemainingUsd: 42.5,
          budgetRemainingUsd: 25.0,
          grantsRemainingUsd: 17.5,
          activeGrants: [
            {
              id: 'g-1',
              reason: 'Wave 4C testing',
              amountUsd: 20,
              spentUsd: 2.5,
              expiresAt: '2026-12-31T00:00:00Z',
            },
          ],
        });
      }
      if (url.endsWith(CANDELA_ENDPOINTS.listProjects)) {
        return mockJsonResponse({
          projects: [{ id: 'proj-1', name: 'Platform Core', description: 'Internal gateway' }],
        });
      }
      if (url.endsWith(CANDELA_ENDPOINTS.getJobLeaderboard)) {
        return mockJsonResponse({
          jobs: [
            {
              jobId: 'abc123-attempt-1',
              callCount: 9,
              totalTokens: 12000,
              costUsd: 0.42,
              avgLatencyMs: 310,
              topModel: 'claude-sonnet-4',
            },
          ],
        });
      }
      return mockJsonResponse({});
    });

    const qc = makeQueryClient();
    await wrap(<CandelaBudgetsScreen />, qc);

    await waitFor(() => {
      expect(screen.getByText('$42.50')).toBeTruthy();
    });
    expect(screen.getByText('Wave 4C testing')).toBeTruthy();
    expect(screen.getAllByText('$17.50')).toHaveLength(2);
    expect(screen.getByText('Platform Core')).toBeTruthy();
    expect(screen.getByText('abc123-attempt-1')).toBeTruthy();

    await wrap(
      <PluginSlots slot="run.detail.links" context={{ runId: 'factory-run-abc123' }} />,
      qc,
    );

    await waitFor(() => {
      expect(screen.getByText('CANDELA RUN SPEND')).toBeTruthy();
    });
    expect(screen.getByText(/\$0\.4200 · 9 calls · 12000 tokens · claude-sonnet-4/)).toBeTruthy();
  });
});
