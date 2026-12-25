import { isSafeHttpUrl } from './errors';
import type { AuthAdapter } from './auth';
import type { CellConfig } from '../types/cell';

export function triggerWebStepUp(refreshUrl?: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  const target = refreshUrl && isSafeHttpUrl(refreshUrl) ? refreshUrl : `${window.location.origin}/ui/inbox`;
  window.location.assign(target);
}

export const authAdapter: AuthAdapter = {
  async signIn(cell: CellConfig) {
    triggerWebStepUp(cell.webBaseUrl);
    return null;
  },
  async stepUp(cell: CellConfig) {
    triggerWebStepUp(cell.webBaseUrl);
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
