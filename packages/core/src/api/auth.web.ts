import { isTrustedConfirmationUrl } from './errors';
import type { AuthAdapter } from './auth';
import type { CellConfig } from '../types/cell';

export function triggerWebStepUp(
  refreshUrl?: string,
  opts?: { allowedOrigin?: string; plane?: string },
): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (opts?.plane?.trim().toLowerCase() === 'module') {
    return;
  }
  const allowedOrigin = opts?.allowedOrigin || window.location.origin;
  const allowInsecureLoopback = window.location.protocol === 'http:';
  const target =
    refreshUrl &&
    isTrustedConfirmationUrl(refreshUrl, {
      allowedOrigin,
      plane: opts?.plane,
      allowInsecureLoopback,
    })
      ? refreshUrl
      : `${window.location.origin}/ui/inbox`;
  window.location.assign(target);
}

export interface WebStepUpOptions {
  requirePasskey?: boolean;
  returnPath?: string;
}

const STEP_UP_CHANNEL = 'remote-web-stepup-v1';

/**
 * Initiates same-origin POST /auth/web/step-up using a popup + BroadcastChannel so
 * opener RAM drafts survive under COOP: same-origin. Falls back to full-page navigation
 * when popups or BroadcastChannel are unavailable.
 */
export async function performWebStepUp(
  opts: WebStepUpOptions = {},
): Promise<'completed' | 'redirected' | 'blocked'> {
  if (typeof window === 'undefined') {
    return 'blocked';
  }
  const returnTo =
    opts.returnPath && opts.returnPath.startsWith('/ui/') && !opts.returnPath.includes('\\') && !opts.returnPath.includes('..')
      ? opts.returnPath
      : `${window.location.pathname || '/ui/inbox'}`;
  const res = await globalThis.fetch(`${window.location.origin}/auth/web/step-up`, {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      returnTo,
      amr: opts.requirePasskey ? 'passkey' : '',
    }),
  });
  if (!res.ok) {
    return 'blocked';
  }
  const data = (await res.json()) as { authorizationUrl?: string; nonce?: string };
  const authUrl = data?.authorizationUrl;
  const nonce = data?.nonce;
  if (!authUrl || !nonce) {
    return 'blocked';
  }
  let targetUrl: string;
  try {
    const parsed = new URL(authUrl, window.location.origin);
    if (
      parsed.protocol !== 'https:' &&
      !(window.location.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'))
    ) {
      return 'blocked';
    }
    targetUrl = parsed.toString();
  } catch {
    return 'blocked';
  }

  if (typeof BroadcastChannel !== 'function' || typeof window.open !== 'function') {
    window.location.assign(targetUrl);
    return 'redirected';
  }

  const popup = window.open(targetUrl, 'remote_web_stepup', 'width=520,height=680');
  if (!popup) {
    window.location.assign(targetUrl);
    return 'redirected';
  }

  return new Promise<'completed' | 'blocked'>((resolve) => {
    const ch = new BroadcastChannel(STEP_UP_CHANNEL);
    let settled = false;
    const finish = (outcome: 'completed' | 'blocked') => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      ch.close();
      resolve(outcome);
    };
    const timer = setTimeout(() => finish('blocked'), 120_000);
    ch.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; nonce?: string } | null;
      if (msg?.type === 'step_up_complete' && msg.nonce === nonce) {
        finish('completed');
      }
    };
  });
}

export const authAdapter: AuthAdapter = {
  async signIn(cell: CellConfig) {
    triggerWebStepUp(cell.webBaseUrl, {
      allowedOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
      plane: cell.plane,
    });
    return null;
  },
  async stepUp(cell: CellConfig) {
    triggerWebStepUp(cell.webBaseUrl, {
      allowedOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
      plane: cell.plane,
    });
    return null;
  },
  async stepUpWeb(opts) {
    return performWebStepUp(opts);
  },
  async signOut() {
    // Web uses HttpOnly BFF session cookies (Zero Browser Storage).
  },
  async getValidAccessToken() {
    return null;
  },
  async saveTokens() {
    // Web uses HttpOnly BFF session cookies (Zero Browser Storage).
  },
  getDevBypassToken() {
    return null;
  },
};
