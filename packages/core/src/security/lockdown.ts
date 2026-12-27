import type { RemotePlugin } from '../plugins/types';

export interface ZeroOtaExpoConfigLike {
  updates?: {
    enabled?: boolean;
    url?: string;
    checkAutomatically?: string;
  };
}

/**
 * Verifies at boot that every registered plugin has a unique ID explicitly listed
 * in the compile-time allowlist. Fails closed on duplicates or unknown plugin IDs.
 */
export function assertPinnedPlugins(
  plugins: readonly RemotePlugin[],
  allowedIds: readonly string[],
): readonly RemotePlugin[] {
  const allowed = new Set(allowedIds.map((id) => id.trim()).filter(Boolean));
  const seen = new Set<string>();
  for (const plugin of plugins) {
    const id = (plugin?.id ?? '').trim();
    if (!id) {
      throw new Error('LOCKDOWN: plugin missing required id');
    }
    if (!allowed.has(id)) {
      throw new Error(`LOCKDOWN: plugin "${id}" is not in the compile-time allowlist`);
    }
    if (seen.has(id)) {
      throw new Error(`LOCKDOWN: duplicate plugin id "${id}"`);
    }
    seen.add(id);
  }
  return Object.freeze([...plugins]);
}

/**
 * Verifies an Expo config explicitly disables over-the-air (OTA) JS updates
 * so only signed, compile-time-pinned bundles can execute.
 */
export function assertZeroOtaExpoConfig(config: ZeroOtaExpoConfigLike): void {
  const updates = config?.updates;
  if (!updates || updates.enabled !== false) {
    throw new Error('LOCKDOWN: Expo config must set updates.enabled = false');
  }
  if (typeof updates.url === 'string' && updates.url.trim().length > 0) {
    throw new Error('LOCKDOWN: Expo config must not specify updates.url when zero-OTA is enforced');
  }
  if (updates.checkAutomatically && updates.checkAutomatically !== 'NEVER') {
    throw new Error('LOCKDOWN: Expo config must set updates.checkAutomatically = "NEVER"');
  }
}
