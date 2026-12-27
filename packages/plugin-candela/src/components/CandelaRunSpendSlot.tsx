import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme, type PluginSlotProps } from '@divergedev/remote-core';
import { toFiniteNumber } from '../api/client';
import { useCandelaCell, useCandelaJobLeaderboard } from '../api/queries';

interface RunSpendContext {
  runId?: unknown;
  normalizedRunId?: unknown;
  runIds?: unknown;
}

function normalizeCandidateId(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim().replace(/^factory-run-/, '').trim();
}

function collectCandidateIds(context: RunSpendContext): string[] {
  const seen = new Set<string>();
  const add = (val: unknown) => {
    const id = normalizeCandidateId(val);
    if (id) {
      seen.add(id);
    }
  };
  add(context.normalizedRunId);
  add(context.runId);
  if (Array.isArray(context.runIds)) {
    for (const item of context.runIds) {
      add(item);
    }
  }
  return Array.from(seen);
}

function fmtUsd(value: number): string {
  return `$${Number.isFinite(value) ? value.toFixed(4) : '0.0000'}`;
}

function CandelaRunSpendSlotInner({
  context,
  displayName,
}: {
  context: RunSpendContext;
  displayName: string;
}) {
  const theme = useTheme();
  const router = useRouter();
  const leaderboardQ = useCandelaJobLeaderboard(24, 50);

  const candidateIds = useMemo(() => collectCandidateIds(context), [context]);
  const entries = leaderboardQ.data?.jobs ?? [];

  const matched = useMemo(() => {
    if (candidateIds.length === 0) {
      return null;
    }
    return (
      entries.find((entry) => {
        const jobId = normalizeCandidateId(entry.jobId);
        return candidateIds.some(
          (id) =>
            jobId === id ||
            jobId.startsWith(`${id}-`) ||
            jobId.endsWith(`-${id}`),
        );
      }) ?? null
    );
  }, [candidateIds, entries]);

  if (!matched) {
    return (
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.info}>
          <Text style={[styles.eyebrow, { color: theme.textMuted }]}>CANDELA RUN SPEND</Text>
          <Text style={[styles.title, { color: theme.text }]}>{displayName}</Text>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            {leaderboardQ.isLoading
              ? 'Checking metadata spend...'
              : 'No matching job spend recorded in the last 24h.'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Candela Spend overview"
          onPress={() => router.push('/p/candela/overview' as never)}
          style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={[styles.btnText, { color: theme.primary }]}>Spend →</Text>
        </Pressable>
      </View>
    );
  }

  const spendUsd = toFiniteNumber(matched.costUsd);
  const callCount = Math.round(toFiniteNumber(matched.callCount));
  const totalTokens = Math.round(toFiniteNumber(matched.totalTokens));
  const avgLatencyMs = Math.round(toFiniteNumber(matched.avgLatencyMs));

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.info}>
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>CANDELA RUN SPEND</Text>
        <Text style={[styles.title, { color: theme.text }]}>{matched.jobId}</Text>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          {fmtUsd(spendUsd)} · {callCount} calls · {totalTokens} tokens
          {matched.topModel ? ` · ${matched.topModel}` : ''}
          {avgLatencyMs > 0 ? ` · ${avgLatencyMs}ms avg` : ''}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Inspect Candela budgets and jobs"
        onPress={() => router.push('/p/candela/budgets' as never)}
        style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
      >
        <Text style={[styles.btnText, { color: theme.primary }]}>Budgets →</Text>
      </Pressable>
    </View>
  );
}

/**
 * Cross-plane slot mounted on run.detail.links (order 20).
 * Returns null immediately with zero network calls when no Candela cell is paired.
 */
export function CandelaRunSpendSlot(props: PluginSlotProps) {
  const cell = useCandelaCell();
  if (!cell) {
    return null;
  }
  return (
    <CandelaRunSpendSlotInner
      context={(props.context ?? {}) as RunSpendContext}
      displayName={cell.displayName}
    />
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  info: {
    flex: 1,
    minWidth: 180,
    gap: 2,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  btn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
