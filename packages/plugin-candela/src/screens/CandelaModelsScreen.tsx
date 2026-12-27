import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SessionErrorBanner,
  SlideToConfirm,
  useTheme,
  type PluginRouteProps,
} from '@divergedev/remote-core';
import { toFiniteNumber } from '../api/client';
import {
  useCandelaCell,
  useCandelaModelCatalog,
  useUpdateCandelaModelEnabled,
} from '../api/queries';
import type { CandelaModelCatalogEntry } from '../api/types';
import { CandelaSubNav, CandelaUnpairedState } from '../components/CandelaSubNav';

function fmtPrice(value: number): string {
  return `$${Number.isFinite(value) ? value.toFixed(2) : '0.00'}/1M`;
}

export default function CandelaModelsScreen(_props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const cell = useCandelaCell();
  const catalogQ = useCandelaModelCatalog(true);
  const updateModel = useUpdateCandelaModelEnabled();
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);

  if (!cell) {
    return <CandelaUnpairedState />;
  }

  const models = catalogQ.data?.models ?? [];
  const adminEditable = catalogQ.data?.adminEditable === true;

  const handleToggle = async (entry: CandelaModelCatalogEntry) => {
    setActionError(null);
    setPendingModelId(entry.modelId);
    try {
      await updateModel.mutateAsync({ entry, enabled: !entry.enabled });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingModelId(null);
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.container}
    >
      <SessionErrorBanner plane="candela" />

      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Model Catalog</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Pricing and availability for {cell.displayName}
        </Text>
      </View>

      <CandelaSubNav active="models" />

      {actionError ? (
        <View style={[styles.card, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
          <Text style={[styles.meta, { color: theme.dangerText }]}>{actionError}</Text>
        </View>
      ) : null}

      {catalogQ.isError ? (
        <View style={[styles.card, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
          <Text style={[styles.meta, { color: theme.dangerText }]}>
            Failed to load model catalog:{' '}
            {catalogQ.error instanceof Error ? catalogQ.error.message : String(catalogQ.error)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading model catalog"
            onPress={() => void catalogQ.refetch()}
            style={[styles.retryBtn, { borderColor: theme.danger }]}
          >
            <Text style={[styles.retryText, { color: theme.dangerText }]}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {catalogQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}

      {!catalogQ.isLoading && !catalogQ.isError && models.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.meta, { color: theme.textMuted }]}>No models found in catalog.</Text>
        </View>
      ) : null}

      {models.map((entry) => {
        const inputPrice = toFiniteNumber(entry.inputPerMillion);
        const outputPrice = toFiniteNumber(entry.outputPerMillion);
        const isBusy = updateModel.isPending && pendingModelId === entry.modelId;
        const actionVerb = entry.enabled ? 'Disable' : 'Enable';

        return (
          <View
            key={`${entry.provider ?? 'default'}:${entry.modelId}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.rowTop}>
              <View style={styles.info}>
                <Text style={[styles.modelId, { color: theme.text }]}>{entry.modelId}</Text>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {entry.provider || 'unknown provider'}
                </Text>
              </View>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: entry.enabled ? theme.okBg : theme.dangerBg,
                    borderColor: entry.enabled ? theme.ok : theme.danger,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: entry.enabled ? theme.okText : theme.dangerText },
                  ]}
                >
                  {entry.enabled ? 'Enabled' : 'Disabled'}
                </Text>
              </View>
            </View>

            <View style={styles.pricingRow}>
              <Text style={[styles.priceText, { color: theme.textMuted }]}>
                Input: {fmtPrice(inputPrice)}
              </Text>
              <Text style={[styles.priceText, { color: theme.textMuted }]}>
                Output: {fmtPrice(outputPrice)}
              </Text>
            </View>

            {adminEditable ? (
              <SlideToConfirm
                label={`${actionVerb.toLowerCase()} ${entry.modelId}`}
                confirmLabel={actionVerb}
                danger={entry.enabled}
                busy={isBusy}
                onConfirm={() => handleToggle(entry)}
              />
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
  },
  header: {
    gap: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 13,
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 10,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  info: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modelId: {
    fontSize: 15,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  pricingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  priceText: {
    fontSize: 13,
    fontWeight: '600',
  },
  retryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
