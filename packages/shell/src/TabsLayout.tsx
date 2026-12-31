import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Slot, usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import {
  CellSwitcher,
  CommandPalette,
  PluginSlots,
  QrPairModal,
  isGuidedWorkspace,
  resolveGuidedMode,
  sanitizeDisplayText,
  usePluginRegistry,
  useRemoteApp,
  useSessionStore,
  useTheme,
  useUIStore,
  type CommandPaletteItem,
  type ResolvedPluginTab,
} from '@divergedev/remote-core';
import { useCallerIdentity } from '@divergedev/remote-plugin-converge';

export const unstable_settings = {
  initialRouteName: 'inbox',
};

export function isTabActive(pathname: string, item: ResolvedPluginTab): boolean {
  const prefixes = item.matchPrefixes && item.matchPrefixes.length > 0 ? item.matchPrefixes : [item.match];
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Selects up to 5 bottom tabs for narrow (< 768px) viewports according to Stage 1 adaptive rules:
 *  - Diverge + (Modules or Ops) => Inbox · Missions · Floor · Diverge · More
 *  - Modules (no Diverge)       => Inbox · Missions · Floor · Ops · Modules
 *  - Default                    => Inbox · Missions · Floor · Catalog · Ops
 */
export function selectMobileTabs(navItems: ResolvedPluginTab[]): ResolvedPluginTab[] {
  if (navItems.length <= 5) {
    return navItems;
  }
  const byId = new Map(navItems.map((t) => [t.id, t]));
  const hasDiverge = byId.has('diverge');
  const hasModules = byId.has('modules');

  if (hasDiverge) {
    const pinnedIds = new Set(['inbox', 'missions', 'floor', 'diverge']);
    const base = ['inbox', 'missions', 'floor', 'diverge']
      .map((id) => byId.get(id))
      .filter((t): t is ResolvedPluginTab => Boolean(t));
    const overflowPrefixes = Array.from(
      new Set([
        '/p/core',
        '/ops',
        '/catalog',
        '/p/ext',
        ...navItems
          .filter((t) => !pinnedIds.has(t.id))
          .flatMap((t) => (t.matchPrefixes && t.matchPrefixes.length > 0 ? t.matchPrefixes : [t.match])),
      ]),
    );
    base.push({
      id: 'more',
      pluginId: 'core',
      label: 'More',
      href: '/p/core/more',
      match: '/p/core/more',
      matchPrefixes: overflowPrefixes,
      order: 99,
    });
    return base.slice(0, 5);
  }

  if (hasModules) {
    const picks = ['inbox', 'missions', 'floor', 'ops', 'modules']
      .map((id) => byId.get(id))
      .filter((t): t is ResolvedPluginTab => Boolean(t));
    if (picks.length === 5) {
      return picks;
    }
  }

  return navItems.slice(0, 5);
}

export function TabsLayout() {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { appName } = useRemoteApp();
  const registry = usePluginRegistry();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const insets = useSafeAreaInsets();
  const headerPaddingTop = Platform.OS === 'web' ? 10 : insets.top + 10;
  const headerPaddingLeft = Platform.OS === 'web' ? 12 : Math.max(12, insets.left);
  const headerPaddingRight = Platform.OS === 'web' ? 12 : Math.max(12, insets.right);
  const tabBarPaddingBottom = Platform.OS === 'web' ? 8 : Math.max(insets.bottom, 10);

  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const switchCell = useSessionStore((s) => s.switchCell);
  const demoMode = useSessionStore((s) => s.demoMode);
  const exitDemoMode = useSessionStore((s) => s.exitDemoMode);
  const modulesForActiveCell = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const { data: identity } = useCallerIdentity();
  const workspaceCapabilities = identity?.capabilities ?? null;
  const capabilityGuided = isGuidedWorkspace(workspaceCapabilities);
  const guidedPreview = useUIStore((s) => s.guidedPreview);
  const setGuidedPreview = useUIStore((s) => s.setGuidedPreview);
  const canToggleGuidedPreview =
    !capabilityGuided && workspaceCapabilities != null && !demoMode;
  const isGuidedMode = resolveGuidedMode(
    workspaceCapabilities,
    canToggleGuidedPreview && guidedPreview,
  );
  const [qrOpen, setQrOpen] = useState(false);

  const handleToggleGuidedPreview = () => {
    if (!canToggleGuidedPreview) {
      return;
    }
    const next = !guidedPreview;
    setGuidedPreview(next);
    if (next) {
      const normalized = pathname || '/';
      const allowedInGuided =
        normalized === '/' ||
        normalized === '/inbox' ||
        normalized.startsWith('/inbox/') ||
        normalized === '/missions' ||
        normalized.startsWith('/missions/');
      if (!allowedInGuided) {
        router.replace('/missions' as never);
      }
    }
  };

  const allNavItems = registry.getTabs({
    activeCell,
    pairedCells,
    isWeb: Platform.OS === 'web',
    capabilities: workspaceCapabilities,
    isGuidedMode,
  });
  const navItems = useMemo(
    () => (demoMode ? allNavItems.filter((t) => t.pluginId === 'ext') : allNavItems),
    [allNavItems, demoMode],
  );
  const mobileTabs = useMemo(() => selectMobileTabs(navItems), [navItems]);
  const sessionBanners = registry.getSessionBanners();

  const paletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];
    for (const tab of navItems) {
      items.push({
        id: `nav-${tab.pluginId}-${tab.id}`,
        label: tab.label,
        subtitle: tab.href,
        group: 'Navigate',
        keywords: `${tab.pluginId} ${tab.id}`,
        onSelect: () => router.replace(tab.href as never),
      });
    }
    if (!isGuidedMode) {
      items.push({
        id: 'nav-core-doctor',
        label: 'Connection Doctor',
        subtitle: 'Inspect active cells and errors',
        group: 'Navigate',
        keywords: 'doctor debug status errors',
        onSelect: () => router.push('/p/core/doctor' as never),
      });
    }
    for (const mod of modulesForActiveCell) {
      const modId = mod.moduleId ?? mod.id;
      items.push({
        id: `mod-${modId}`,
        label: sanitizeDisplayText(mod.displayName),
        subtitle: `${mod.cellRegion} · module`,
        group: 'Modules',
        keywords: modId,
        onSelect: () => router.push(`/p/ext/${encodeURIComponent(modId)}/overview` as never),
      });
    }
    for (const cell of pairedCells) {
      if ((cell.plane ?? 'converge').trim().toLowerCase() === 'module') {
        continue;
      }
      items.push({
        id: `cell-${cell.logicalKey ?? cell.apiBaseUrl}`,
        label: sanitizeDisplayText(cell.displayName),
        subtitle: `${(cell.plane ?? 'converge').toUpperCase()} · ${cell.cellRegion}`,
        group: 'Switch Cell',
        keywords: `${cell.cellRegion} ${cell.plane ?? 'converge'}`,
        onSelect: () => switchCell(cell.apiBaseUrl, queryClient),
      });
    }
    if (canToggleGuidedPreview) {
      items.push({
        id: 'toggle-guided-preview',
        label: guidedPreview ? 'Exit Guided Mode Preview' : 'Preview Guided Mode',
        subtitle: guidedPreview
          ? 'Return to full operator workspace'
          : 'Inspect workspace as a guided contributor (in-memory)',
        group: 'Workspace',
        keywords: 'guided preview view mode pm designer',
        onSelect: handleToggleGuidedPreview,
      });
    }
    return items;
  }, [canToggleGuidedPreview, guidedPreview, handleToggleGuidedPreview, isGuidedMode, modulesForActiveCell, navItems, pairedCells, queryClient, router, switchCell]);

  return (
    <View style={[styles.shell, { backgroundColor: theme.bg }]}>
      <View
        style={[
          styles.header,
          isWide ? styles.headerWide : styles.headerNarrow,
          {
            backgroundColor: theme.surface,
            borderBottomColor: theme.border,
            paddingTop: headerPaddingTop,
            paddingLeft: headerPaddingLeft,
            paddingRight: headerPaddingRight,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <Text accessibilityRole="header" style={[styles.brand, { color: theme.text }]} numberOfLines={1}>
            {appName}
          </Text>
          {capabilityGuided ? (
            <View
              accessibilityLabel="Guided workspace mode"
              style={[styles.modeBadge, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
            >
              <Text style={[styles.modeBadgeText, { color: theme.textMuted }]}>Guided</Text>
            </View>
          ) : canToggleGuidedPreview && guidedPreview ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Exit Guided Mode Preview"
              onPress={handleToggleGuidedPreview}
              style={[styles.connectBtn, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
            >
              <Text numberOfLines={1} style={[styles.connectBtnText, { color: theme.warnText }]}>
                Guided Preview · Exit
              </Text>
            </Pressable>
          ) : null}
          <CellSwitcher
            currentRegion={identity?.cellRegion ?? activeCell?.cellRegion ?? ''}
            currentDisplayName={identity?.cellDisplayName || activeCell?.displayName || undefined}
            cells={identity?.availableCells ?? []}
            activeCell={activeCell}
            onPressPair={() => router.push('/pair')}
          />
          {demoMode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Exit Demo Mode"
              onPress={() => {
                exitDemoMode(queryClient);
                router.replace('/pair' as never);
              }}
              style={[styles.connectBtn, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
            >
              <Text numberOfLines={1} style={[styles.connectBtnText, { color: theme.warnText }]}>
                DEMO · Exit
              </Text>
            </Pressable>
          ) : null}
        </View>
        {isWide ? (
          <View style={styles.headerRight}>
            <PluginSlots slot="header.actions" />
            {canToggleGuidedPreview && !guidedPreview ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Preview Guided Mode"
                onPress={handleToggleGuidedPreview}
                style={[styles.connectBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.connectBtnText, { color: theme.textMuted }]}>Guided View</Text>
              </Pressable>
            ) : null}
            {Platform.OS === 'web' && !demoMode && !isGuidedMode ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Connect Phone"
                onPress={() => setQrOpen(true)}
                style={[styles.connectBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.connectBtnText, { color: theme.text }]}>Connect Phone</Text>
              </Pressable>
            ) : null}
            {identity ? (
              <Text style={[styles.identity, { color: theme.textMuted }]} numberOfLines={1}>
                {identity.email || identity.id}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {Platform.OS === 'web' ? (
        <>
          <QrPairModal
            open={qrOpen}
            onClose={() => setQrOpen(false)}
            defaultRegion={identity?.cellRegion || 'us'}
            defaultDisplayName={identity?.cellDisplayName || ''}
          />
          {isWide ? <CommandPalette items={paletteItems} /> : null}
        </>
      ) : null}

      <View style={[styles.body, isWide ? styles.bodyWide : styles.bodyNarrow]}>
        {isWide ? (
          <View
            style={[styles.rail, { backgroundColor: theme.surface, borderRightColor: theme.border }]}
          >
            <View accessibilityRole="tablist" style={styles.railTabs}>
              {navItems.map((item) => {
                const active = isTabActive(pathname, item);
                return (
                  <Pressable
                    key={item.href}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => router.replace(item.href as never)}
                    style={[
                      styles.railItem,
                      active ? { backgroundColor: theme.surfaceAlt } : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.navText,
                        { color: active ? theme.primary : theme.textMuted, fontWeight: active ? '700' : '500' },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {!isGuidedMode ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/p/core/doctor' as never)}
                style={styles.railItem}
              >
                <Text style={[styles.navText, { color: theme.textMuted, fontSize: 12 }]}>
                  Connection Doctor
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.content}>
          <View style={styles.bannerWrap}>
            {sessionBanners.slice(0, 1).map((Banner, idx) => (
              <Banner key={idx} />
            ))}
          </View>
          <Slot />
        </View>
      </View>

      {!isWide ? (
        <View
          accessibilityRole="tablist"
          style={[
            styles.tabBar,
            {
              backgroundColor: theme.surface,
              borderTopColor: theme.border,
              paddingBottom: tabBarPaddingBottom,
            },
          ]}
        >
          {mobileTabs.map((item) => {
            const active = isTabActive(pathname, item);
            return (
              <Pressable
                key={item.href}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => router.replace(item.href as never)}
                style={styles.tabItem}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabText,
                    { color: active ? theme.primary : theme.textMuted, fontWeight: active ? '700' : '500' },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export default TabsLayout;

const styles = StyleSheet.create({
  shell: {
    flex: 1,
  },
  header: {
    minHeight: 52,
    paddingBottom: 8,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    zIndex: 40,
  },
  headerWide: {
    flexWrap: 'wrap',
  },
  headerNarrow: {
    flexWrap: 'nowrap',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
    zIndex: 40,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexShrink: 1,
    minWidth: 0,
  },
  brand: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.3,
    flexShrink: 0,
  },
  modeBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 0,
  },
  modeBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  connectBtn: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  connectBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  identity: {
    fontSize: 12,
    maxWidth: 260,
  },
  body: {
    flex: 1,
    minHeight: 0,
  },
  bodyWide: {
    flexDirection: 'row',
  },
  bodyNarrow: {
    flexDirection: 'column',
  },
  rail: {
    width: 176,
    borderRightWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    gap: 4,
  },
  railTabs: {
    gap: 4,
  },
  railItem: {
    minHeight: 40,
    borderRadius: 8,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  navText: {
    fontSize: 14,
  },
  content: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  bannerWrap: {
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  tabBar: {
    borderTopWidth: 1,
    flexDirection: 'row',
    paddingTop: 4,
  },
  tabItem: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  tabText: {
    fontSize: 11,
  },
});
