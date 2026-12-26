import type {
  MatchedPluginRoute,
  PluginSlotEntry,
  PluginSlotId,
  PluginVisibilityContext,
  RemotePlugin,
  ResolvedPluginTab,
} from './types';

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

function normalizeRoutePath(raw: string): string {
  return raw.trim().replace(/^\/+/, '').replace(/\/+$/, '');
}

function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const normPattern = normalizeRoutePath(pattern);
  const normPath = normalizeRoutePath(path);

  if (!normPattern && !normPath) {
    return Object.create(null) as Record<string, string>;
  }

  const patternParts = normPattern ? normPattern.split('/') : [];
  const pathParts = normPath ? normPath.split('/') : [];

  if (patternParts.length !== pathParts.length) {
    return null;
  }

  const params: Record<string, string> = Object.create(null);
  for (let i = 0; i < patternParts.length; i++) {
    const seg = patternParts[i];
    const actual = pathParts[i];
    if (seg.startsWith(':')) {
      const key = seg.slice(1);
      if (!key || !actual) {
        return null;
      }
      try {
        params[key] = decodeURIComponent(actual);
      } catch {
        return null;
      }
      continue;
    }
    if (seg !== actual) {
      return null;
    }
  }
  return params;
}

export interface PluginRegistry {
  getPlugins(): RemotePlugin[];
  getPlugin(id: string): RemotePlugin | undefined;
  getTabs(ctx: PluginVisibilityContext): ResolvedPluginTab[];
  matchRoute(pluginId: string, subpath: string): MatchedPluginRoute | null;
  getSlots(slot: PluginSlotId): PluginSlotEntry[];
  getRootBridges(): NonNullable<RemotePlugin['RootBridge']>[];
  getSessionBanners(): NonNullable<RemotePlugin['SessionBanner']>[];
}

export function createPluginRegistry(plugins: RemotePlugin[]): PluginRegistry {
  const byId = new Map<string, RemotePlugin>();

  for (const plugin of plugins) {
    if (!PLUGIN_ID_RE.test(plugin.id)) {
      throw new Error(`Invalid plugin id "${plugin.id}": expected lowercase slug matching ${PLUGIN_ID_RE}.`);
    }
    if (byId.has(plugin.id)) {
      throw new Error(`Duplicate plugin id "${plugin.id}".`);
    }
    byId.set(plugin.id, plugin);
  }

  const ordered = Array.from(byId.values());

  return {
    getPlugins: () => ordered,
    getPlugin: (id) => byId.get(id),
    getTabs(ctx) {
      const tabs: ResolvedPluginTab[] = [];
      for (const plugin of ordered) {
        for (const tab of plugin.tabs ?? []) {
          if (tab.isVisible && !tab.isVisible(ctx)) {
            continue;
          }
          tabs.push({ ...tab, pluginId: plugin.id });
        }
      }
      return tabs.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
    },
    matchRoute(pluginId, subpath) {
      const plugin = byId.get(pluginId);
      if (!plugin || !plugin.routes?.length) {
        return null;
      }
      const normPath = normalizeRoutePath(subpath);
      for (const route of plugin.routes) {
        const params = matchPattern(route.pattern, normPath);
        if (params !== null) {
          return { plugin, route, params, path: normPath };
        }
      }
      return null;
    },
    getSlots(slot) {
      const entries: PluginSlotEntry[] = [];
      for (const plugin of ordered) {
        for (const entry of plugin.slots ?? []) {
          if (entry.slot === slot) {
            entries.push(entry);
          }
        }
      }
      return entries.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    },
    getRootBridges() {
      return ordered
        .map((p) => p.RootBridge)
        .filter((b): b is NonNullable<RemotePlugin['RootBridge']> => Boolean(b));
    },
    getSessionBanners() {
      return ordered
        .map((p) => p.SessionBanner)
        .filter((b): b is NonNullable<RemotePlugin['SessionBanner']> => Boolean(b));
    },
  };
}
