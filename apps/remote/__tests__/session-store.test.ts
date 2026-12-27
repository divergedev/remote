import { QueryClient } from '@tanstack/react-query';
import { useSessionStore } from '@divergedev/remote-core/stores/session-store';
import { useUIStore } from '@divergedev/remote-core/stores/ui-store';
import type { CellConfig } from '@divergedev/remote-core/types/cell';

const CELL_A: CellConfig = {
  id: 'https://a.example.com',
  apiBaseUrl: 'https://a.example.com',
  webBaseUrl: 'https://web-a.example.com',
  universalLinkHost: 'events-a.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events-a.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Cell A',
};

const CELL_B: CellConfig = {
  ...CELL_A,
  id: 'https://b.example.com',
  apiBaseUrl: 'https://b.example.com',
  webBaseUrl: 'https://web-b.example.com',
  universalLinkHost: 'events-b.example.com',
  redirectUri: 'https://events-b.example.com/auth/mobile/callback',
  cellRegion: 'eu',
  displayName: 'Cell B',
};

describe('useSessionStore.setPrincipalId stale-session guard', () => {
  beforeEach(() => {
    useUIStore.getState().resetTransientState();
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      sessionEpoch: 0,
      lastError: null,
    });
  });

  it('ignores stale identity responses from a previous cell or session epoch', () => {
    const qc = new QueryClient();
    useSessionStore.getState().addOrUpdateCell(CELL_A, qc, true);
    const epochA = useSessionStore.getState().sessionEpoch;

    useSessionStore.getState().addOrUpdateCell(CELL_B, qc, true);
    const epochB = useSessionStore.getState().sessionEpoch;

    useSessionStore.getState().setPrincipalId('user-b', CELL_B.apiBaseUrl, epochB);
    useUIStore.getState().setMissionDraft('mis-1', 'keep this draft');

    // Stale response from Cell A arrives late.
    useSessionStore.getState().setPrincipalId('user-a', CELL_A.apiBaseUrl, epochA);
    expect(useSessionStore.getState().principalId).toBe('user-b');
    expect(useSessionStore.getState().sessionEpoch).toBe(epochB);
    expect(useUIStore.getState().missionDrafts['mis-1']).toBe('keep this draft');

    // Stale epoch on the same cell is also ignored.
    useSessionStore.getState().setPrincipalId('user-old', CELL_B.apiBaseUrl, epochB - 1);
    expect(useSessionStore.getState().principalId).toBe('user-b');
    expect(useSessionStore.getState().sessionEpoch).toBe(epochB);
    expect(useUIStore.getState().missionDrafts['mis-1']).toBe('keep this draft');
  });

  it('hydrates first identity without bumping epoch, and resets state when principal changes', () => {
    const qc = new QueryClient();
    useSessionStore.getState().addOrUpdateCell(CELL_A, qc, true);
    const epoch0 = useSessionStore.getState().sessionEpoch;

    useSessionStore.getState().setPrincipalId('user-1', CELL_A.apiBaseUrl, epoch0);
    expect(useSessionStore.getState().principalId).toBe('user-1');
    expect(useSessionStore.getState().sessionEpoch).toBe(epoch0);

    useUIStore.getState().setMissionDraft('mis-2', 'draft for user-1');
    useSessionStore.getState().setPrincipalId('user-2', CELL_A.apiBaseUrl, epoch0);
    expect(useSessionStore.getState().principalId).toBe('user-2');
    expect(useSessionStore.getState().sessionEpoch).toBe(epoch0 + 1);
    expect(useUIStore.getState().missionDrafts['mis-2']).toBeUndefined();
  });

  it('rejects a second origin reusing a paired cellRegion while allowing same-origin replacement', () => {
    const qc = new QueryClient();
    useSessionStore.getState().addOrUpdateCell(CELL_A, qc, true);

    expect(() =>
      useSessionStore.getState().addOrUpdateCell(
        {
          ...CELL_A,
          id: 'https://other-us.example.com',
          apiBaseUrl: 'https://other-us.example.com',
          cellRegion: 'US',
        },
        qc,
        true,
      ),
    ).toThrow(/already paired/);

    // Same apiBaseUrl replacement succeeds.
    expect(() =>
      useSessionStore.getState().addOrUpdateCell(
        { ...CELL_A, displayName: 'Cell A Updated' },
        qc,
        true,
      ),
    ).not.toThrow();
    expect(useSessionStore.getState().pairedCells).toHaveLength(1);
    expect(useSessionStore.getState().pairedCells[0].displayName).toBe('Cell A Updated');
  });

  it('adds a multi-plane bundle atomically and rejects conflicting batches without partial writes', () => {
    const qc = new QueryClient();
    const divergeUs: CellConfig = {
      ...CELL_A,
      id: 'https://diverge-a.example.com',
      plane: 'diverge',
      apiBaseUrl: 'https://diverge-a.example.com',
      mobileClientId: 'diverge-cli',
      displayName: 'Diverge A',
    };

    useSessionStore.getState().addOrUpdateCells([CELL_A, CELL_B, divergeUs], qc, CELL_A.apiBaseUrl);
    expect(useSessionStore.getState().pairedCells).toHaveLength(3);
    expect(useSessionStore.getState().activeCellUrl).toBe(CELL_A.apiBaseUrl);
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')?.mobileClientId).toBe(
      'diverge-cli',
    );

    const epochBefore = useSessionStore.getState().sessionEpoch;
    const conflictingConverge: CellConfig = {
      ...CELL_A,
      id: 'https://conflict-us.example.com',
      apiBaseUrl: 'https://conflict-us.example.com',
      cellRegion: 'us',
    };
    const brandNewDiverge: CellConfig = {
      ...divergeUs,
      id: 'https://diverge-eu.example.com',
      apiBaseUrl: 'https://diverge-eu.example.com',
      cellRegion: 'eu',
    };
    expect(() =>
      useSessionStore.getState().addOrUpdateCells([brandNewDiverge, conflictingConverge], qc),
    ).toThrow(/already paired/);

    expect(useSessionStore.getState().pairedCells).toHaveLength(3);
    expect(useSessionStore.getState().sessionEpoch).toBe(epochBefore);
  });

  it('rejects cross-origin plane/region transfer even when the existing owner is included in the bundle', () => {
    const qc = new QueryClient();
    useSessionStore.getState().addOrUpdateCell(CELL_A, qc, true);

    const movedA: CellConfig = { ...CELL_A, cellRegion: 'eu' };
    const takeoverB: CellConfig = {
      ...CELL_B,
      cellRegion: 'us',
      apiBaseUrl: 'https://b.example.com',
      id: 'https://b.example.com',
    };
    expect(() => useSessionStore.getState().addOrUpdateCells([movedA, takeoverB], qc)).toThrow(
      /already paired/,
    );
    expect(useSessionStore.getState().pairedCells).toEqual([CELL_A]);
  });

  it('clears cached diverge queries on non-activating addOrUpdateCells writes', () => {
    const qc = new QueryClient();
    const divergeCell: CellConfig = {
      ...CELL_A,
      id: 'https://diverge-a.example.com',
      plane: 'diverge',
      apiBaseUrl: 'https://diverge-a.example.com',
      mobileClientId: 'diverge-cli',
      displayName: 'Diverge A',
    };
    useSessionStore.getState().addOrUpdateCells([CELL_A, divergeCell], qc, CELL_A.apiBaseUrl);
    qc.setQueryData(['diverge', 'envs', divergeCell.apiBaseUrl], [{ name: 'stale' }]);
    qc.setQueryData(['converge', 'inbox'], [{ id: 'keep-me' }]);

    const epochBefore = useSessionStore.getState().sessionEpoch;
    useSessionStore
      .getState()
      .addOrUpdateCells([{ ...divergeCell, issuer: 'https://id-rotated.example.com' }], qc, null);

    expect(useSessionStore.getState().sessionEpoch).toBe(epochBefore);
    expect(qc.getQueryData(['diverge', 'envs', divergeCell.apiBaseUrl])).toBeUndefined();
    expect(qc.getQueryData(['converge', 'inbox'])).toEqual([{ id: 'keep-me' }]);
  });

  it('pins getActiveCellForPlane strictly to activeRegion', () => {
    const qc = new QueryClient();
    const divergeEu: CellConfig = {
      ...CELL_B,
      id: 'https://diverge-eu.example.com',
      plane: 'diverge',
      apiBaseUrl: 'https://diverge-eu.example.com',
      cellRegion: 'eu',
      displayName: 'Diverge EU',
    };
    useSessionStore.getState().addOrUpdateCells([CELL_A, CELL_B, divergeEu], qc, CELL_A.apiBaseUrl);
    // Active is US (CELL_A), so Diverge EU must NOT be returned for plane 'diverge'.
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')).toBeNull();

    // Switching to EU (CELL_B) resolves Diverge EU.
    useSessionStore.getState().switchCell(CELL_B.apiBaseUrl, qc);
    expect(useSessionStore.getState().getActiveCellForPlane('diverge')?.apiBaseUrl).toBe(
      divergeEu.apiBaseUrl,
    );
  });

  it('stores per-key errors without clobbering Converge PASSKEY_REQUIRED and supports clearErrorForKey', () => {
    const passkeyErr = {
      kind: 'PASSKEY_REQUIRED' as const,
      code: 'PASSKEY_REQUIRED',
      message: 'Need passkey',
      cellUrl: CELL_A.apiBaseUrl,
      plane: 'converge',
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: true,
    };
    const moduleErr = {
      kind: 'INTERNAL' as const,
      code: 'INTERNAL',
      message: 'Module failed',
      cellUrl: 'https://module.example.com',
      plane: 'module',
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
    useSessionStore.getState().setLastError(passkeyErr);
    useSessionStore.getState().setLastError(moduleErr);

    expect(useSessionStore.getState().getErrorForKey(CELL_A.apiBaseUrl)).toEqual(passkeyErr);
    expect(useSessionStore.getState().getErrorForKey('https://module.example.com')).toEqual(moduleErr);

    useSessionStore.getState().clearErrorForKey('https://module.example.com');
    expect(useSessionStore.getState().getErrorForKey('https://module.example.com')).toBeNull();
    expect(useSessionStore.getState().getErrorForKey(CELL_A.apiBaseUrl)).toEqual(passkeyErr);
    expect(useSessionStore.getState().lastError).toEqual(passkeyErr);

    // errorsByKey must be null-prototype and setLastError(null) must only clear lastError's own key.
    expect(Object.getPrototypeOf(useSessionStore.getState().errorsByKey)).toBeNull();
    useSessionStore.getState().setLastError(moduleErr);
    useSessionStore.getState().setLastError(null);
    expect(useSessionStore.getState().getErrorForKey('https://module.example.com')).toBeNull();
    expect(useSessionStore.getState().getErrorForKey(CELL_A.apiBaseUrl)).toEqual(passkeyErr);
    expect(useSessionStore.getState().lastError).toEqual(passkeyErr);
  });

  it('cancels queries before clearing cache on switchCell, removeCell, and signOut, and awaits token clearing', async () => {
    const qc = new QueryClient();
    const order: string[] = [];
    jest.spyOn(qc, 'cancelQueries').mockImplementation(async () => {
      order.push('cancel');
    });
    jest.spyOn(qc, 'clear').mockImplementation(() => {
      order.push('clear');
    });

    useSessionStore.getState().addOrUpdateCells([CELL_A, CELL_B], qc, CELL_A.apiBaseUrl);
    order.length = 0;

    useSessionStore.getState().switchCell(CELL_B.apiBaseUrl, qc);
    expect(order).toEqual(['cancel', 'clear']);

    order.length = 0;
    let tokensCleared = false;
    const clearTokens = jest.fn(async () => {
      await new Promise<void>((r) => setImmediate(r));
      tokensCleared = true;
    });
    await useSessionStore.getState().signOut(qc, clearTokens);
    expect(order).toEqual(['cancel', 'clear']);
    expect(clearTokens).toHaveBeenCalledWith([CELL_A, CELL_B]);
    expect(tokensCleared).toBe(true);

    order.length = 0;
    await useSessionStore.getState().removeCell(CELL_B.apiBaseUrl, qc);
    expect(order).toEqual(['cancel', 'clear']);
  });
});
