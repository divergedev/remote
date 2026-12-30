import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  formatTimestamp,
  useActionInbox,
  useCallerIdentity,
  useControlTask,
  useSteerTask,
  type ActionInboxFilter,
} from '../api/queries';
import {
  assertNoSensitiveData,
  isSafeHttpUrl,
  PluginSlots,
  useSessionStore,
  useTheme,
} from '@divergedev/remote-core';
import type { ActionInboxItem } from '../gen/converge/v1/studio_pb';

const FILTERS: { id: ActionInboxFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'escalated', label: 'Escalated' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'paused', label: 'Paused' },
  { id: 'external', label: 'External MRs' },
];

const TERMINAL_STATES = new Set(['MERGED', 'ABORTED', 'COMPLETED', 'FAILED', 'CANCELLED']);

function isExternalAdoptionRun(run?: ActionInboxItem['run']): boolean {
  if (!run) {
    return false;
  }
  const origin = (run.origin ?? '').toLowerCase();
  const kind = (run.kind ?? '').toLowerCase();
  return (
    origin === 'external' ||
    kind === 'adopt_external_change' ||
    run.workflowId.startsWith('adopt-')
  );
}

function isApprovalItem(item: ActionInboxItem): boolean {
  if (isExternalAdoptionRun(item.run)) {
    return false;
  }
  const state = (item.run?.state ?? '').toUpperCase();
  if (state === 'WAITING_APPROVAL' || state === 'REVIEWING') {
    return true;
  }
  const waitingOn = (item.waitingOn || item.run?.waitingOn || '').trim();
  return Boolean(waitingOn) && state !== 'ESCALATED' && state !== 'PAUSED' && state !== 'FAILED';
}

function matchesFilter(item: ActionInboxItem, filter: ActionInboxFilter): boolean {
  const state = (item.run?.state ?? '').toUpperCase();
  const isExternal = isExternalAdoptionRun(item.run);
  switch (filter) {
    case 'all':
      return true;
    case 'escalated':
      return state === 'ESCALATED' && !isExternal;
    case 'paused':
      return state === 'PAUSED';
    case 'approvals':
      return isApprovalItem(item);
    case 'external':
      return isExternal;
  }
}

