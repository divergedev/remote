import React from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  CommandPalette,
  RemoteAppProvider,
  useSessionStore,
} from '@divergedev/remote-core';
import { convergePlugin } from '@divergedev/remote-plugin-converge';
import { candelaPlugin } from '@divergedev/remote-plugin-candela';

const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn() }),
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
  scopes: ['openid'],
  redirectUri: 'https://candela.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Candela US',
};

const originalPlatformOS = Platform.OS;

function setupFakeDocument() {
  const listeners = new Map<string, Array<(e: KeyboardEvent) => void>>();
  const fakeDoc = {
    addEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
    dispatchKey: (opts: { key: string; metaKey?: boolean; ctrlKey?: boolean }) => {
      const evt = {
        key: opts.key,
        metaKey: Boolean(opts.metaKey),
        ctrlKey: Boolean(opts.ctrlKey),
        preventDefault: jest.fn(),
      } as unknown as KeyboardEvent;
      for (const fn of [...(listeners.get('keydown') ?? [])]) {
        fn(evt);
      }
      return evt;
    },
  };
  (globalThis as unknown as { document: typeof fakeDoc }).document = fakeDoc;
  return fakeDoc;
}

describe('CommandPalette', () => {
  const originalDocument = (globalThis as unknown as { document?: unknown }).document;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    useSessionStore.setState({
      pairedCells: [CONVERGE_CELL, CANDELA_CELL],
      activeCellUrl: CONVERGE_CELL.apiBaseUrl,
      sessionEpoch: 1,
      lastError: null,
    });
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalPlatformOS, configurable: true });
    (globalThis as unknown as { document?: unknown }).document = originalDocument;
  });

  it('opens on Meta+K, filters commands, navigates on Enter, and closes on Escape', async () => {
    const fakeDoc = setupFakeDocument();
    const onNavigate = jest.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Remote" plugins={[convergePlugin, candelaPlugin]}>
          <CommandPalette onNavigate={onNavigate} />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByPlaceholderText('Jump to a screen or switch cell...')).toBeNull();

    await act(async () => {
      fakeDoc.dispatchKey({ key: 'k', metaKey: true });
    });

    const input = await screen.findByPlaceholderText('Jump to a screen or switch cell...');
    expect(input).toBeTruthy();

    await act(async () => {
      fireEvent.changeText(input, 'budget');
    });
    expect(screen.getByText('Budgets & Jobs')).toBeTruthy();

    await act(async () => {
      fakeDoc.dispatchKey({ key: 'Enter' });
    });

    expect(onNavigate).toHaveBeenCalledWith('/p/candela/budgets');
    expect(screen.queryByPlaceholderText('Jump to a screen or switch cell...')).toBeNull();

    // Open with Ctrl+K and close with Escape
    await act(async () => {
      fakeDoc.dispatchKey({ key: 'k', ctrlKey: true });
    });
    expect(await screen.findByPlaceholderText('Jump to a screen or switch cell...')).toBeTruthy();

    await act(async () => {
      fakeDoc.dispatchKey({ key: 'Escape' });
    });
    expect(screen.queryByPlaceholderText('Jump to a screen or switch cell...')).toBeNull();
  });

  it('hides unpaired plugin routes', async () => {
    const fakeDoc = setupFakeDocument();
    useSessionStore.setState({
      pairedCells: [CONVERGE_CELL],
      activeCellUrl: CONVERGE_CELL.apiBaseUrl,
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Remote" plugins={[convergePlugin, candelaPlugin]}>
          <CommandPalette />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    await act(async () => {
      fakeDoc.dispatchKey({ key: 'k', metaKey: true });
    });

    expect(screen.queryByText('Budgets & Jobs')).toBeNull();
    expect(screen.queryByText('Candela Spend')).toBeNull();
  });
});
