import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatTimestamp, useFactorySummary, useRuns } from '../api/queries';
import { EconomicsSummaryCard } from '../components/EconomicsSummaryCard';
import { useTheme } from '@divergedev/remote-core';

type FloorFilter = 'all' | 'running' | 'paused' | 'failed';

const FLOOR_FILTERS: { id: FloorFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'paused', label: 'Paused' },
  { id: 'failed', label: 'Failed' },
];

export default function FloorScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [filter, setFilter] = useState<FloorFilter>('all');
  const { data: summary } = useFactorySummary();
  const { data: runs = [], isLoading, refetch } = useRuns(50);

  const kpis = [
    { label: 'Active', value: summary?.activeRuns ?? 0 },
    { label: 'Queued', value: summary?.queuedRuns ?? 0 },
    { label: 'Waiting Approval', value: summary?.waitingApprovalRuns ?? 0 },
    { label: 'Paused', value: summary?.pausedRuns ?? 0 },
    { label: 'Escalated', value: summary?.escalatedRuns ?? 0 },
    { label: 'Merged', value: summary?.mergedRuns ?? 0 },
    { label: 'Failed', value: summary?.failedRuns ?? 0 },
  ];

  const filteredRuns = useMemo(() => {
    if (filter === 'all') {
      return runs;
    }
    return runs.filter((run) => {
      const state = (run.state || '').trim().toUpperCase();
      if (filter === 'running') {
        return state === 'RUNNING' || state === 'ACTIVE';
      }
      if (filter === 'paused') {
        return state === 'PAUSED';
      }
      return state === 'FAILED';
    });
  }, [runs, filter]);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.topRow}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          Live Floor
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh floor"
          onPress={() => void refetch()}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Refresh</Text>
        </Pressable>
      </View>

      <View style={styles.kpiGrid}>
        {kpis.map((k) => (
          <View
            key={k.label}
            style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{k.label}</Text>
            <Text style={{ color: theme.text, fontSize: 22, fontWeight: '800' }}>{k.value}</Text>
          </View>
        ))}
      </View>

      <EconomicsSummaryCard />

      <Text style={[styles.sectionTitle, { color: theme.text }]}>Recent Runs</Text>
      <View
        accessibilityRole="none"
        accessibilityLabel="Filter runs by state"
        style={styles.filterRow}
      >
        {FLOOR_FILTERS.map((opt) => {
          const selected = filter === opt.id;
          return (
            <Pressable
              key={opt.id}
              accessibilityRole="button"
              accessibilityLabel={`Filter runs: ${opt.label}`}
              accessibilityState={{ selected }}
              onPress={() => setFilter(opt.id)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: selected ? theme.primary : theme.surface,
                  borderColor: selected ? theme.primary : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  color: selected ? theme.primaryText : theme.text,
                  fontSize: 13,
                  fontWeight: selected ? '700' : '600',
                }}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 16 }} />
      ) : filteredRuns.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 14 }}>
          {runs.length === 0 ? 'No runs recorded yet.' : 'No runs match the selected filter.'}
        </Text>
      ) : (
        filteredRuns.map((run) => (
          <Pressable
            key={run.workflowId}
            accessibilityRole="button"
            onPress={() => router.push(`/runs/${encodeURIComponent(run.workflowId)}` as never)}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>{run.workflowId}</Text>
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '700' }}>{run.state}</Text>
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              {run.repoPath} · Updated {formatTimestamp(run.updatedAt)}
            </Text>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
    maxWidth: 1080,
    width: '100%',
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 6,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    minWidth: 130,
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: 'center',
  },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
});
