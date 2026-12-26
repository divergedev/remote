import type { CellConfig, TokenSet } from '../types/cell';

const EXPIRY_LEEWAY_MS = 30_000;

export interface TokenStore {
  get(cellKey: string): Promise<TokenSet | null>;
  set(cellKey: string, tokens: TokenSet): Promise<void>;
  delete(cellKey: string): Promise<void>;
}

export class SessionExpiredError extends Error {
  readonly cellKey: string;

  constructor(cellKey: string, message = 'SESSION_EXPIRED: Your session has expired. Sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
    this.cellKey = cellKey;
  }
}

export type RefreshTokenFn = (cell: CellConfig, refreshToken: string) => Promise<TokenSet>;

export interface TokenManagerOptions {
  store: TokenStore;
  refreshFn: RefreshTokenFn;
  onSessionExpired?: (cellKey: string) => void;
  now?: () => number;
  keyFn?: (cell: CellConfig) => string;
}

/**
 * Coordinates OAuth access/refresh tokens with a strict single-flight mutex per cellUrl.
 * Prevents concurrent 401/expiry bursts from double-spending rotating refresh tokens,
 * and uses a per-cell generation counter so stale refreshes cannot overwrite or expire
 * newer step-up credentials.
 */
export class TokenManager {
  private readonly store: TokenStore;
  private readonly refreshFn: RefreshTokenFn;
  private readonly onSessionExpired?: (cellKey: string) => void;
  private readonly now: () => number;
  private readonly keyFn: (cell: CellConfig) => string;
  private readonly inFlightRefresh = new Map<string, Promise<TokenSet>>();
  private readonly generation = new Map<string, number>();

  constructor(opts: TokenManagerOptions) {
    this.store = opts.store;
    this.refreshFn = opts.refreshFn;
    this.onSessionExpired = opts.onSessionExpired;
    this.now = opts.now ?? (() => Date.now());
    this.keyFn = opts.keyFn ?? ((cell) => cell.apiBaseUrl);
  }

  private bumpGeneration(cellKey: string): number {
    const next = (this.generation.get(cellKey) ?? 0) + 1;
    this.generation.set(cellKey, next);
    return next;
  }

  async saveTokens(cellKey: string, tokens: TokenSet): Promise<void> {
    this.bumpGeneration(cellKey);
    this.inFlightRefresh.delete(cellKey);
    await this.store.set(cellKey, tokens);
  }

  async clearTokens(cellKey: string): Promise<void> {
    this.bumpGeneration(cellKey);
    this.inFlightRefresh.delete(cellKey);
    await this.store.delete(cellKey);
  }

  async getStoredTokens(cellKey: string): Promise<TokenSet | null> {
    return this.store.get(cellKey);
  }

  async getValidAccessToken(cell: CellConfig, forceRefresh = false): Promise<string> {
    const cellKey = this.keyFn(cell);
    const genAtStart = this.generation.get(cellKey) ?? 0;
    const stored = await this.store.get(cellKey);
    if (!stored) {
      if ((this.generation.get(cellKey) ?? 0) !== genAtStart) {
        const latest = await this.store.get(cellKey);
        if (latest && !forceRefresh && latest.expiresAtMs - this.now() > EXPIRY_LEEWAY_MS) {
          return latest.accessToken;
        }
      }
      throw new SessionExpiredError(cellKey, 'UNAUTHENTICATED: No active session for this cell.');
    }

    if (!forceRefresh && stored.expiresAtMs - this.now() > EXPIRY_LEEWAY_MS) {
      if ((this.generation.get(cellKey) ?? 0) !== genAtStart) {
        const latest = await this.store.get(cellKey);
        if (!latest) {
          throw new SessionExpiredError(cellKey, 'SESSION_EXPIRED: Session was cleared.');
        }
        if (latest.expiresAtMs - this.now() > EXPIRY_LEEWAY_MS) {
          return latest.accessToken;
        }
        throw new SessionExpiredError(cellKey, 'SESSION_EXPIRED: Session changed before refresh.');
      }
      return stored.accessToken;
    }

    const existing = this.inFlightRefresh.get(cellKey);
    if (existing) {
      const refreshed = await existing;
      return refreshed.accessToken;
    }

    if (!stored.refreshToken) {
      if ((this.generation.get(cellKey) ?? 0) !== genAtStart) {
        const newer = await this.store.get(cellKey);
        if (newer && newer.expiresAtMs - this.now() > EXPIRY_LEEWAY_MS) {
          return newer.accessToken;
        }
        throw new SessionExpiredError(cellKey, 'SESSION_EXPIRED: Session changed before refresh.');
      }
      await this.expire(cellKey);
      throw new SessionExpiredError(cellKey);
    }

    const refreshGen = this.generation.get(cellKey) ?? 0;
    let promise: Promise<TokenSet> | undefined;
    promise = (async () => {
      try {
        const next = await this.refreshFn(cell, stored.refreshToken as string);
        if ((this.generation.get(cellKey) ?? 0) === refreshGen) {
          await this.store.set(cellKey, next);
          return next;
        }
        const newer = await this.store.get(cellKey);
        if (newer) {
          return newer;
        }
        throw new SessionExpiredError(cellKey, 'SESSION_EXPIRED: Session was cleared during refresh.');
      } catch (err) {
        if ((this.generation.get(cellKey) ?? 0) === refreshGen) {
          await this.expire(cellKey);
        } else {
          const newer = await this.store.get(cellKey);
          if (newer && newer.expiresAtMs - this.now() > EXPIRY_LEEWAY_MS) {
            return newer;
          }
          throw new SessionExpiredError(cellKey, 'SESSION_EXPIRED: Session changed during refresh.');
        }
        if (err instanceof SessionExpiredError) {
          throw err;
        }
        throw new SessionExpiredError(
          cellKey,
          err instanceof Error ? err.message : 'SESSION_EXPIRED: Failed to refresh session.',
        );
      } finally {
        if (promise && this.inFlightRefresh.get(cellKey) === promise) {
          this.inFlightRefresh.delete(cellKey);
        }
      }
    })();

    this.inFlightRefresh.set(cellKey, promise);
    const refreshed = await promise;
    return refreshed.accessToken;
  }

  private async expire(cellKey: string): Promise<void> {
    await this.store.delete(cellKey);
    this.onSessionExpired?.(cellKey);
  }
}

export class MemoryTokenStore implements TokenStore {
  private readonly map = new Map<string, TokenSet>();

  async get(cellKey: string): Promise<TokenSet | null> {
    return this.map.get(cellKey) ?? null;
  }

  async set(cellKey: string, tokens: TokenSet): Promise<void> {
    this.map.set(cellKey, tokens);
  }

  async delete(cellKey: string): Promise<void> {
    this.map.delete(cellKey);
  }
}
