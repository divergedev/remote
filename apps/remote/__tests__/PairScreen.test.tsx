import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PairScreen from '@/app/pair';
import { authAdapter } from '@divergedev/remote-core/api/auth';
import { useSessionStore } from '@divergedev/remote-core/stores/session-store';

const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));

jest.mock('@divergedev/remote-core/api/auth', () => ({
  authAdapter: {
    signIn: jest.fn(),
    signOut: jest.fn(),
    stepUp: jest.fn(),
    getAccessToken: jest.fn(),
  },
}));

describe('PairScreen anti-phishing trust confirmation', () => {
  const originalFetch = globalThis.fetch;
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      sessionEpoch: 0,
      lastError: null,
    });
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        issuer: 'https://id.example.com',
        mobileClientId: 'converge-mobile',
        apiBaseUrl: 'https://api.example.com',
        webBaseUrl: 'https://studio.example.com',
        redirectUri: 'https://events.example.com/auth/mobile/callback',
        universalLinkHost: 'events.example.com',
        cellRegion: 'us',
        displayName: 'US Dev Cell',
      }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  it('requires explicit Trust & Sign In before launching PKCE or activating cell', async () => {
    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(
      view.getByLabelText('Pairing JSON or API URL'),
      JSON.stringify({ apiUrl: 'https://api.example.com', region: 'us' }),
    );
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));

    await waitFor(() => {
      expect(view.getByText('Confirm Cell Trust')).toBeTruthy();
    });
    expect(view.getByText(/API Endpoint: https:\/\/api\.example\.com/)).toBeTruthy();
    expect(view.getByText(/OIDC Issuer: https:\/\/id\.example\.com/)).toBeTruthy();
    expect(view.getByText(/Redirect URI: https:\/\/events\.example\.com\/auth\/mobile\/callback/)).toBeTruthy();
    expect(view.getByText(/Region: US/)).toBeTruthy();
    expect(authAdapter.signIn).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pairedCells).toHaveLength(0);

    // Cancel clears confirmation without modifying paired cells or launching sign-in.
    await fireEvent.press(view.getByLabelText('Cancel cell pairing'));
    expect(view.queryByText('Confirm Cell Trust')).toBeNull();
    expect(authAdapter.signIn).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pairedCells).toHaveLength(0);

    // Discover again and confirm Trust & Sign In.
    (authAdapter.signIn as jest.Mock).mockResolvedValueOnce(undefined);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByLabelText('Trust & Sign In')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(authAdapter.signIn).toHaveBeenCalledTimes(1);
      expect(useSessionStore.getState().activeCellUrl).toBe('https://api.example.com');
      expect(mockReplace).toHaveBeenCalledWith('/(tabs)/inbox');
    });
  });

  it('keeps previous active cell untouched if native signIn fails after Trust & Sign In', async () => {
    const existing = {
      id: 'https://existing.example.com',
      apiBaseUrl: 'https://existing.example.com',
      webBaseUrl: 'https://existing-web.example.com',
      universalLinkHost: 'existing-events.example.com',
      issuer: 'https://id.example.com',
      mobileClientId: 'converge-mobile',
      scopes: ['openid'],
      redirectUri: 'https://existing-events.example.com/auth/mobile/callback',
      cellRegion: 'eu',
      displayName: 'Existing EU',
    };
    useSessionStore.setState({
      pairedCells: [existing],
      activeCellUrl: existing.apiBaseUrl,
      sessionEpoch: 1,
    });
    (authAdapter.signIn as jest.Mock).mockRejectedValueOnce(new Error('User canceled sign-in'));

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(
      view.getByLabelText('Pairing JSON or API URL'),
      'https://api.example.com',
    );
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByLabelText('Trust & Sign In')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(view.getByText('User canceled sign-in')).toBeTruthy();
    });
    expect(useSessionStore.getState().activeCellUrl).toBe(existing.apiBaseUrl);
    expect(useSessionStore.getState().pairedCells).toHaveLength(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('ignores stale Trust & Sign In completion when sessionEpoch changes mid-signIn', async () => {
    const existing = {
      id: 'https://existing.example.com',
      apiBaseUrl: 'https://existing.example.com',
      webBaseUrl: 'https://existing-web.example.com',
      universalLinkHost: 'existing-events.example.com',
      issuer: 'https://id.example.com',
      mobileClientId: 'converge-mobile',
      scopes: ['openid'],
      redirectUri: 'https://existing-events.example.com/auth/mobile/callback',
      cellRegion: 'eu',
      displayName: 'Existing EU',
    };
    useSessionStore.setState({
      pairedCells: [existing],
      activeCellUrl: existing.apiBaseUrl,
      sessionEpoch: 2,
    });
    let resolveSignIn!: () => void;
    (authAdapter.signIn as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSignIn = resolve;
        }),
    );

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(
      view.getByLabelText('Pairing JSON or API URL'),
      'https://api.example.com',
    );
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByLabelText('Trust & Sign In')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    // Simulate a concurrent session switch advancing sessionEpoch while signIn is in flight.
    useSessionStore.setState({ sessionEpoch: 3, activeCellUrl: existing.apiBaseUrl });
    resolveSignIn();

    await waitFor(() => {
      expect(authAdapter.signIn).toHaveBeenCalledTimes(1);
    });
    expect(useSessionStore.getState().activeCellUrl).toBe(existing.apiBaseUrl);
    expect(useSessionStore.getState().pairedCells).toHaveLength(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('preserves active Converge cell and routes to Diverge hub when pairing a Diverge cell', async () => {
    const existingConverge = {
      id: 'https://converge.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://converge.example.com',
      webBaseUrl: 'https://converge-web.example.com',
      universalLinkHost: 'events.example.com',
      issuer: 'https://id.example.com',
      mobileClientId: 'converge-mobile',
      scopes: ['openid'],
      redirectUri: 'https://events.example.com/auth/mobile/callback',
      cellRegion: 'us',
      displayName: 'Converge US',
    };
    useSessionStore.setState({
      pairedCells: [existingConverge],
      activeCellUrl: existingConverge.apiBaseUrl,
      sessionEpoch: 1,
    });
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        plane: 'diverge',
        oidcEnabled: true,
        issuerUrl: 'https://id.example.com',
        cliClientId: 'diverge-cli',
        apiBaseUrl: 'https://diverge.example.com',
        cellRegion: 'us',
        displayName: 'Diverge US',
      }),
    }) as unknown as typeof fetch;
    (authAdapter.signIn as jest.Mock).mockResolvedValueOnce(undefined);

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(
      view.getByLabelText('Pairing JSON or API URL'),
      'https://diverge.example.com',
    );
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByLabelText('Trust & Sign In')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/p/diverge/hub');
    });
    expect(useSessionStore.getState().activeCellUrl).toBe(existingConverge.apiBaseUrl);
    expect(useSessionStore.getState().pairedCells).toHaveLength(2);
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')?.apiBaseUrl).toBe(
      'https://diverge.example.com',
    );
  });

  it('renders one unified trust confirmation sheet for a v2 multi-plane bundle and pairs separate CellConfigs', async () => {
    const bundlePayload = JSON.stringify({
      v: 2,
      orgLabel: 'Example Corp',
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'converge', apiUrl: 'https://converge-eu.example.com', region: 'eu' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => {
      if (url.startsWith('https://converge-us.example.com/')) {
        return {
          ok: true,
          status: 200,
          redirected: false,
          url,
          json: async () => ({
            plane: 'converge',
            issuer: 'https://id-us.example.com',
            mobileClientId: 'converge-mobile-us',
            apiBaseUrl: 'https://converge-us.example.com',
            redirectUri: 'https://events-us.example.com/auth/mobile/callback',
            cellRegion: 'us',
            displayName: 'Converge US',
          }),
        };
      }
      if (url.startsWith('https://converge-eu.example.com/')) {
        return {
          ok: true,
          status: 200,
          redirected: false,
          url,
          json: async () => ({
            plane: 'converge',
            issuer: 'https://id-eu.example.com',
            mobileClientId: 'converge-mobile-eu',
            apiBaseUrl: 'https://converge-eu.example.com',
            redirectUri: 'https://events-eu.example.com/auth/mobile/callback',
            cellRegion: 'eu',
            displayName: 'Converge EU',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({
          plane: 'diverge',
          oidcEnabled: true,
          issuerUrl: 'https://id-diverge.example.com',
          cliClientId: 'diverge-cli-us',
          apiBaseUrl: 'https://diverge-us.example.com',
          cellRegion: 'us',
          displayName: 'Diverge US',
        }),
      };
    }) as unknown as typeof fetch;

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));

    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    expect(view.getByText('Organization: Example Corp')).toBeTruthy();
    expect(view.getAllByLabelText('Trust & Sign In')).toHaveLength(1);
    expect(view.getByText(/API Endpoint: https:\/\/converge-us\.example\.com/)).toBeTruthy();
    expect(view.getByText(/OIDC Issuer: https:\/\/id-us\.example\.com/)).toBeTruthy();
    expect(view.getByText(/Client ID: converge-mobile-us/)).toBeTruthy();
    expect(view.getByText(/API Endpoint: https:\/\/converge-eu\.example\.com/)).toBeTruthy();
    expect(view.getByText(/OIDC Issuer: https:\/\/id-eu\.example\.com/)).toBeTruthy();
    expect(view.getByText(/Client ID: converge-mobile-eu/)).toBeTruthy();
    expect(view.getByText(/API Endpoint: https:\/\/diverge-us\.example\.com/)).toBeTruthy();
    expect(view.getByText(/OIDC Issuer: https:\/\/id-diverge\.example\.com/)).toBeTruthy();
    expect(view.getByText(/Client ID: diverge-cli-us/)).toBeTruthy();
    expect(view.getAllByText(/Plane: CONVERGE/)).toHaveLength(2);
    expect(view.getAllByText(/Plane: DIVERGE/)).toHaveLength(1);

    expect(authAdapter.signIn).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pairedCells).toHaveLength(0);

    (authAdapter.signIn as jest.Mock).mockResolvedValue(undefined);
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/(tabs)/inbox');
    });
    expect(authAdapter.signIn).toHaveBeenCalledTimes(3);
    expect((authAdapter.signIn as jest.Mock).mock.calls.map((c) => c[0].mobileClientId)).toEqual([
      'converge-mobile-us',
      'converge-mobile-eu',
      'diverge-cli-us',
    ]);
    const paired = useSessionStore.getState().pairedCells;
    expect(paired).toHaveLength(3);
    expect(useSessionStore.getState().activeCellUrl).toBe('https://converge-us.example.com');
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')?.mobileClientId).toBe(
      'diverge-cli-us',
    );
  });

  it('fails atomically with zero store writes when 1 of 3 bundle cells fails or redirects', async () => {
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'converge', apiUrl: 'https://converge-eu.example.com', region: 'eu' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => {
      if (url.startsWith('https://converge-eu.example.com/')) {
        return { ok: true, status: 200, redirected: true, url };
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () =>
          url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : {
                plane: 'converge',
                issuer: 'https://id.example.com',
                mobileClientId: 'converge-mobile',
                apiBaseUrl: 'https://converge-us.example.com',
                redirectUri: 'https://events-us.example.com/auth/mobile/callback',
                cellRegion: 'us',
              },
      };
    }) as unknown as typeof fetch;

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));

    await waitFor(() => {
      expect(view.getByText(/redirect/i)).toBeTruthy();
    });
    expect(view.queryByText('Confirm Bundle Trust')).toBeNull();
    expect(authAdapter.signIn).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pairedCells).toHaveLength(0);
  });

  it('rolls back newly signed-in cells and leaves store untouched if a later PKCE signIn fails', async () => {
    const existing = {
      id: 'https://existing.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://existing.example.com',
      webBaseUrl: 'https://existing-web.example.com',
      universalLinkHost: 'existing.example.com',
      issuer: 'https://id.example.com',
      mobileClientId: 'existing-mobile',
      scopes: ['openid'],
      redirectUri: 'https://existing.example.com/auth/mobile/callback',
      cellRegion: 'ap',
      displayName: 'Existing AP',
    };
    useSessionStore.setState({
      pairedCells: [existing],
      activeCellUrl: existing.apiBaseUrl,
      sessionEpoch: 1,
    });
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? {
              plane: 'diverge',
              oidcEnabled: true,
              issuerUrl: 'https://id-diverge.example.com',
              cliClientId: 'diverge-cli',
              apiBaseUrl: 'https://diverge-us.example.com',
              cellRegion: 'us',
            }
          : {
              plane: 'converge',
              issuer: 'https://id-us.example.com',
              mobileClientId: 'converge-mobile',
              apiBaseUrl: 'https://converge-us.example.com',
              redirectUri: 'https://events-us.example.com/auth/mobile/callback',
              cellRegion: 'us',
            },
    })) as unknown as typeof fetch;
    (authAdapter.signIn as jest.Mock)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Second sign-in canceled'));
    (authAdapter.signOut as jest.Mock).mockResolvedValueOnce(undefined);

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(view.getByText('Second sign-in canceled')).toBeTruthy();
    });
    expect(authAdapter.signOut).toHaveBeenCalledTimes(1);
    expect((authAdapter.signOut as jest.Mock).mock.calls[0][0].apiBaseUrl).toBe(
      'https://converge-us.example.com',
    );
    expect(useSessionStore.getState().pairedCells).toHaveLength(1);
    expect(useSessionStore.getState().activeCellUrl).toBe(existing.apiBaseUrl);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('preserves already-paired bundle cell credentials when a new cell fails sign-in', async () => {
    const existingUs = {
      id: 'https://converge-us.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://converge-us.example.com',
      webBaseUrl: 'https://converge-web.example.com',
      universalLinkHost: 'events-us.example.com',
      issuer: 'https://id-us.example.com',
      mobileClientId: 'converge-mobile',
      scopes: ['openid'],
      redirectUri: 'https://events-us.example.com/auth/mobile/callback',
      cellRegion: 'us',
      displayName: 'Converge US',
    };
    useSessionStore.setState({
      pairedCells: [existingUs],
      activeCellUrl: existingUs.apiBaseUrl,
      sessionEpoch: 1,
      cellsRevision: 1,
    });
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? {
              plane: 'diverge',
              oidcEnabled: true,
              issuerUrl: 'https://id-diverge.example.com',
              cliClientId: 'diverge-cli',
              apiBaseUrl: 'https://diverge-us.example.com',
              cellRegion: 'us',
            }
          : {
              plane: 'converge',
              issuer: 'https://id-us.example.com',
              mobileClientId: 'converge-mobile',
              apiBaseUrl: 'https://converge-us.example.com',
              redirectUri: 'https://events-us.example.com/auth/mobile/callback',
              cellRegion: 'us',
            },
    })) as unknown as typeof fetch;
    (authAdapter.signIn as jest.Mock).mockRejectedValueOnce(new Error('Diverge sign-in failed'));

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(view.getByText('Diverge sign-in failed')).toBeTruthy();
    });
    expect(authAdapter.signIn).toHaveBeenCalledTimes(1);
    expect((authAdapter.signIn as jest.Mock).mock.calls[0][0].apiBaseUrl).toBe(
      'https://diverge-us.example.com',
    );
    expect(authAdapter.signOut).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pairedCells).toEqual([existingUs]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('rolls back newly signed-in cells when sessionEpoch changes mid-bundle', async () => {
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? {
              plane: 'diverge',
              oidcEnabled: true,
              issuerUrl: 'https://id-diverge.example.com',
              cliClientId: 'diverge-cli',
              apiBaseUrl: 'https://diverge-us.example.com',
              cellRegion: 'us',
            }
          : {
              plane: 'converge',
              issuer: 'https://id-us.example.com',
              mobileClientId: 'converge-mobile',
              apiBaseUrl: 'https://converge-us.example.com',
              redirectUri: 'https://events-us.example.com/auth/mobile/callback',
              cellRegion: 'us',
            },
    })) as unknown as typeof fetch;
    (authAdapter.signIn as jest.Mock).mockImplementationOnce(async () => {
      useSessionStore.setState((s) => ({ sessionEpoch: s.sessionEpoch + 1 }));
    });
    (authAdapter.signOut as jest.Mock).mockResolvedValueOnce(undefined);

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(authAdapter.signOut).toHaveBeenCalledTimes(1);
    });
    expect((authAdapter.signOut as jest.Mock).mock.calls[0][0].apiBaseUrl).toBe(
      'https://converge-us.example.com',
    );
    expect(useSessionStore.getState().pairedCells).toHaveLength(0);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('aborts publication and rolls back when an inactive paired cell is removed mid-bundle', async () => {
    const activeCell = {
      id: 'https://active.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://active.example.com',
      webBaseUrl: 'https://active-web.example.com',
      universalLinkHost: 'active.example.com',
      issuer: 'https://id-active.example.com',
      mobileClientId: 'active-mobile',
      scopes: ['openid'],
      redirectUri: 'https://active.example.com/auth/mobile/callback',
      cellRegion: 'eu',
      displayName: 'Active EU',
    };
    const inactivePaired = {
      id: 'https://converge-us.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://converge-us.example.com',
      webBaseUrl: 'https://converge-web.example.com',
      universalLinkHost: 'events-us.example.com',
      issuer: 'https://id-us.example.com',
      mobileClientId: 'converge-mobile',
      scopes: ['openid'],
      redirectUri: 'https://events-us.example.com/auth/mobile/callback',
      cellRegion: 'us',
      displayName: 'Converge US',
    };
    useSessionStore.setState({
      pairedCells: [activeCell, inactivePaired],
      activeCellUrl: activeCell.apiBaseUrl,
      sessionEpoch: 2,
      cellsRevision: 2,
    });
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [
        { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
        { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
      ],
    });
    globalThis.fetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? {
              plane: 'diverge',
              oidcEnabled: true,
              issuerUrl: 'https://id-diverge.example.com',
              cliClientId: 'diverge-cli',
              apiBaseUrl: 'https://diverge-us.example.com',
              cellRegion: 'us',
            }
          : {
              plane: 'converge',
              issuer: 'https://id-us.example.com',
              mobileClientId: 'converge-mobile',
              apiBaseUrl: 'https://converge-us.example.com',
              redirectUri: 'https://events-us.example.com/auth/mobile/callback',
              cellRegion: 'us',
            },
    })) as unknown as typeof fetch;

    const qc = new QueryClient();
    (authAdapter.signIn as jest.Mock).mockImplementationOnce(async () => {
      useSessionStore.getState().removeCell(inactivePaired.apiBaseUrl, qc);
    });
    (authAdapter.signOut as jest.Mock).mockResolvedValueOnce(undefined);

    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    await fireEvent.press(view.getByLabelText('Trust & Sign In'));

    await waitFor(() => {
      expect(authAdapter.signOut).toHaveBeenCalledTimes(1);
    });
    expect((authAdapter.signOut as jest.Mock).mock.calls[0][0].apiBaseUrl).toBe(
      'https://diverge-us.example.com',
    );
    expect(useSessionStore.getState().pairedCells).toEqual([activeCell]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('excludes replaced origins from bundle region conflict checks', async () => {
    const oldUs = {
      id: 'https://converge-us.example.com',
      plane: 'converge',
      apiBaseUrl: 'https://converge-us.example.com',
      webBaseUrl: 'https://converge-web.example.com',
      universalLinkHost: 'events-us.example.com',
      issuer: 'https://id-old.example.com',
      mobileClientId: 'old-mobile',
      scopes: ['openid'],
      redirectUri: 'https://events-us.example.com/auth/mobile/callback',
      cellRegion: 'us',
      displayName: 'Old US',
    };
    useSessionStore.setState({
      pairedCells: [oldUs],
      activeCellUrl: oldUs.apiBaseUrl,
      sessionEpoch: 1,
      cellsRevision: 1,
    });
    const bundlePayload = JSON.stringify({
      v: 2,
      cells: [{ plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' }],
    });
    globalThis.fetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () => ({
        plane: 'converge',
        issuer: 'https://id-new.example.com',
        mobileClientId: 'new-mobile',
        apiBaseUrl: 'https://converge-us.example.com',
        redirectUri: 'https://events-us.example.com/auth/mobile/callback',
        cellRegion: 'us',
      }),
    })) as unknown as typeof fetch;

    const qc = new QueryClient();
    const view = await render(
      <QueryClientProvider client={qc}>
        <PairScreen />
      </QueryClientProvider>,
    );

    await fireEvent.changeText(view.getByLabelText('Pairing JSON or API URL'), bundlePayload);
    await fireEvent.press(view.getByLabelText('Discover and connect cell'));
    await waitFor(() => {
      expect(view.getByText('Confirm Bundle Trust')).toBeTruthy();
    });
    expect(view.queryByText(/already paired/i)).toBeNull();
  });
});
