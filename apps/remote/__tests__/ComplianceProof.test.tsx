import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import {
  assertPinnedPlugins,
  assertZeroOtaExpoConfig,
  RemoteAppProvider,
} from '@divergedev/remote-core';
import {
  ComplianceProofCard,
  convergePlugin,
  useCompliancePosture,
  useExportComplianceProof,
} from '@divergedev/remote-plugin-converge';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries');
  return {
    ...actual,
    useCompliancePosture: jest.fn(),
    useExportComplianceProof: jest.fn(),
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

describe('ComplianceProofCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders posture matrix and exports a sealed proof receipt', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({
      overallPassed: true,
      bundleSha256: 'deadbeef'.repeat(8),
      auditSummary: {
        startDate: '2026-12-20',
        endDate: '2026-12-26',
        daysChecked: 7,
        recordsChecked: 42,
        allValid: true,
        firstError: '',
      },
    });
    (useCompliancePosture as jest.Mock).mockReturnValue({
      data: {
        profile: 'sovereign_cell',
        overallPassed: true,
        policyDigestSha256: 'abcdef1234567890',
        dataRegion: 'eu',
        controls: [
          { id: 'audit.worm', category: 'audit', required: true, passed: true, summary: 'WORM active' },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    (useExportComplianceProof as jest.Mock).mockReturnValue({
      data: {
        overallPassed: true,
        bundleSha256: 'deadbeef'.repeat(8),
        auditSummary: {
          startDate: '2026-12-20',
          endDate: '2026-12-26',
          daysChecked: 7,
          recordsChecked: 42,
          allValid: true,
          firstError: '',
        },
      },
      isPending: false,
      isError: false,
      error: null,
      mutateAsync,
    });

    await renderWithProvider(<ComplianceProofCard />);
    expect(screen.getByText('SOVEREIGN_CELL')).toBeTruthy();
    expect(screen.getByText('audit.worm')).toBeTruthy();
    expect(screen.getByText(/VERIFIED PASS/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Generate Compliance Proof'));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('shows non-alarming notice when unimplemented', async () => {
    (useCompliancePosture as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ConnectError('compliance provider not configured', Code.Unimplemented),
      refetch: jest.fn(),
    });
    (useExportComplianceProof as jest.Mock).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: false,
      error: null,
      mutateAsync: jest.fn(),
    });
    await renderWithProvider(<ComplianceProofCard />);
    expect(screen.getByText('Lockdown compliance posture not enabled on this cell.')).toBeTruthy();
  });

  it('shows retry button on posture load errors', async () => {
    const refetch = jest.fn();
    (useCompliancePosture as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('network error'),
      refetch,
    });
    (useExportComplianceProof as jest.Mock).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: false,
      error: null,
      mutateAsync: jest.fn(),
    });
    await renderWithProvider(<ComplianceProofCard />);
    await fireEvent.press(screen.getByLabelText('Retry compliance posture'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe('lockdown core guards', () => {
  it('enforces compile-time plugin allowlist and rejects duplicates/unknowns', () => {
    const pinned = assertPinnedPlugins([convergePlugin], [convergePlugin.id]);
    expect(pinned).toHaveLength(1);
    expect(() => assertPinnedPlugins([convergePlugin], ['other'])).toThrow(/not in the compile-time allowlist/);
    expect(() => assertPinnedPlugins([convergePlugin, convergePlugin], [convergePlugin.id])).toThrow(/duplicate plugin id/);
  });

  it('enforces zero-OTA Expo config fail-closed', () => {
    expect(() => assertZeroOtaExpoConfig({ updates: { enabled: false, checkAutomatically: 'NEVER' } })).not.toThrow();
    expect(() => assertZeroOtaExpoConfig({})).toThrow(/updates\.enabled = false/);
    expect(() => assertZeroOtaExpoConfig({ updates: { enabled: false, url: 'https://ota.example' } })).toThrow(/updates\.url/);
    expect(() => assertZeroOtaExpoConfig({ updates: { enabled: false, checkAutomatically: 'ON_LOAD' } })).toThrow(/NEVER/);
  });
});
