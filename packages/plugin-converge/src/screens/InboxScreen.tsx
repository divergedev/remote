import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
} from '../api/queries';
import {
  assertNoSensitiveData,
  PluginSlots,
  useSessionStore,
  useTheme,
} from '@divergedev/remote-core';
import type { ActionInboxItem } from '../gen/converge/v1/studio_pb';

type InboxFilter = 'all' | 'escalated' | 'approvals' | 'paused';

const FILTERS: { id: InboxFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'escalated', label: 'Escalated' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'paused', label: 'Paused' },
];

const TERMINAL_STATES = new Set(['MERGED', 'ABORTED', 'COMPLETED', 'FAILED', 'CANCELLED']);

function isApprovalItem(item: ActionInboxItem): boolean {
  const action = (item.requiredAction ?? '').toLowerCase();
  const state = (item.run?.state ?? '').toUpperCase();
  return (
    action.includes('approve') ||
    action.includes('plan') ||
    action.includes('review') ||
    state.includes('APPROVAL') ||
    state.includes('REVIEW')
  );
}

function matchesFilter(item: ActionInboxItem, filter: InboxFilter): boolean {
  const state = (item.run?.state ?? '').toUpperCase();
  switch (filter) {
    case 'all':
      return true;
    case 'escalated':
      return state === 'ESCALATED';
    case 'paused':
      return state === 'PAUSED';
    case 'approvals':
      return isApprovalItem(item);
  }
}

export default function InboxScreen() {
  const theme = useTheme();
  const router = useRouter();
  const activeCell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const { data: items = [], isLoading, isRefetching, refetch } = useActionInbox(50);
  const { data: identity } = useCallerIdentity();
  const controlTask = useControlTask();
  const steerTask = useSteerTask();

  const [filter, setFilter] = useState<InboxFilter>('all');
  const [expandedSteerId, setExpandedSteerId] = useState<string | null>(null);
  const expandedSteerIdRef = React.useRef<string | null>(null);
  expandedSteerIdRef.current = expandedSteerId;
  const [steerDraft, setSteerDraft] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const canSteer = Boolean(identity?.capabilities?.canSteerTask);

  const summary = useMemo(() => {
    let escalated = 0;
    let paused = 0;
    let oldestMs: number | null = null;
    for (const item of items) {
      const state = (item.run?.state ?? '').toUpperCase();
      if (state === 'ESCALATED') {
        escalated += 1;
      }
      if (state === 'PAUSED') {
        paused += 1;
      }
      const ts = item.since ?? item.run?.updatedAt;
      if (ts) {
        const ms = Number(ts.seconds) * 1000;
        if (Number.isFinite(ms) && ms > 0 && (oldestMs === null || ms < oldestMs)) {
          oldestMs = ms;
        }
      }
    }
    return {
      total: items.length,
      escalated,
      paused,
      oldestMs,
    };
  }, [items]);

  const filteredItems = useMemo(
    () => items.filter((item) => matchesFilter(item, filter)),
    [items, filter],
  );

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
          disabled={isLoading || isRefetching}
          onPress={() => void refetch()}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Refresh</Text>
        </Pressable>
      </View>

      {items.length > 0 ? (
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
          <Text style={[styles.summaryMetric, { color: summary.paused > 0 ? theme.warnText : theme.textMuted }]}>
            {summary.paused} paused
          </Text>
          {summary.oldestMs !== null ? (
            <Text style={[styles.summaryMeta, { color: theme.textMuted }]}>
              Oldest: {new Date(summary.oldestMs).toISOString().slice(11, 16)} UTC
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.filterRow}>
        {FILTERS.map((f) => {
          const active = filter === f.id;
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
                {f.label}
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

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
      ) : filteredItems.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {items.length === 0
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
          const isDanger = state === 'ESCALATED';
          const isPaused = state === 'PAUSED';
          const isTerminal = TERMINAL_STATES.has(state);
          const steerOpen = expandedSteerId === run.workflowId;

          return (
            <View
              key={run.workflowId}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.workflowId, { color: theme.text }]}>{run.workflowId}</Text>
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
              <Text style={[styles.meta, { color: theme.textMuted }]}>{run.repoPath}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Waiting on: {item.waitingOn || run.waitingOn || 'reviewer'} · Action:{' '}
                {item.requiredAction || 'review'}
              </Text>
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

                {canSteer && !isPaused && !isTerminal ? (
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
  summaryMeta: {
    fontSize: 12,
    marginLeft: 'auto',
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
});