function formatOldestUtc(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function timestampToMs(ts?: { seconds: bigint | number; nanos?: number }): number | null {
  if (!ts) {
    return null;
  }
  const ms = Number(ts.seconds) * 1000 + Math.floor((ts.nanos ?? 0) / 1_000_000);
  if (!Number.isFinite(ms) || ms <= 0) {
    return null;
  }
  return ms;
}

export default function InboxScreen() {
  const theme = useTheme();
  const router = useRouter();
  const activeCell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const disableExternalLinks = useSessionStore((s) => Boolean(s.orgPolicy?.disableExternalLinks));
  const [filter, setFilter] = useState<ActionInboxFilter>('all');
  const {
    items = [],
    totalCount,
    summary: serverSummary,
    isLoading,
    isRefetching,
    isError,
    error,
    isFetchNextPageError = false,
    refetch,
    hasNextPage = false,
    isFetchingNextPage = false,
    fetchNextPage,
  } = useActionInbox({ limit: 50, filter });
  const { data: identity } = useCallerIdentity();
  const controlTask = useControlTask();
  const steerTask = useSteerTask();

  const [expandedSteerId, setExpandedSteerId] = useState<string | null>(null);
  const expandedSteerIdRef = React.useRef<string | null>(null);
  expandedSteerIdRef.current = expandedSteerId;
  const [steerDraft, setSteerDraft] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const canSteer = Boolean(identity?.capabilities?.canSteerTask);
  const queryErrorMessage = isError
    ? error instanceof Error
      ? error.message
      : String(error || 'Failed to load Action Inbox.')
    : isFetchNextPageError
      ? 'Failed to load more inbox items.'
      : null;

  const summary = useMemo(() => {
    if (serverSummary) {
      return {
        total: serverSummary.totalCount,
        escalated: serverSummary.escalatedCount,
        approvals: serverSummary.approvalsCount,
        paused: serverSummary.pausedCount,
        external: serverSummary.externalCount,
        oldestMs: timestampToMs(serverSummary.oldestSince),
      };
    }
    let escalated = 0;
    let approvals = 0;
    let paused = 0;
    let external = 0;
    let oldestMs: number | null = null;
    for (const item of items) {
      if (matchesFilter(item, 'escalated')) {
        escalated += 1;
      }
      if (matchesFilter(item, 'approvals')) {
        approvals += 1;
      }
      if (matchesFilter(item, 'paused')) {
        paused += 1;
      }
      if (matchesFilter(item, 'external')) {
        external += 1;
      }
      const ms = timestampToMs(item.since ?? item.run?.updatedAt);
      if (ms !== null && (oldestMs === null || ms < oldestMs)) {
        oldestMs = ms;
      }
    }
    return {
      total: items.length,
      escalated,
      approvals,
      paused,
      external,
      oldestMs,
    };
  }, [items, serverSummary]);

  const filteredItems = useMemo(
    () => (serverSummary ? items : items.filter((item) => matchesFilter(item, filter))),
    [items, filter, serverSummary],
  );

  const filteredTotal = serverSummary ? totalCount ?? items.length : filteredItems.length;
  const remaining = Math.max(0, filteredTotal - filteredItems.length);

  const countForFilter = (id: ActionInboxFilter): number => {
    switch (id) {
      case 'all':
        return summary.total;
      case 'escalated':
        return summary.escalated;
      case 'approvals':
        return summary.approvals;
      case 'paused':
        return summary.paused;
      case 'external':
        return summary.external;
    }
  };

  const handleControl = async (
    workflowId: string,
    missionId: string,
    headSha: string,
    action: 'pause' | 'resume',
  ) => {
    setActionError(null);
    setActionNotice(null);
    try {
      await controlTask.mutateAsync({
        missionId,
        workflowId,
        action,
        reason: action === 'pause' ? 'Paused from mobile inbox' : 'Resumed from mobile inbox',
        expectedHeadSha: headSha,
      });
      setActionNotice(`${action === 'pause' ? 'Paused' : 'Resumed'} ${workflowId}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickSteer = async (workflowId: string, missionId: string, headSha: string) => {
    const trimmed = steerDraft.trim();
    if (!trimmed) {
      setActionError('Enter brief steering instructions before sending.');
      return;
    }
    setActionError(null);
    setActionNotice(null);
    try {
      assertNoSensitiveData({ instructions: trimmed });
      await steerTask.mutateAsync({
        missionId,
        workflowId,
        expectedHeadSha: headSha,
        instructions: trimmed,
      });
      if (expandedSteerIdRef.current === workflowId) {
        setSteerDraft('');
        setExpandedSteerId(null);
      }
      setActionNotice(`Sent steering note to ${workflowId}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  if (Platform.OS !== 'web' && !activeCell) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={[styles.emptyCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.heading, { color: theme.text }]}>Welcome to Converge</Text>
          <Text style={[styles.hint, { color: theme.textMuted, textAlign: 'center' }]}>
            Pair a Converge cell to review pending approvals, missions, and operations.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pair a cell"
            onPress={() => router.push('/pair')}
            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: '700' }}>Pair a Cell</Text>
          </Pressable>
        </View>
        <PluginSlots slot="inbox.sections" context={{ limit: 20 }} />
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
            Action Inbox
          </Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Runs awaiting human review, plan approval, or escalation intervention.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh Inbox"
          disabled={isLoading || isRefetching || isFetchingNextPage}
          onPress={() => void refetch()}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Refresh</Text>
        </Pressable>
      </View>

      {summary.total > 0 || items.length > 0 ? (
        <View
          accessibilityLabel="Inbox triage summary"
          style={[styles.summaryStrip, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.summaryMetric, { color: theme.text }]}>
            {summary.total} awaiting
          </Text>
          <Text style={[styles.summaryMetric, { color: summary.escalated > 0 ? theme.dangerText : theme.textMuted }]}>
            {summary.escalated} escalated
          </Text>
          <Text style={[styles.summaryMetric, { color: summary.approvals > 0 ? theme.warnText : theme.textMuted }]}>
            {summary.approvals} approvals
          </Text>
          <Text style={[styles.summaryMetric, { color: summary.paused > 0 ? theme.warnText : theme.textMuted }]}>
            {summary.paused} paused
          </Text>
          {summary.external > 0 ? (
            <Text style={[styles.summaryMetric, { color: theme.textMuted }]}>
              {summary.external} external MRs
            </Text>
          ) : null}
          <View style={styles.summaryMetaGroup}>
            {filteredItems.length < filteredTotal ? (
              <Text style={[styles.summaryMeta, { color: theme.textMuted }]}>
                Showing {filteredItems.length} of {filteredTotal}
              </Text>
            ) : null}
            {summary.oldestMs !== null ? (
              <Text style={[styles.summaryMeta, { color: theme.textMuted }]}>
                Oldest: {formatOldestUtc(summary.oldestMs)}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.filterRow}>
        {FILTERS.map((f) => {
          const active = filter === f.id;
          const count = countForFilter(f.id);
          return (
            <Pressable
              key={f.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Filter inbox by ${f.label}`}
              onPress={() => setFilter(f.id)}
              style={[
                styles.filterPill,
                {
                  borderColor: active ? theme.primary : theme.border,
                  backgroundColor: active ? theme.primary : theme.surface,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? theme.primaryText : theme.text,
                  fontSize: 12,
                  fontWeight: '700',
                }}
              >
                {summary.total > 0 ? `${f.label} (${count})` : f.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {actionError ? (
        <View
          accessibilityRole="alert"
          style={[styles.feedbackBanner, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={{ color: theme.dangerText, fontSize: 13 }}>{actionError}</Text>
        </View>
      ) : null}

      {actionNotice ? (
        <View
          accessibilityLiveRegion="polite"
          style={[styles.feedbackBanner, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.text, fontSize: 13 }}>{actionNotice}</Text>
        </View>
      ) : null}

      {(isError || isFetchNextPageError) && items.length > 0 ? (
        <View
          accessibilityRole="alert"
          style={[styles.feedbackBanner, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={{ color: theme.dangerText, fontSize: 13 }}>
            {queryErrorMessage ?? 'Failed to load Action Inbox.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading inbox"
            disabled={isLoading || isRefetching || isFetchingNextPage}
            onPress={() =>
              void (isFetchNextPageError && fetchNextPage ? fetchNextPage() : refetch())
            }
            style={[
              styles.quickBtn,
              {
                marginTop: 8,
                alignSelf: 'flex-start',
                borderColor: theme.danger,
                backgroundColor: theme.surface,
              },
            ]}
          >
            <Text style={{ color: theme.dangerText, fontWeight: '700', fontSize: 12 }}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
      ) : isError && items.length === 0 ? (
        <View
          accessibilityRole="alert"
          style={[styles.card, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}
        >
          <Text style={[styles.hint, { color: theme.dangerText }]}>
            {queryErrorMessage ?? 'Failed to load Action Inbox.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading inbox"
            disabled={isRefetching}
            onPress={() => void refetch()}
            style={[
              styles.quickBtn,
              {
                marginTop: 6,
                alignSelf: 'flex-start',
                borderColor: theme.danger,
                backgroundColor: theme.surface,
              },
            ]}
          >
            <Text style={{ color: theme.dangerText, fontWeight: '700', fontSize: 12 }}>Retry</Text>
          </Pressable>
        </View>
      ) : filteredItems.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {summary.total === 0 && items.length === 0
              ? 'No runs are currently waiting on human action in your scope.'
              : `No inbox items match the "${filter}" filter.`}
          </Text>
        </View>
      ) : (
        filteredItems.map((item) => {
          const run = item.run;
          if (!run) {
            return null;
          }
          const state = (run.state || 'UNKNOWN').toUpperCase();
          const isExternal = isExternalAdoptionRun(run);
          const isDanger = state === 'ESCALATED';
          const isPaused = state === 'PAUSED';
          const isTerminal = TERMINAL_STATES.has(state);
          const isExitedExternal = isExternal && state === 'ESCALATED';
          const steerOpen = expandedSteerId === run.workflowId;
          const safeChangeUrl =
            run.changeUrl && !disableExternalLinks && isSafeHttpUrl(run.changeUrl)
              ? run.changeUrl
              : null;

          return (
            <View
              key={run.workflowId}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.workflowId, { color: theme.text }]}>{run.workflowId}</Text>
                <View style={styles.pillRow}>
                  {isExternal ? (
                    <View
                      style={[
                        styles.pill,
                        {
                          backgroundColor: theme.surfaceAlt,
                          borderColor: theme.border,
                          borderWidth: 1,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: theme.textMuted,
                          fontSize: 10,
                          fontWeight: '700',
                        }}
                      >
                        EXTERNAL MR
                      </Text>
                    </View>
                  ) : null}
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: isDanger ? theme.dangerBg : theme.warnBg },
                    ]}
                  >
                    <Text
                      style={{
                        color: isDanger ? theme.dangerText : theme.warnText,
                        fontSize: 11,
                        fontWeight: '700',
                      }}
                    >
                      {run.state || 'UNKNOWN'}
                    </Text>
                  </View>
                </View>
              </View>
              <Text style={[styles.meta, { color: theme.textMuted }]}>{run.repoPath}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Waiting on: {item.waitingOn || run.waitingOn || 'reviewer'} · Action:{' '}
                {item.requiredAction || 'review'}
              </Text>
              {item.reasonCode ? (
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Reason: {item.reasonCode}
                </Text>
              ) : null}
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Since: {formatTimestamp(item.since ?? run.updatedAt)}
              </Text>

              <View style={styles.actionsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open workbench for ${run.workflowId}`}
                  onPress={() => router.push(`/runs/${encodeURIComponent(run.workflowId)}` as never)}
                  style={[styles.openBtn, { backgroundColor: theme.primary }]}
                >
                  <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 13 }}>
                    Open Workbench
                  </Text>
                </Pressable>

                {safeChangeUrl ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`Open MR for ${run.workflowId}`}
                    onPress={() => void Linking.openURL(safeChangeUrl)}
                    style={[
                      styles.quickBtn,
                      { borderColor: theme.primary, backgroundColor: theme.surfaceAlt },
                    ]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
                      Open MR ↗
                    </Text>
                  </Pressable>
                ) : null}

                {canSteer && isPaused ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Resume ${run.workflowId}`}
                    disabled={controlTask.isPending}
                    onPress={() =>
                      void handleControl(run.workflowId, run.missionId ?? '', run.headSha ?? '', 'resume')
                    }
                    style={[styles.quickBtn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
                      Resume
                    </Text>
                  </Pressable>
                ) : null}

                {canSteer && !isPaused && !isTerminal && !isExitedExternal ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Pause ${run.workflowId}`}
                      disabled={controlTask.isPending}
                      onPress={() =>
                        void handleControl(run.workflowId, run.missionId ?? '', run.headSha ?? '', 'pause')
                      }
                      style={[styles.quickBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                        Pause
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Quick steer ${run.workflowId}`}
                      disabled={steerTask.isPending}
                      onPress={() => {
                        setActionError(null);
                        setExpandedSteerId(steerOpen ? null : run.workflowId);
                        setSteerDraft('');
                      }}
                      style={[styles.quickBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                        {steerOpen ? 'Cancel Steer' : 'Quick Steer'}
                      </Text>
                    </Pressable>
                  </>
                ) : null}
              </View>

              {canSteer && steerOpen ? (
                <View style={styles.steerBox}>
                  <TextInput
                    accessibilityLabel={`Steering instructions for ${run.workflowId}`}
                    placeholder="Concise non-sensitive steering instruction…"
                    placeholderTextColor={theme.textMuted}
                    value={steerDraft}
                    onChangeText={setSteerDraft}
                    editable={!steerTask.isPending}
                    multiline
                    style={[
                      styles.steerInput,
                      {
                        color: theme.text,
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceAlt,
                      },
                    ]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Send steer for ${run.workflowId}`}
                    disabled={steerTask.isPending}
                    onPress={() =>
                      void handleQuickSteer(run.workflowId, run.missionId ?? '', run.headSha ?? '')
                    }
                    style={[styles.quickBtn, { borderColor: theme.primary, backgroundColor: theme.primary, alignSelf: 'flex-start' }]}
                  >
                    <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 12 }}>
                      {steerTask.isPending ? 'Sending…' : 'Send Steer'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })
      )}

      {hasNextPage && fetchNextPage ? (
        <View style={styles.loadMoreWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Load more inbox items"
            disabled={isFetchingNextPage || isRefetching}
            onPress={() => void fetchNextPage()}
            style={[
              styles.secondaryBtn,
              { borderColor: theme.border, backgroundColor: theme.surface },
            ]}
          >
            <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
              {isFetchingNextPage
                ? 'Loading…'
                : remaining > 0
                  ? `Load more (${remaining} remaining)`
                  : 'Load more'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <PluginSlots slot="inbox.sections" context={{ limit: 20 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  emptyCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    gap: 10,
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
  hint: {
    fontSize: 14,
  },
  summaryStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  summaryMetric: {
    fontSize: 13,
    fontWeight: '700',
  },
  summaryMetaGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    marginLeft: 'auto',
  },
  summaryMeta: {
    fontSize: 12,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  feedbackBanner: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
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
  workflowId: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  meta: {
    fontSize: 13,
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
  },
  actionsRow: {
    marginTop: 6,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  openBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  quickBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  steerBox: {
    marginTop: 6,
    gap: 8,
  },
  steerInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 56,
    fontSize: 13,
  },
  loadMoreWrap: {
    alignItems: 'center',
    paddingVertical: 6,
  },
});
