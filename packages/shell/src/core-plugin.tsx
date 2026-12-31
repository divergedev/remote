import React, { useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  isGuidedWorkspace,
  logicalKeyFor,
  sanitizeDisplayText,
  useSessionStore,
  useTheme,
  useUIStore,
  type RemotePlugin,
} from '@divergedev/remote-core';

import { useCallerIdentity, useControlFlags, useFactorySummary } from '@divergedev/remote-plugin-converge';

function MoreHubScreen() {
  const theme = useTheme();
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const demoMode = useSessionStore((s) => s.demoMode);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const { data: identity } = useCallerIdentity();
  const capabilities = identity?.capabilities ?? null;
  const guidedPreview = useUIStore((s) => s.guidedPreview);
  const setGuidedPreview = useUIStore((s) => s.setGuidedPreview);
  const canToggleGuidedPreview =
    !isGuidedWorkspace(capabilities) && capabilities != null && !demoMode;
  const flagsRes = useControlFlags();
  const summaryRes = useFactorySummary();
  const opsAlertActive = Boolean(
    flagsRes?.data?.paused ?? summaryRes?.data?.controlFlags?.paused ?? summaryRes?.data?.canaryCircuitOpen,
  );
  const hasDiverge = pairedCells.some(
    (c) => (c.plane ?? 'converge').trim().toLowerCase() === 'diverge',
  );

  const handleToggleGuidedPreview = () => {
    if (!canToggleGuidedPreview) {
      return;
    }
    const next = !guidedPreview;
    setGuidedPreview(next);
    if (next) {
      router.replace('/missions' as never);
    }
  };

  const items: { label: string; subtitle: string; href: string; alertDot?: boolean }[] = [
    {
      label: 'Ops & Safety',
      subtitle: opsAlertActive
        ? 'Attention: Factory paused or breaker open'
        : 'Pause, resume, breaker & kill-switch controls',
      href: '/(tabs)/ops',
      alertDot: opsAlertActive,
    },
    { label: 'Catalog', subtitle: 'Work orders, repositories, and templates', href: '/(tabs)/catalog' },
  ];
  if (modules.length > 0) {
    items.push({
      label: 'Modules',
      subtitle: `${modules.length} declarative module${modules.length === 1 ? '' : 's'} bound`,
      href: '/p/ext',
    });
  }
  if (hasDiverge) {
    items.push({
      label: 'Diverge',
      subtitle: 'Environments, previews, and agent tasks',
      href: '/p/diverge/hub',
    });
  }
  items.push(
    { label: 'Connection Doctor', subtitle: 'Inspect active cells, auth status & errors (no secrets)', href: '/p/core/doctor' },
    { label: 'Pair / Manage Cells', subtitle: 'Switch, scan QR, or unpair cells', href: '/pair' },
  );

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.heading, { color: theme.text }]}>More</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        Active cell: {activeCell ? sanitizeDisplayText(activeCell.displayName) : 'None'}
      </Text>

      <View style={styles.list}>
        {canToggleGuidedPreview ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleToggleGuidedPreview}
            style={[
              styles.card,
              guidedPreview
                ? { backgroundColor: theme.warnBg, borderColor: theme.warn }
                : { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.cardTitle, { color: guidedPreview ? theme.warnText : theme.text }]}>
              {guidedPreview ? 'Exit Guided Preview' : 'Guided View'}
            </Text>
            <Text style={[styles.cardSub, { color: guidedPreview ? theme.warnText : theme.textMuted }]}>
              {guidedPreview
                ? 'Return to full operator workspace'
                : 'Preview the simplified contributor workspace'}
            </Text>
          </Pressable>
        ) : null}
        {items.map((item) => (
          <Pressable
            key={item.href}
            accessibilityRole="button"
            onPress={() => router.push(item.href as never)}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {item.alertDot ? (
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.warn }} />
              ) : null}
              <Text style={[styles.cardTitle, { color: theme.text }]}>{item.label}</Text>
            </View>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>{item.subtitle}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

function ConnectionDoctorScreen() {
  const theme = useTheme();
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const moduleAuthStatus = useSessionStore((s) => s.moduleAuthStatus);
  const errorsByKey = useSessionStore((s) => s.errorsByKey);
  const orgPolicy = useSessionStore((s) => s.orgPolicy);

  const errorEntries = Object.entries(errorsByKey);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.heading, { color: theme.text }]}>Connection Doctor</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        Platform: {Platform.OS} · Paired cells: {pairedCells.length} · Clipboard disabled:{' '}
        {orgPolicy.disableClipboard ? 'Yes' : 'No'} · External links disabled:{' '}
        {orgPolicy.disableExternalLinks ? 'Yes' : 'No'}
      </Text>

      <Text style={[styles.sectionTitle, { color: theme.text }]}>Paired Cells & Modules</Text>
      {pairedCells.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.cardSub, { color: theme.textMuted }]}>No cells paired yet.</Text>
        </View>
      ) : (
        pairedCells.map((cell) => {
          const lKey = cell.logicalKey || logicalKeyFor(cell);
          const isActive = cell.apiBaseUrl === activeCellUrl;
          const isMod = (cell.plane ?? 'converge').trim().toLowerCase() === 'module';
          const modStatus = isMod ? (moduleAuthStatus[lKey] ?? 'unknown') : undefined;
          return (
            <View
              key={lKey}
              style={[
                styles.card,
                {
                  backgroundColor: theme.surface,
                  borderColor: isActive ? theme.primary : theme.border,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: theme.text }]}>
                {isActive ? '● ' : ''}
                {sanitizeDisplayText(cell.displayName)} ({(cell.plane ?? 'converge').toUpperCase()})
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Region: {sanitizeDisplayText(cell.cellRegion)} · Tier:{' '}
                {(cell.environmentTier ?? 'unspecified').toUpperCase()} · Response mode:{' '}
                {cell.responseMode ?? 'query'}
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Origin: {sanitizeDisplayText(cell.apiBaseUrl)}
              </Text>
              {cell.webApiPath ? (
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Web proxy: {sanitizeDisplayText(cell.webApiPath)}
                </Text>
              ) : null}
              {modStatus ? (
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Module status: {modStatus}
                </Text>
              ) : null}
            </View>
          );
        })
      )}

      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        Active Errors ({errorEntries.length})
      </Text>
      {errorEntries.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.okBg, borderColor: theme.ok }]}>
          <Text style={[styles.cardSub, { color: theme.okText }]}>No active transport or auth errors.</Text>
        </View>
      ) : (
        errorEntries.map(([key, err]) => (
          <View
            key={key}
            style={[styles.card, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}
          >
            <Text style={[styles.cardTitle, { color: theme.warnText }]}>{err.kind}</Text>
            <Text style={[styles.meta, { color: theme.warnText }]}>
              Key: {sanitizeDisplayText(key.replace(/\0/g, '/'))}
            </Text>
            <Text style={[styles.cardSub, { color: theme.warnText }]}>
              {sanitizeDisplayText(err.message)}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

export const corePlugin: RemotePlugin = {
  id: 'core',
  name: 'Core',
  routes: [
    {
      pattern: 'more',
      title: 'More',
      component: MoreHubScreen,
    },
    {
      pattern: 'doctor',
      title: 'Connection Doctor',
      component: ConnectionDoctorScreen,
    },
  ],
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 10,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 18,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 8,
  },
  list: {
    gap: 8,
    marginTop: 6,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 13,
  },
  meta: {
    fontSize: 12,
  },
});
