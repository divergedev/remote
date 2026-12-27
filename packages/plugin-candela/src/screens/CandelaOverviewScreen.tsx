import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SessionErrorBanner, useTheme, type PluginRouteProps } from '@divergedev/remote-core';
import { computeCacheHitRatio, toFiniteNumber } from '../api/client';
import {
  useCandelaAuthToken,
  useCandelaCell,
  useCandelaModelBreakdown,
  useCandelaUsageSummary,
} from '../api/queries';
import { CandelaSubNav, CandelaUnpairedState } from '../components/CandelaSubNav';

function fmtUsd(value: number): string {
  return `$${Number.isFinite(value) ? value.toFixed(2) : '0.00'}`;
}

function fmtPct(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function fmtBarPercent(value: number, maxValue: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(maxValue) || maxValue <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((value / maxValue) * 100)));
}

export default function CandelaOverviewScreen(_props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const router = useRouter();
  const cell = useCandelaCell();
  const tokenQ = useCandelaAuthToken();
  const summaryQ = useCandelaUsageSummary(24);
  const breakdownQ = useCandelaModelBreakdown(24);

  if (!cell) {
    return <CandelaUnpairedState />;
  }

  const summary = summaryQ.data;
  const totalSpendUsd = toFiniteNumber(summary?.totalCostUsd);
  const totalCalls = Math.round(toFiniteNumber(summary?.totalLlmCalls));
  const rawErrorRate = toFiniteNumber(summary?.errorRate);
  const errorRate = Math.max(0, Math.min(1, rawErrorRate));
  const avgLatencyMs = Math.round(toFiniteNumber(summary?.avgLatencyMs));
  const cacheHitRatio = computeCacheHitRatio(
    summary?.totalCacheReadTokens,
    summary?.totalPromptTokens,
    summary?.totalInputTokens,
  );

  const models = breakdownQ.data?.models ?? [];
  const maxSpend = models.reduce(
    (max, item) => Math.max(max, toFiniteNumber(item.costUsd)),
    0,
  );

  const noToken = !tokenQ.isLoading && !tokenQ.data;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.container}
    >
      <SessionErrorBanner plane="candela" />

      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>
          Candela — {cell.displayName}
        </Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Metadata-only LLM gateway usage (last 24h)
        </Text>
      </View>

      <CandelaSubNav active="overview" />

      {noToken ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.cardTitle, { color: theme.text }]}>Authentication Required</Text>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Sign in to {cell.displayName} to load spend and cache telemetry.
          </Text>
        </View>
      ) : null}

      {summaryQ.isError ? (
        <View style={[styles.card, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
          <Text style={[styles.meta, { color: theme.dangerText }]}>
            Failed to load usage summary:{' '}
            {summaryQ.error instanceof Error ? summaryQ.error.message : String(summaryQ.error)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading usage summary"
            onPress={() => void summaryQ.refetch()}
            style={[styles.retryBtn, { borderColor: theme.danger }]}
          >
            <Text style={[styles.retryText, { color: theme.dangerText }]}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {summaryQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}

      <View style={styles.kpiGrid}>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>24h Spend</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>{fmtUsd(totalSpendUsd)}</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>LLM Calls</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>{totalCalls}</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Cache Hit %</Text>
          <Text style={[styles.kpiValue, { color: theme.ok }]}>{fmtPct(cacheHitRatio)}</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Error Rate</Text>
          <Text style={[styles.kpiValue, { color: errorRate > 0.05 ? theme.danger : theme.text }]}>
            {fmtPct(errorRate)}
          </Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Avg Latency</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>{avgLatencyMs} ms</Text>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Model Breakdown</Text>
        {breakdownQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
        {!breakdownQ.isLoading && models.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No model usage recorded.</Text>
        ) : null}
        {models.map((item) => {
          const spend = toFiniteNumber(item.costUsd);
          const calls = Math.round(toFiniteNumber(item.callCount));
          const hit = computeCacheHitRatio(
            item.cacheReadTokens,
            item.promptTokens,
            item.inputTokens,
          );
          const pct = fmtBarPercent(spend, maxSpend);
          return (
            <View key={`${item.provider ?? 'default'}:${item.model}`} style={styles.modelRow}>
              <View style={styles.modelHeader}>
                <View style={styles.modelTitleWrap}>
                  <Text style={[styles.modelId, { color: theme.text }]}>{item.model}</Text>
                  {item.provider ? (
                    <Text style={[styles.meta, { color: theme.textMuted }]}>{item.provider}</Text>
                  ) : null}
                </View>
                <Text style={[styles.modelSpend, { color: theme.text }]}>{fmtUsd(spend)}</Text>
              </View>
              <View style={[styles.barTrack, { backgroundColor: theme.surfaceAlt }]}>
                <View
                  style={[
                    styles.barFill,
                    { backgroundColor: theme.primary, width: `${pct}%` },
                  ]}
                />
              </View>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {calls} calls · {fmtPct(hit)} cache hit
              </Text>
            </View>
          );
        })}
      </View>

      <View style={styles.quickLinks}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Model Catalog"
          onPress={() => router.push('/p/candela/models' as never)}
          style={[styles.linkBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.linkText, { color: theme.primary }]}>Manage Model Catalog →</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Budgets and Jobs"
          onPress={() => router.push('/p/candela/budgets' as never)}
          style={[styles.linkBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.linkText, { color: theme.primary }]}>View Budgets & Jobs →</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 14,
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
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    flexGrow: 1,
    minWidth: 140,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  modelRow: {
    gap: 6,
  },
  modelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  modelTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  modelId: {
    fontSize: 14,
    fontWeight: '700',
  },
  modelSpend: {
    fontSize: 14,
    fontWeight: '700',
  },
  barTrack: {
    height: 8,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: {
    height: 8,
    borderRadius: 999,
  },
  meta: {
    fontSize: 12,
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
  quickLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  linkBtn: {
    flexGrow: 1,
    minWidth: 180,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
