import * as AuthSession from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { isLoopbackHost } from './pairing';
import { SessionExpiredError, TokenManager, type TokenStore } from './token-manager';
import type { AuthAdapter, SignInOptions } from './auth';
import { computeTokenKey, logicalKeyFor, type CellConfig, type TokenSet } from '../types/cell';

WebBrowser.maybeCompleteAuthSession();

const KEY_PREFIX = 'remote.tokens.v2.';
const INDEX_KEY = 'remote.token-index.v2';
const KEYCHAIN_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function storageKey(tokenKey: string): string {
  // SecureStore keys allow [a-zA-Z0-9._-] only.
  return `${KEY_PREFIX}${tokenKey.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

function normalizeIssuer(issuer: string): string {
  return issuer.trim().replace(/\/+$/, '');
}

async function readTokenIndex(): Promise<Record<string, string>> {
  const raw = await SecureStore.getItemAsync(INDEX_KEY, KEYCHAIN_OPTS);
  if (!raw) {
    return Object.create(null) as Record<string, string>;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return Object.create(null) as Record<string, string>;
    }
    const out = Object.create(null) as Record<string, string>;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return Object.create(null) as Record<string, string>;
  }
}

async function writeTokenIndex(index: Record<string, string>): Promise<void> {
  await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify(index), KEYCHAIN_OPTS);
}

/**
 * Tracks logicalKey -> activeTokenKey so rotating apiBaseUrl/issuer/mobileClientId
 * deletes the superseded Keychain entry cleanly.
 */
async function rotateTokenIndexEntry(cell: CellConfig, nextTokenKey: string): Promise<void> {
  const lKey = cell.logicalKey || logicalKeyFor(cell);
  const index = await readTokenIndex();
  const prevTokenKey = Object.prototype.hasOwnProperty.call(index, lKey) ? index[lKey] : undefined;
  if (prevTokenKey && prevTokenKey !== nextTokenKey) {
    await SecureStore.deleteItemAsync(storageKey(prevTokenKey));
  }
  index[lKey] = nextTokenKey;
  await writeTokenIndex(index);
}

async function deleteTokenIndexEntry(cell: CellConfig): Promise<string | undefined> {
  const lKey = cell.logicalKey || logicalKeyFor(cell);
  const index = await readTokenIndex();
  const prevTokenKey = Object.prototype.hasOwnProperty.call(index, lKey) ? index[lKey] : undefined;
  if (prevTokenKey) {
    delete index[lKey];
    await writeTokenIndex(index);
  }
  return prevTokenKey;
}

class SecureTokenStore implements TokenStore {
  async get(tokenKey: string): Promise<TokenSet | null> {
    const raw = await SecureStore.getItemAsync(storageKey(tokenKey), KEYCHAIN_OPTS);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as TokenSet;
    } catch {
      await this.delete(tokenKey);
      return null;
    }
  }

  async set(tokenKey: string, tokens: TokenSet): Promise<void> {
    await SecureStore.setItemAsync(storageKey(tokenKey), JSON.stringify(tokens), KEYCHAIN_OPTS);
  }

  async delete(tokenKey: string): Promise<void> {
    await SecureStore.deleteItemAsync(storageKey(tokenKey));
  }
}

async function discoverEndpoints(issuer: string): Promise<AuthSession.DiscoveryDocument> {
  return AuthSession.fetchDiscoveryAsync(issuer);
}

function isModulePlane(cell: CellConfig): boolean {
  return (cell.plane ?? 'converge').trim().toLowerCase() === 'module';
}

function rfc8707ExtraParams(cell: CellConfig): Record<string, string> | undefined {
  if (!isModulePlane(cell)) {
    return undefined;
  }
  return { resource: cell.apiBaseUrl };
}

function verifyRfc9207Issuer(
  cell: CellConfig,
  params: Record<string, string> | undefined,
  discovery: AuthSession.DiscoveryDocument,
): void {
  const returnedIss = params?.iss;
  const serverRequiresIss = Boolean(
    (discovery as { authorization_response_iss_parameter_supported?: boolean })
      .authorization_response_iss_parameter_supported,
  );
  if (!returnedIss) {
    if (serverRequiresIss) {
      throw new Error('ISSUER_MISMATCH: Authorization server did not return required RFC 9207 iss parameter.');
    }
    return;
  }
  if (normalizeIssuer(returnedIss) !== normalizeIssuer(cell.issuer)) {
    throw new Error(
      `ISSUER_MISMATCH: Authorization response issuer "${returnedIss}" does not match configured issuer "${cell.issuer}".`,
    );
  }
}

async function refreshWithOIDC(cell: CellConfig, refreshToken: string): Promise<TokenSet> {
  const discovery = await discoverEndpoints(cell.issuer);
  const res = await AuthSession.refreshAsync(
    {
      clientId: cell.mobileClientId,
      refreshToken,
      scopes: cell.scopes,
      extraParams: rfc8707ExtraParams(cell),
    },
    discovery,
  );
  if (!res.accessToken) {
    throw new SessionExpiredError(computeTokenKey(cell), 'INVALID_GRANT: Refresh did not return an access token.');
  }
  const expiresInMs = (res.expiresIn ?? 300) * 1000;
  return {
    accessToken: res.accessToken,
    refreshToken: res.refreshToken ?? refreshToken,
    idToken: res.idToken,
    expiresAtMs: Date.now() + expiresInMs,
    scope: res.scope,
  };
}

let sessionExpiredListener: ((tokenKey: string) => void) | undefined;

export function setNativeSessionExpiredListener(cb: ((tokenKey: string) => void) | undefined): void {
  sessionExpiredListener = cb;
}

export const nativeTokenManager = new TokenManager({
  store: new SecureTokenStore(),
  refreshFn: refreshWithOIDC,
  onSessionExpired: (tokenKey) => sessionExpiredListener?.(tokenKey),
  keyFn: computeTokenKey,
});

async function runPKCEFlow(cell: CellConfig, opts: SignInOptions = {}): Promise<TokenSet> {
  const discovery = await discoverEndpoints(cell.issuer);
  const extraParams: Record<string, string> = {};
  if (opts.promptLogin) {
    extraParams.prompt = 'login';
  }
  if (opts.maxAgeZero) {
    extraParams.max_age = '0';
  }
  if (isModulePlane(cell)) {
    extraParams.resource = cell.apiBaseUrl;
  }
  if (cell.responseMode === 'fragment') {
    extraParams.response_mode = 'fragment';
  }

  const request = new AuthSession.AuthRequest({
    clientId: cell.mobileClientId,
    scopes: cell.scopes,
    redirectUri: cell.redirectUri,
    responseType: AuthSession.ResponseType.Code,
    usePKCE: true,
    extraParams,
  });

  const authUrl = await request.makeAuthUrlAsync(discovery);
  // Uses iOS 17.4+ ASWebAuthenticationSession.Callback.https(host:path:) when preferUniversalLinks is true.
  const browserResult = await WebBrowser.openAuthSessionAsync(authUrl, cell.redirectUri, {
    preferUniversalLinks: true,
    preferEphemeralSession: false,
  });
  if (browserResult.type !== 'success' || !browserResult.url) {
    throw new Error('Authentication was canceled.');
  }

  const parsed = request.parseReturnUrl(browserResult.url);
  if (parsed.type !== 'success' || !parsed.params?.code) {
    const errMsg = parsed.type === 'error' ? parsed.error?.message || parsed.params?.error_description : undefined;
    throw new Error(errMsg || 'Authentication did not return an authorization code.');
  }

  verifyRfc9207Issuer(cell, parsed.params, discovery);

  const tokenExtraParams: Record<string, string> = {};
  if (request.codeVerifier) {
    tokenExtraParams.code_verifier = request.codeVerifier;
  }
  if (isModulePlane(cell)) {
    tokenExtraParams.resource = cell.apiBaseUrl;
  }

  const tokenRes = await AuthSession.exchangeCodeAsync(
    {
      clientId: cell.mobileClientId,
      code: parsed.params.code,
      redirectUri: cell.redirectUri,
      extraParams: Object.keys(tokenExtraParams).length > 0 ? tokenExtraParams : undefined,
    },
    discovery,
  );

  const expiresInMs = (tokenRes.expiresIn ?? 300) * 1000;
  const tokens: TokenSet = {
    accessToken: tokenRes.accessToken,
    refreshToken: tokenRes.refreshToken,
    idToken: tokenRes.idToken,
    expiresAtMs: Date.now() + expiresInMs,
    scope: tokenRes.scope,
  };
  if (opts.persist !== false) {
    const tKey = computeTokenKey(cell);
    await rotateTokenIndexEntry(cell, tKey);
    await nativeTokenManager.saveTokens(tKey, tokens);
  }
  return tokens;
}

export const authAdapter: AuthAdapter = {
  async signIn(cell, opts) {
    return runPKCEFlow(cell, opts);
  },
  async stepUp(cell) {
    return runPKCEFlow(cell, { promptLogin: true, maxAgeZero: true });
  },
  async signOut(cell) {
    const tKey = computeTokenKey(cell);
    const stored = await nativeTokenManager.getStoredTokens(tKey);
    await nativeTokenManager.clearTokens(tKey);
    const prevIndexedKey = await deleteTokenIndexEntry(cell);
    if (prevIndexedKey && prevIndexedKey !== tKey) {
      await nativeTokenManager.clearTokens(prevIndexedKey);
    }
    const tokenToRevoke = stored?.refreshToken || stored?.accessToken;
    if (!tokenToRevoke || !cell.issuer) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const revokeTask = (async () => {
        const discovery = await discoverEndpoints(cell.issuer);
        if (discovery?.revocationEndpoint && typeof AuthSession.revokeAsync === 'function') {
          await AuthSession.revokeAsync(
            {
              clientId: cell.mobileClientId,
              token: tokenToRevoke,
              tokenTypeHint: stored?.refreshToken
                ? AuthSession.TokenTypeHint?.RefreshToken
                : AuthSession.TokenTypeHint?.AccessToken,
            },
            discovery,
          );
        }
      })();
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
      });
      await Promise.race([revokeTask, timeout]);
    } catch {
      // Best-effort RFC 7009 revocation; local Keychain wipe already completed.
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  },
  async getValidAccessToken(cell, forceRefresh = false) {
    const devToken = this.getDevBypassToken(cell);
    if (devToken) {
      return devToken;
    }
    return nativeTokenManager.getValidAccessToken(cell, forceRefresh);
  },
  async saveTokens(cell, tokens) {
    const tKey = computeTokenKey(cell);
    await rotateTokenIndexEntry(cell, tKey);
    await nativeTokenManager.saveTokens(tKey, tokens);
  },
  getDevBypassToken(cell) {
    if (!__DEV__ || !cell.devBypassToken) {
      return null;
    }
    try {
      const host = new URL(cell.apiBaseUrl).hostname;
      return isLoopbackHost(host) ? cell.devBypassToken : null;
    } catch {
      return null;
    }
  },
};
