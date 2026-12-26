import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  logicalKeyFor,
  sanitizeDisplayText,
  useSessionStore,
  useTheme,
  type CellConfig,
} from '@divergedev/remote-core';
import { fetchModuleManifest, ModuleApiError } from '../client';
import type { ManifestResponse } from '../types';

export function ModuleHubScreen() {
  const theme = useTheme();
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const moduleAuthStatus = useSessionStore((s) => s.moduleAuthStatus);
  const setModuleAuthStatus = useSessionStore((s) => s.setModuleAuthStatus);
  const [manifests, setManifests] = useState<Record<string, ManifestResponse>>({});

  useEffect(() => {
    if (modules.length === 0) {
      setManifests({});
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    for (const mod of modules) {
      const lKey = mod.logicalKey || logicalKeyFor(mod);
      fetchModuleManifest(mod, { signal: controller.signal })
        .then((m) => {
          if (cancelled) {
            return;
          }
          setManifests((prev) => ({ ...prev, [lKey]: m }));
          setModuleAuthStatus(lKey, 'connected');
        })
        .catch((err) => {
          if (cancelled) {
            return;
          }
          if (err instanceof ModuleApiError && err.status === 401) {
            setModuleAuthStatus(lKey, 'needs_sign_in');
          } else {
            setModuleAuthStatus(lKey, 'unavailable');
          }
        });
    }
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [modules, setModuleAuthStatus]);

  const openModule = (mod: CellConfig, screenId = 'overview') => {
    const modId = mod.moduleId ?? mod.id;
    router.push(`/p/modules/${encodeURIComponent(modId)}/${encodeURIComponent(screenId)}` as never);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.heading, { color: theme.text }]}>Modules</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        Declarative extensions bound to {activeCell ? sanitizeDisplayText(activeCell.displayName) : 'no active cell'}.
      </Text>

      {modules.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>No modules paired</Text>
          <Text style={[styles.emptyDesc, { color: theme.textMuted }]}>
            Pair an org v3 bundle with modules to extend this cell.
          </Text>
        </View>
      ) : (
        modules.map((mod) => {
          const lKey = mod.logicalKey || logicalKeyFor(mod);
          const m = manifests[lKey];
          const status = moduleAuthStatus[lKey] ?? 'unknown';
          const screenId = m?.tab?.screenId ?? 'overview';
          return (
            <Pressable
              key={lKey}
              accessibilityRole="button"
              onPress={() => openModule(mod, screenId)}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  {sanitizeDisplayText(m?.displayName ?? mod.displayName)}
                </Text>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor:
                        status === 'connected'
                          ? theme.okBg
                          : status === 'needs_sign_in'
                            ? theme.warnBg
                            : theme.surfaceAlt,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusText,
                      {
                        color:
                          status === 'connected'
                            ? theme.okText
                            : status === 'needs_sign_in'
                              ? theme.warnText
                              : theme.textMuted,
                      },
                    ]}
                  >
                    {status === 'connected'
                      ? 'Connected'
                      : status === 'needs_sign_in'
                        ? 'Sign in required'
                        : status === 'unavailable'
                          ? 'Unavailable'
                          : 'Checking'}
                  </Text>
                </View>
              </View>
              {m?.description ? (
                <Text style={[styles.cardDesc, { color: theme.textMuted }]}>
                  {sanitizeDisplayText(m.description)}
                </Text>
              ) : null}
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Owner: {sanitizeDisplayText(m?.ownerTeam ?? mod.ownerTeam ?? 'Unspecified')} · {sanitizeDisplayText(mod.cellRegion)}
              </Text>
              {m?.sunsetAt ? (
                <View style={[styles.sunsetBox, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                  <Text style={[styles.sunsetText, { color: theme.warnText }]}>
                    Deprecated (sunset {sanitizeDisplayText(m.sunsetAt)})
                    {m.migrationMessage ? `: ${sanitizeDisplayText(m.migrationMessage)}` : ''}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 12,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 20,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  cardDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  meta: {
    fontSize: 12,
  },
  sunsetBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginTop: 4,
  },
  sunsetText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
