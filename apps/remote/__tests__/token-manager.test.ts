import { MemoryTokenStore, SessionExpiredError, TokenManager } from '@divergedev/remote-core/api/token-manager';
import type { CellConfig, TokenSet } from '@divergedev/remote-core/types/cell';

const cell: CellConfig = {
  id: 'https://api.cell.example.com',
  apiBaseUrl: 'https://api.cell.example.com',
  webBaseUrl: 'https://studio.cell.example.com',
  universalLinkHost: 'events.cell.example.com',
  issuer: 'https://idp.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid', 'profile', 'email', 'offline_access'],
  redirectUri: 'https://events.cell.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'US Dev',
};

describe('TokenManager single-flight refresh mutex', () => {
  it('coalesces 10 concurrent expired-token requests into exactly 1 refresh POST', async () => {
    let nowMs = 1_000_000;
    const store = new MemoryTokenStore();
    await store.set(cell.apiBaseUrl, {
      accessToken: 'expired-access',
      refreshToken: 'rt-1',
      expiresAtMs: nowMs + 5_000, // within 30s leeway -> triggers refresh
    });

    let refreshCalls = 0;
    const manager = new TokenManager({
      store,
      now: () => nowMs,
      refreshFn: async (_cell, rt): Promise<TokenSet> => {
        refreshCalls += 1;
        expect(rt).toBe('rt-1');
        await new Promise((r) => setTimeout(r, 25));
        return {
          accessToken: 'fresh-access-2',
          refreshToken: 'rt-2',
          expiresAtMs: nowMs + 300_000,
        };
      },
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, () => manager.getValidAccessToken(cell)),
    );

    expect(refreshCalls).toBe(1);
    expect(results).toEqual(Array(10).fill('fresh-access-2'));

    // Subsequent call uses cached rotated token without refreshing again.
    nowMs += 10_000;
    const next = await manager.getValidAccessToken(cell);
    expect(next).toBe('fresh-access-2');
    expect(refreshCalls).toBe(1);
  });

  it('purges tokens and invokes onSessionExpired on invalid_grant', async () => {
    const store = new MemoryTokenStore();
    await store.set(cell.apiBaseUrl, {
      accessToken: 'expired-access',
      refreshToken: 'rt-revoked',
      expiresAtMs: 0,
    });

    const expiredCells: string[] = [];
    const manager = new TokenManager({
      store,
      now: () => 1_000_000,
      onSessionExpired: (k) => expiredCells.push(k),
      refreshFn: async () => {
        throw new Error('invalid_grant');
      },
    });

    await expect(manager.getValidAccessToken(cell)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(expiredCells).toEqual([cell.apiBaseUrl]);
    expect(await store.get(cell.apiBaseUrl)).toBeNull();
  });

  it('coalesces concurrent forceRefresh calls cleanly', async () => {
    const store = new MemoryTokenStore();
    await store.set(cell.apiBaseUrl, {
      accessToken: 'valid-but-401',
      refreshToken: 'rt-1',
      expiresAtMs: 10_000_000,
    });

    let refreshCalls = 0;
    const manager = new TokenManager({
      store,
      now: () => 1_000_000,
      refreshFn: async () => {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return {
          accessToken: 'rotated-access',
          refreshToken: 'rt-2',
          expiresAtMs: 20_000_000,
        };
      },
    });

    const tokens = await Promise.all([
      manager.getValidAccessToken(cell, true),
      manager.getValidAccessToken(cell, true),
      manager.getValidAccessToken(cell, true),
    ]);
    expect(refreshCalls).toBe(1);
    expect(tokens).toEqual(['rotated-access', 'rotated-access', 'rotated-access']);
  });

  it('prevents a stale refresh resolution or rejection from clobbering newer step-up tokens', async () => {
    const store = new MemoryTokenStore();
    await store.set(cell.apiBaseUrl, {
      accessToken: 'old-access',
      refreshToken: 'rt-old',
      expiresAtMs: 0,
    });

    let resolveRefresh!: (t: TokenSet) => void;
    let rejectRefresh!: (err: Error) => void;
    let mode: 'resolve' | 'reject' = 'resolve';
    const expiredCells: string[] = [];

    const manager = new TokenManager({
      store,
      now: () => 1_000_000,
      onSessionExpired: (k) => expiredCells.push(k),
      refreshFn: () =>
        new Promise<TokenSet>((resolve, reject) => {
          if (mode === 'resolve') {
            resolveRefresh = resolve;
          } else {
            rejectRefresh = reject;
          }
        }),
    });

    // Case 1: stale resolve after saveTokens
    const p1 = manager.getValidAccessToken(cell);
    await new Promise<void>((r) => setImmediate(r));
    await manager.saveTokens(cell.apiBaseUrl, {
      accessToken: 'stepup-access-1',
      refreshToken: 'rt-stepup-1',
      expiresAtMs: 10_000_000,
    });
    resolveRefresh({
      accessToken: 'stale-access-from-old-refresh',
      refreshToken: 'rt-stale',
      expiresAtMs: 2_000_000,
    });
    const r1 = await p1;
    expect(r1).toBe('stepup-access-1');
    expect((await store.get(cell.apiBaseUrl))?.accessToken).toBe('stepup-access-1');

    // Case 2: stale reject after saveTokens returns fresh step-up token without firing onSessionExpired
    mode = 'reject';
    const p2 = manager.getValidAccessToken(cell, true);
    await new Promise<void>((r) => setImmediate(r));
    await manager.saveTokens(cell.apiBaseUrl, {
      accessToken: 'stepup-access-2',
      refreshToken: 'rt-stepup-2',
      expiresAtMs: 10_000_000,
    });
    rejectRefresh(new Error('invalid_grant'));
    await expect(p2).resolves.toBe('stepup-access-2');
    expect(expiredCells).toEqual([]);
    expect((await store.get(cell.apiBaseUrl))?.accessToken).toBe('stepup-access-2');
  });

  it('does not wipe newer step-up tokens when a no-refreshToken store.get finishes late', async () => {
    let releaseGet!: (val: TokenSet | null) => void;
    let firstGet = true;
    const backed = new MemoryTokenStore();
    const wrappedStore = {
      async get(key: string): Promise<TokenSet | null> {
        if (firstGet) {
          firstGet = false;
          return new Promise<TokenSet | null>((resolve) => {
            releaseGet = resolve;
          });
        }
        return backed.get(key);
      },
      set: (key: string, tokens: TokenSet) => backed.set(key, tokens),
      delete: (key: string) => backed.delete(key),
    };

    const expiredCells: string[] = [];
    const manager = new TokenManager({
      store: wrappedStore,
      now: () => 1_000_000,
      onSessionExpired: (k) => expiredCells.push(k),
      refreshFn: async () => {
        throw new Error('should not refresh');
      },
    });

    const p = manager.getValidAccessToken(cell);
    await new Promise<void>((r) => setImmediate(r));
    await manager.saveTokens(cell.apiBaseUrl, {
      accessToken: 'fresh-stepup',
      refreshToken: 'rt-fresh',
      expiresAtMs: 10_000_000,
    });
    releaseGet({
      accessToken: 'stale-no-refresh',
      expiresAtMs: 0,
    });

    await expect(p).resolves.toBe('fresh-stepup');
    expect(expiredCells).toEqual([]);
    expect((await backed.get(cell.apiBaseUrl))?.accessToken).toBe('fresh-stepup');
  });
});
