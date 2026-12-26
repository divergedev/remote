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
