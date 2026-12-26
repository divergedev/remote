import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import { useTheme } from '@divergedev/remote-core';
import { useEconomicsRollup } from '../api/queries';

function formatUTCDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatUSD(amount?: number): string {
  if (amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  return `$${amount.toFixed(2)}`;
}

function formatPct(ratio?: number): string {
  if (ratio === undefined || !Number.isFinite(ratio)) {
    return 'N/A';
  }
  return `${(ratio * 100).toFixed(1)}%`;
}

function isUnimplementedError(err: unknown): boolean {
  if (err instanceof ConnectError && err.code === Code.Unimplemented) {
    return true;
  }
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (code === Code.Unimplemented || code === 'unimplemented') {
      return true;
    }
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && /unimplemented|not configured/i.test(msg)) {
      return true;
    }
  }
  return false;
}

export function EconomicsSummaryCard() {
  const theme = useTheme();
  const [windowDays, setWindowDays] = useState<7 | 30>(7);

  const dateParams = useMemo(() => {
    const end = new Date();
    const start = new Date(end.getTime() - (windowDays - 1) * 24 * 60 * 60 * 1000);
    return {
      startDate: formatUTCDate(start),
      endDate: formatUTCDate(end),
    };
  }, [windowDays]);

  const { data, isLoading, isError, error, refetch } = useEconomicsRollup(dateParams);

  const topRepos = useMemo(() => {
    if (!data?.byRepo) {
      return [];
    }
    return Object.entries(data.byRepo)
      .sort((a, b) => (b[1].totalCombinedCostUsd ?? 0) - (a[1].totalCombinedCostUsd ?? 0))
      .slice(0, 5);
  }, [data]);

  const total = data?.total;

  return (
    <View
      testID="economics-summary-card"
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
            FinOps Unit Economics
          </Text>
          {data?.dataRegion ? (
            <View style={[styles.badge, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '700' }}>
                {data.dataRegion.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.windowRow}>
          {([7, 30] as const).map((days) => {
            const selected = windowDays === days;
            return (
              <Pressable
                key={days}
                accessibilityRole="button"
                accessibilityLabel={`FinOps window: ${days}d`}
                accessibilityState={{ selected }}
                onPress={() => setWindowDays(days)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: selected ? theme.primary : theme.surfaceAlt,
                    borderColor: selected ? theme.primary : theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: selected ? theme.primaryText : theme.text,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {days}d
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginVertical: 10 }} />
      ) : isError ? (
        isUnimplementedError(error) ? (
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            FinOps telemetry not enabled on this cell.
          </Text>
        ) : (
          <View
            accessibilityRole="alert"
            style={[styles.errorBox, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 13 }}>
              Failed to load FinOps rollup: {error instanceof Error ? error.message : String(error)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry FinOps rollup"
              onPress={() => void refetch()}
              style={[styles.retryBtn, { borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>Retry</Text>
            </Pressable>
          </View>
        )
      ) : !total || total.runCount === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          No economics records recorded in the last {windowDays} days.
        </Text>
      ) : (
        <>
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Cost / Merged Run</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {formatUSD(total.costPerMergedRunUsd)}
              </Text>
            </View>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Total Spend</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {formatUSD(total.totalCombinedCostUsd)}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 10 }}>
                LLM {formatUSD(total.totalLlmCostUsd)} · SB {formatUSD(total.totalSandboxComputeUsd)} · PV{' '}
                {formatUSD(total.totalPreviewComputeUsd)}
              </Text>
            </View>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Cache Hit Ratio</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {formatPct(total.avgPromptCacheHitRatio)}
              </Text>
            </View>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Revert Rate</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {formatPct(total.revertRate)}
              </Text>
            </View>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Human-Touch Rate</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {formatPct(total.humanTouchRate)}
              </Text>
            </View>
            <View style={[styles.kpiTile, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Merged / Runs</Text>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>
                {total.mergedCount} / {total.runCount}
              </Text>
            </View>
          </View>

          {topRepos.length > 0 ? (
            <View style={styles.repoList}>
              <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '700' }}>
                Top Repositories by Spend
              </Text>
              {topRepos.map(([repo, summary]) => (
                <View key={repo} style={styles.repoRow}>
                  <Text style={{ color: theme.text, fontSize: 12, flex: 1 }} numberOfLines={1}>
                    {repo}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {summary.mergedCount}/{summary.runCount} merged · {formatUSD(summary.totalCombinedCostUsd)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {data?.recordsSkipped ? (
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>
              {data.recordsSkipped} record(s) skipped by schema/DLP validation.
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  titleBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  windowRow: {
    flexDirection: 'row',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kpiTile: {
    minWidth: 140,
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 2,
  },
  repoList: {
    gap: 4,
    marginTop: 2,
  },
  repoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  muted: {
    fontSize: 13,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
