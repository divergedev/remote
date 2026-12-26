import React, { useState } from 'react';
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
import {
  CellSwitcher,
  PluginSlots,
  QrPairModal,
  usePluginRegistry,
  useRemoteApp,
  useSessionStore,
  useTheme,
} from '@divergedev/remote-core';
import { useCallerIdentity } from '@divergedev/remote-plugin-converge';

export const unstable_settings = {
  initialRouteName: 'inbox',
};

export function TabsLayout() {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const { appName } = useRemoteApp();
  const registry = usePluginRegistry();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const insets = useSafeAreaInsets();
  const headerPaddingTop = Platform.OS === 'web' ? 10 : insets.top + 10;
  const headerPaddingLeft = Platform.OS === 'web' ? 16 : Math.max(16, insets.left);
  const headerPaddingRight = Platform.OS === 'web' ? 16 : Math.max(16, insets.right);
  const tabBarPaddingBottom = Platform.OS === 'web' ? 10 : Math.max(insets.bottom, 12);

  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const { data: identity } = useCallerIdentity();
  const [qrOpen, setQrOpen] = useState(false);

  const navItems = registry.getTabs({
    activeCell,
    pairedCells,
    isWeb: Platform.OS === 'web',
  });
  const sessionBanners = registry.getSessionBanners();

  return (
    <View style={[styles.shell, { backgroundColor: theme.bg }]}>
      <View
        style={[
          styles.header,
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
          <Text style={[styles.brand, { color: theme.text }]}>{appName}</Text>
          <CellSwitcher
            currentRegion={identity?.cellRegion ?? activeCell?.cellRegion ?? ''}
            currentDisplayName={identity?.cellDisplayName || activeCell?.displayName || undefined}
            cells={identity?.availableCells ?? []}
            activeCell={activeCell}
            onPressPair={() => router.push('/pair')}
          />
        </View>
        <View style={styles.headerRight}>
          <PluginSlots slot="header.actions" />
          {Platform.OS === 'web' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect Phone"
              onPress={() => setQrOpen(true)}
              style={[styles.connectBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
            >
              <Text style={[styles.connectBtnText, { color: theme.text }]}>Connect Phone</Text>
            </Pressable>
          ) : null}
          {identity && isWide ? (
            <Text style={[styles.identity, { color: theme.textMuted }]} numberOfLines={1}>
              {identity.email || identity.id}
            </Text>
          ) : null}
        </View>
      </View>

      {Platform.OS === 'web' ? (
        <QrPairModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          defaultRegion={identity?.cellRegion || 'us'}
          defaultDisplayName={identity?.cellDisplayName || ''}
        />
      ) : null}

      <View style={[styles.body, isWide ? styles.bodyWide : styles.bodyNarrow]}>
        {isWide ? (
          <View
            accessibilityRole="tablist"
            style={[styles.rail, { backgroundColor: theme.surface, borderRightColor: theme.border }]}
          >
            {navItems.map((item) => {
              const active = pathname === item.match || pathname.startsWith(`${item.match}/`);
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
        ) : null}

        <View style={styles.content}>
          <View style={styles.bannerWrap}>
            {sessionBanners.map((Banner, idx) => (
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
          {navItems.map((item) => {
            const active = pathname === item.match || pathname.startsWith(`${item.match}/`);
            return (
              <Pressable
                key={item.href}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => router.replace(item.href as never)}
                style={styles.tabItem}
              >
                <Text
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
    minHeight: 56,
    paddingBottom: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 40,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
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
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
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
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  tabBar: {
    borderTopWidth: 1,
    flexDirection: 'row',
    paddingTop: 6,
  },
  tabItem: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: {
    fontSize: 12,
  },
});
