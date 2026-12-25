import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  PluginSlots,
  SlideToConfirm,
  useSessionStore,
  useTheme,
} from '@divergedev/remote-core';
import {
  formatTimestamp,
  useCallerIdentity,
  useControlFlags,
  useFactorySummary,
  useResetCanaryCircuit,
  useRuns,
  useSetControlFlags,
} from '../api/queries';

function safeDecodeParam(raw?: string): string {
  if (!raw) {
    return '';
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const IMPACT_ORDER: Record<string, number> = {
  ESCALATED: 0,
  FAILED: 1,
  PAUSED: 2,
  WAITING_APPROVAL: 3,
  RUNNING: 4,
  ACTIVE: 4,
  QUEUED: 5,
  MERGED: 6,
};

export default function WarRoomScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const incidentId = safeDecodeParam(id);

  const activeCell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const isDisconnected = Platform.OS !== 'web' && !activeCell;

  const identityQ = useCallerIdentity();
  const summaryQ = useFactorySummary();
  const flagsQ = useControlFlags();
  const runsQ = useRuns(25);

  const setFlags = useSetControlFlags();
  const resetCanary = useResetCanaryCircuit();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const summary = summaryQ.data;
  const flags = flagsQ.data ?? summary?.controlFlags;
  const capabilities = identityQ.data?.capabilities;
  const runs = runsQ.data ?? [];

  const sortedRuns = useMemo(() => {
    return [...runs].sort((a, b) => {
      const rankA = IMPACT_ORDER[(a.state || '').toUpperCase()] ?? 10;
      const rankB = IMPACT_ORDER[(b.state || '').toUpperCase()] ?? 10;
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return (a.workflowId || '').localeCompare(b.workflowId || '');
    });
  }, [runs]);

  const blastRadius = useMemo(() => {
    const repos = new Set<string>();
    let escalated = 0;
    let failed = 0;
    let paused = 0;
    for (const r of runs) {
      if (r.repoPath) {
        repos.add(r.repoPath);
      }
      const st = (r.state || '').toUpperCase();
      if (st === 'ESCALATED') escalated += 1;
      else if (st === 'FAILED') failed += 1;
      else if (st === 'PAUSED') paused += 1;
    }
    return { repoCount: repos.size, escalated, failed, paused };
  }, [runs]);

  if (isDisconnected) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          Incident War Room
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Pair or reconnect a Converge cell to inspect incident blast radius and run containment
          actions.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pair a cell"
          onPress={() => router.push('/pair' as never)}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: '700' }}>Pair a Cell</Text>
        </Pressable>
      </View>
    );
  }

  const canWriteFlags = Boolean(capabilities?.canWriteFlags);
  const canResetCanary = Boolean(capabilities?.canResetCanary);
  const flagsHint = capabilities?.elevationHints?.['flags:write'] ?? '';
  const canaryHint = capabilities?.elevationHints?.['canary:reset'] ?? '';
  const freezeDisabled = isDisconnected || !canWriteFlags || Boolean(flagsQ.isError && summaryQ.isError);
  const resetDisabled = isDisconnected || !canResetCanary || Boolean(summaryQ.isError);

  const isLoading = summaryQ.isLoading && flagsQ.isLoading && runsQ.isLoading;
  const isRefreshing = summaryQ.isRefetching || flagsQ.isRefetching || runsQ.isRefetching;
  const hasLoadError = Boolean(summaryQ.isError || flagsQ.isError || runsQ.isError);

  const handleRefresh = () => {
    setActionError(null);
    void summaryQ.refetch?.();
    void flagsQ.refetch?.();
    void runsQ.refetch?.();
    void identityQ.refetch?.();
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.topRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
            Incident War Room
          </Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {incidentId ? `Incident: ${incidentId}` : 'Live containment & blast-radius view'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh war room"
          disabled={isLoading || isRefreshing}
          onPress={handleRefresh}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Refresh</Text>
        </Pressable>
      </View>

      {hasLoadError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={[styles.alertText, { color: theme.dangerText }]}>
            Some war room telemetry failed to load. Containment actions may be restricted until
            connectivity is restored.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry war room telemetry"
            onPress={handleRefresh}
            style={[styles.secondaryBtn, { borderColor: theme.danger }]}
          >
            <Text style={{ color: theme.dangerText, fontWeight: '700', fontSize: 12 }}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginVertical: 20 }} />
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          Canary Circuit & Control Flags
        </Text>
        <View style={styles.pillRow}>
          <View
            style={[
              styles.pill,
              { backgroundColor: flags?.paused ? theme.dangerBg : theme.okBg },
            ]}
          >
            <Text
              style={[
                styles.pillText,
                { color: flags?.paused ? theme.dangerText : theme.okText },
              ]}
            >
              Factory: {flags?.paused ? 'PAUSED' : 'ACTIVE'}
            </Text>
          </View>
          <View
            style={[
              styles.pill,
              { backgroundColor: flags?.autoMergePaused ? theme.warnBg : theme.okBg },
            ]}
          >
            <Text
              style={[
                styles.pillText,
                { color: flags?.autoMergePaused ? theme.warnText : theme.okText },
              ]}
            >
              Auto-Merge: {flags?.autoMergePaused ? 'PAUSED' : 'ACTIVE'}
            </Text>
          </View>
          <View
            style={[
              styles.pill,
              { backgroundColor: summary?.canaryCircuitOpen ? theme.dangerBg : theme.okBg },
            ]}
          >
            <Text
              style={[
                styles.pillText,
                { color: summary?.canaryCircuitOpen ? theme.dangerText : theme.okText },
              ]}
            >
              Canary Breaker: {summary?.canaryCircuitOpen ? 'OPEN' : 'CLOSED'}
            </Text>
          </View>
        </View>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          Active: {summary?.activeRuns ?? 0} · Paused: {summary?.pausedRuns ?? 0} · Escalated:{' '}
          {summary?.escalatedRuns ?? 0} · Failed: {summary?.failedRuns ?? 0}
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          Blast Radius — Recent Runs & Waves
        </Text>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          {runs.length} recent runs across {blastRadius.repoCount} repos · {blastRadius.escalated}{' '}
          escalated · {blastRadius.failed} failed · {blastRadius.paused} paused
        </Text>

        {runsQ.isLoading && runs.length === 0 ? (
          <ActivityIndicator color={theme.primary} style={{ marginTop: 8 }} />
        ) : sortedRuns.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No recent runs recorded.</Text>
        ) : (
          <View style={styles.runList}>
            {sortedRuns.map((run) => {
              const st = (run.state || 'UNKNOWN').toUpperCase();
              const isDanger = st === 'ESCALATED' || st === 'FAILED';
              const isWarn = st === 'PAUSED' || st === 'WAITING_APPROVAL';
              return (
                <Pressable
                  key={run.workflowId}
                  accessibilityRole="button"
                  accessibilityLabel={`Open run ${run.workflowId}, state ${st}`}
                  onPress={() => router.push(`/runs/${encodeURIComponent(run.workflowId)}` as never)}
                  style={[
                    styles.runRow,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: isDanger ? theme.danger : theme.border,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <Text style={[styles.workflowId, { color: theme.text }]}>
                      {run.workflowId}
                    </Text>
                    <View
                      style={[
                        styles.pill,
                        {
                          backgroundColor: isDanger
                            ? theme.dangerBg
                            : isWarn
                              ? theme.warnBg
                              : theme.okBg,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          {
                            color: isDanger
                              ? theme.dangerText
                              : isWarn
                                ? theme.warnText
                                : theme.okText,
                          },
                        ]}
                      >
                        {st}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    {run.repoPath || '—'} · Updated {formatTimestamp(run.updatedAt)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      <PluginSlots slot="incident.detail.sections" context={{ incidentId }} />

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          Containment Actions
        </Text>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          All emergency actions require an audit reason and slide confirmation.
        </Text>

        {actionError ? (
          <View
            accessibilityRole="alert"
            style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
          >
            <Text style={[styles.alertText, { color: theme.dangerText }]}>{actionError}</Text>
          </View>
        ) : null}

        {actionNotice ? (
          <View
            accessibilityRole="alert"
            style={[styles.alertCard, { borderColor: theme.ok, backgroundColor: theme.okBg }]}
          >
            <Text style={[styles.alertText, { color: theme.okText }]}>{actionNotice}</Text>
          </View>
        ) : null}

        <SlideToConfirm
          label={flags?.paused ? 'Resume Factory' : 'Freeze Factory'}
          confirmLabel={flags?.paused ? 'Resume' : 'Freeze'}
          requireReason
          reasonPlaceholder="Reason for factory freeze / resume"
          disabled={freezeDisabled}
          danger={!flags?.paused}
          busy={setFlags.isPending}
          onConfirm={async (reason) => {
            setActionError(null);
            setActionNotice(null);
            try {
              const nextPaused = !flags?.paused;
              await setFlags.mutateAsync({
                paused: nextPaused,
                autoMergePaused: Boolean(flags?.autoMergePaused),
                reason,
              });
              setActionNotice(
                nextPaused ? 'Factory execution paused.' : 'Factory execution resumed.',
              );
            } catch (err) {
              setActionError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
        {!canWriteFlags && flagsHint ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>{flagsHint}</Text>
        ) : null}

        <SlideToConfirm
          label="Reset Canary Circuit"
          confirmLabel="Reset"
          requireReason
          reasonPlaceholder="Reason for resetting canary circuit"
          disabled={resetDisabled}
          danger
          busy={resetCanary.isPending}
          onConfirm={async (reason) => {
            setActionError(null);
            setActionNotice(null);
            try {
              await resetCanary.mutateAsync(reason);
              setActionNotice('Canary circuit breaker reset.');
            } catch (err) {
              setActionError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
        {!canResetCanary && canaryHint ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>{canaryHint}</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  container: {
    padding: 16,
    gap: 12,
    maxWidth: 1080,
    width: '100%',
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  hint: {
    fontSize: 14,
  },
  meta: {
    fontSize: 13,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  alertText: {
    fontSize: 13,
    flex: 1,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  runList: {
    gap: 8,
  },
  runRow: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  workflowId: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  primaryBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 36,
    justifyContent: 'center',
  },
});
