import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  isSafeHttpUrl,
  openAuthUrl,
  SessionErrorBanner,
  SlideToConfirm,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
  type PluginRouteProps,
} from '@divergedev/remote-core';
import {
  formatAgentTaskPhase,
  useDeleteDivergeTask,
  useDeleteEnvironment,
  useDeletePreviewGroup,
  useDivergeAgentTasks,
  useDivergeCell,
  useDivergeClusterInfo,
  useDivergeCostSummary,
  useDivergeEnvironments,
  useDivergePreviewGroups,
  useDivergeTunnels,
  useExtendEnvironmentTTL,
  useGuideDivergeTask,
  usePauseDivergeTask,
  useResumeDivergeTask,
  useWatchDivergeEnvironments,
  useWatchDivergePreviewGroups,
} from '../api/queries';
import { AgentTaskPhase } from '../gen/diverge/v1alpha1/agenttask_pb';

type HubTab = 'environments' | 'previews' | 'tasks' | 'tunnels' | 'finops';

const HUB_TABS: { id: HubTab; label: string }[] = [
  { id: 'environments', label: 'Environments' },
  { id: 'previews', label: 'PreviewGroups' },
  { id: 'tasks', label: 'AgentTasks' },
  { id: 'tunnels', label: 'Tunnels' },
  { id: 'finops', label: 'FinOps' },
];

function fmtUsd(value: number): string {
  return `$${Number.isFinite(value) ? value.toFixed(2) : '0.00'}`;
}

function fmtBarPercent(value: number, maxValue: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(maxValue) || maxValue <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((value / maxValue) * 100)));
}

export default function DivergeHubScreen(_props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const router = useRouter();
  const cell = useDivergeCell();
  const [activeTab, setActiveTab] = useState<HubTab>('environments');
  const [guideTextByKey, setGuideTextByKey] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const clusterQ = useDivergeClusterInfo();
  const costQ = useDivergeCostSummary();
  const envsQ = useDivergeEnvironments();
  const groupsQ = useDivergePreviewGroups();
  const tasksQ = useDivergeAgentTasks();
  const tunnelsQ = useDivergeTunnels();

  const envsWatch = useWatchDivergeEnvironments();
  const groupsWatch = useWatchDivergePreviewGroups();
  const isLive = envsWatch.connected || groupsWatch.connected;

  const extendTTL = useExtendEnvironmentTTL();
  const deleteEnv = useDeleteEnvironment();
  const deleteGroup = useDeletePreviewGroup();
  const deleteTask = useDeleteDivergeTask();
  const pauseTask = usePauseDivergeTask();
  const resumeTask = useResumeDivergeTask();
  const guideTask = useGuideDivergeTask();

  if (!cell) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>No Diverge Endpoint Paired</Text>
        <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
          Pair a Diverge control-plane endpoint to inspect Environments, PreviewGroups, AgentTasks,
          Tunnels, and FinOps burn alongside Converge.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pair Diverge Endpoint"
          onPress={() => router.push('/pair' as never)}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={[styles.primaryBtnText, { color: theme.primaryText }]}>
            Pair Diverge Endpoint
          </Text>
        </Pressable>
      </View>
    );
  }

  const runAction = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const cluster = clusterQ.data;
  const cost = costQ.data;
  const envs = envsQ.data?.environments ?? [];
  const groups = groupsQ.data?.previewGroups ?? [];
  const tasks = tasksQ.data?.tasks ?? [];
  const tunnels = tunnelsQ.data?.tunnels ?? [];

  const dailyTrend = cost?.dailyTrend ?? [];
  const maxDailyCost = dailyTrend.reduce(
    (max, pt) => Math.max(max, Number.isFinite(pt.accruedCostUsd) ? pt.accruedCostUsd : 0),
    0,
  );
  const byCluster = cost?.byCluster ?? [];
  const historicalConsumers = cost?.historicalConsumers ?? [];

  const renderQueryError = (label: string, error: unknown, onRetry: () => unknown) => (
    <View
      accessibilityRole="alert"
      style={[
        styles.alertCard,
        styles.queryErrorRow,
        { borderColor: theme.danger, backgroundColor: theme.surfaceAlt },
      ]}
    >
      <Text style={{ color: theme.danger, fontSize: 13, flex: 1 }}>
        Failed to load {label}: {error instanceof Error ? error.message : String(error)}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Retry loading ${label}`}
        onPress={() => void onRetry()}
        style={[styles.secondaryBtn, { borderColor: theme.danger }]}
      >
        <Text style={{ color: theme.danger, fontWeight: '600', fontSize: 12 }}>Retry</Text>
      </Pressable>
    </View>
  );

  const refetchAll = async () => {
    await Promise.all([
      clusterQ.refetch?.(),
      costQ.refetch?.(),
      envsQ.refetch?.(),
      groupsQ.refetch?.(),
      tasksQ.refetch?.(),
      tunnelsQ.refetch?.(),
    ]);
  };

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <SessionErrorBanner plane="diverge" onRefresh={refetchAll} />

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            <View style={styles.titleBadgeRow}>
              <Text style={[styles.heading, { color: theme.text }]}>
                Diverge — {cell.displayName}
              </Text>
              {isLive ? (
                <View
                  accessibilityLabel="Live watch stream connected"
                  style={[
                    styles.livePill,
                    { backgroundColor: theme.okBg, borderColor: theme.ok },
                  ]}
                >
                  <Text style={[styles.livePillText, { color: theme.okText }]}>Live</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.meta, { color: theme.textMuted }]}>
              {cluster
                ? `${cluster.controllerHealthy ? 'Healthy' : 'Degraded'} · ${cluster.controllerVersion || 'unknown'} · ${cluster.environmentCount} envs · ${cluster.previewGroupCount} groups`
                : cell.apiBaseUrl}
            </Text>
          </View>
          {cost ? (
            <View
              style={[
                styles.costBadge,
                { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.costBadgeValue, { color: theme.text }]}>
                {fmtUsd(cost.totalHourlyCostUsd)}/hr
              </Text>
              <Text style={[styles.costBadgeSub, { color: theme.textMuted }]}>
                {fmtUsd(cost.monthlyRunRateUsd)}/mo · saves {fmtUsd(cost.hibernationSavingsHourlyUsd)}/hr
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {clusterQ.isError && !cluster
        ? renderQueryError('cluster info', clusterQ.error, () => clusterQ.refetch?.())
        : null}
      {activeTab !== 'finops' && costQ.isError && !cost
        ? renderQueryError('cost summary', costQ.error, () => costQ.refetch?.())
        : null}

      {actionError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>{actionError}</Text>
        </View>
      ) : null}

      <View
        accessibilityRole="tablist"
        accessibilityLabel="Diverge views"
        style={[styles.tabBar, { borderColor: theme.border, backgroundColor: theme.surface }]}
      >
        {HUB_TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setActiveTab(tab.id)}
              style={[styles.tabBtn, selected ? { backgroundColor: theme.primary } : undefined]}
            >
              <Text
                style={{
                  color: selected ? theme.primaryText : theme.text,
                  fontSize: 13,
                  fontWeight: selected ? '700' : '500',
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {activeTab === 'environments' ? (
        <View style={styles.section}>
          {envsQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
          {envsQ.isError
            ? renderQueryError('environments', envsQ.error, () => envsQ.refetch?.())
            : null}
          {!envsQ.isLoading && !envsQ.isError && envsQ.data !== undefined && envs.length === 0 ? (
            <Text style={[styles.meta, { color: theme.textMuted }]}>No environments found.</Text>
          ) : null}
          {envs.map((env) => {
            const url = env.status?.url ?? '';
            const safeUrl = url && isSafeHttpUrl(url) ? url : '';
            const branch = env.spec?.source?.branch || '—';
            const mr = env.spec?.source?.mr ? `MR !${env.spec.source.mr}` : '';
            const inspectHref = `/p/diverge/envs/${encodeURIComponent(env.namespace)}/${encodeURIComponent(env.name)}`;
            return (
              <View
                key={`${env.namespace}/${env.name}`}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={styles.itemHeader}>
                  <Text style={[styles.itemTitle, { color: theme.text }]}>{env.name}</Text>
                  <Text style={[styles.phasePill, { color: theme.primary }]}>
                    {env.status?.phase || 'UNKNOWN'}
                  </Text>
                </View>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {env.namespace} · {branch} {mr}
                </Text>
                {(env.status?.services ?? []).length > 0 ? (
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    Services: {env.status?.services.join(', ')}
                  </Text>
                ) : null}
                <View style={styles.actionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Inspect ${env.name}`}
                    onPress={() => router.push(inspectHref as never)}
                    style={[styles.secondaryBtn, { borderColor: theme.primary }]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
                      Inspect →
                    </Text>
                  </Pressable>
                  {safeUrl ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Open preview for ${env.name}`}
                      onPress={() => void openAuthUrl(safeUrl)}
                      style={[styles.secondaryBtn, { borderColor: theme.primary }]}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 12 }}>
                        Open Preview ↗
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Extend TTL for ${env.name}`}
                    disabled={extendTTL.isPending}
                    onPress={() =>
                      void runAction(() =>
                        extendTTL.mutateAsync({ namespace: env.namespace, name: env.name, hours: 2 }),
                      )
                    }
                    style={[styles.secondaryBtn, { borderColor: theme.border }]}
                  >
                    <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>+2h TTL</Text>
                  </Pressable>
                </View>
                <SlideToConfirm
                  label={`delete ${env.name}`}
                  confirmLabel="Delete"
                  danger
                  busy={deleteEnv.isPending}
                  onConfirm={async () => {
                    await runAction(() =>
                      deleteEnv.mutateAsync({ namespace: env.namespace, name: env.name }),
                    );
                  }}
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {activeTab === 'previews' ? (
        <View style={styles.section}>
          {groupsQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
          {groupsQ.isError
            ? renderQueryError('PreviewGroups', groupsQ.error, () => groupsQ.refetch?.())
            : null}
          {!groupsQ.isLoading && !groupsQ.isError && groupsQ.data !== undefined && groups.length === 0 ? (
            <Text style={[styles.meta, { color: theme.textMuted }]}>No PreviewGroups found.</Text>
          ) : null}
          {groups.map((grp) => {
            const inspectHref = `/p/diverge/groups/${encodeURIComponent(grp.namespace)}/${encodeURIComponent(grp.name)}`;
            return (
              <View
                key={`${grp.namespace}/${grp.name}`}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={styles.itemHeader}>
                  <Text style={[styles.itemTitle, { color: theme.text }]}>{grp.name}</Text>
                  <Text style={[styles.phasePill, { color: theme.primary }]}>
                    {grp.status?.phase || 'UNKNOWN'}
                  </Text>
                </View>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {grp.namespace} · {grp.status?.serviceCount ?? 0} services
                  {grp.spec?.owner ? ` · owner: ${grp.spec.owner}` : ''}
                </Text>
                {(grp.status?.services ?? []).map((svc) => {
                  const safeUrl = svc.url && isSafeHttpUrl(svc.url) ? svc.url : '';
                  return (
                    <View key={svc.name} style={styles.subRow}>
                      <Text style={[styles.meta, { color: theme.text }]}>
                        {svc.name} ({svc.phase || 'UNKNOWN'})
                      </Text>
                      {safeUrl ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${svc.name} preview`}
                          onPress={() => void openAuthUrl(safeUrl)}
                        >
                          <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '600' }}>
                            Open ↗
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
                <View style={styles.actionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Inspect ${grp.name}`}
                    onPress={() => router.push(inspectHref as never)}
                    style={[styles.secondaryBtn, { borderColor: theme.primary }]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
                      Inspect →
                    </Text>
                  </Pressable>
                </View>
                <SlideToConfirm
                  label={`delete ${grp.name}`}
                  confirmLabel="Delete"
                  danger
                  busy={deleteGroup.isPending}
                  onConfirm={async () => {
                    await runAction(() =>
                      deleteGroup.mutateAsync({ namespace: grp.namespace, name: grp.name }),
                    );
                  }}
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {activeTab === 'tasks' ? (
        <View style={styles.section}>
          {tasksQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
          {tasksQ.isError
            ? renderQueryError('AgentTasks', tasksQ.error, () => tasksQ.refetch?.())
            : null}
          {!tasksQ.isLoading && !tasksQ.isError && tasksQ.data !== undefined && tasks.length === 0 ? (
            <Text style={[styles.meta, { color: theme.textMuted }]}>No AgentTasks found.</Text>
          ) : null}
          {tasks.map((task) => {
            const key = `${task.namespace}/${task.name}`;
            const phase = task.status?.phase ?? AgentTaskPhase.UNSPECIFIED;
            const guideText = guideTextByKey[key] ?? '';
            const canPause = phase === AgentTaskPhase.ACTIVE || phase === AgentTaskPhase.PROVISIONING;
            const canResume = phase === AgentTaskPhase.PAUSED;
            const inspectHref = `/p/diverge/tasks/${encodeURIComponent(task.namespace)}/${encodeURIComponent(task.name)}`;
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={styles.itemHeader}>
                  <Text style={[styles.itemTitle, { color: theme.text }]}>{task.name}</Text>
                  <Text style={[styles.phasePill, { color: theme.primary }]}>
                    {formatAgentTaskPhase(phase)}
                  </Text>
                </View>
                {task.spec?.objective ? (
                  <Text style={[styles.meta, { color: theme.text }]}>{task.spec.objective}</Text>
                ) : null}
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {task.namespace} · iter {task.status?.iteration ?? 0}
                  {task.status?.costUsd ? ` · $${task.status.costUsd}` : ''}
                </Text>
                <View style={styles.actionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Inspect ${task.name}`}
                    onPress={() => router.push(inspectHref as never)}
                    style={[styles.secondaryBtn, { borderColor: theme.primary }]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
                      Inspect →
                    </Text>
                  </Pressable>
                  {canPause ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Pause ${task.name}`}
                      disabled={pauseTask.isPending}
                      onPress={() =>
                        void runAction(() =>
                          pauseTask.mutateAsync({ namespace: task.namespace, name: task.name }),
                        )
                      }
                      style={[styles.secondaryBtn, { borderColor: theme.border }]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>Pause</Text>
                    </Pressable>
                  ) : null}
                  {canResume ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Resume ${task.name}`}
                      disabled={resumeTask.isPending}
                      onPress={() =>
                        void runAction(() =>
                          resumeTask.mutateAsync({ namespace: task.namespace, name: task.name }),
                        )
                      }
                      style={[styles.secondaryBtn, { borderColor: theme.primary }]}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 12 }}>
                        Resume
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={styles.guideRow}>
                  <TextInput
                    {...ZERO_PHI_TEXT_INPUT_PROPS}
                    value={guideText}
                    onChangeText={(txt) =>
                      setGuideTextByKey((prev) => ({ ...prev, [key]: txt }))
                    }
                    placeholder="Send steering guidance..."
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={`Guidance for ${task.name}`}
                    style={[styles.guideInput, { borderColor: theme.border, color: theme.text }]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Send guidance to ${task.name}`}
                    disabled={!guideText.trim() || guideTask.isPending}
                    onPress={() =>
                      void runAction(async () => {
                        const submittedText = guideText;
                        await guideTask.mutateAsync({
                          namespace: task.namespace,
                          name: task.name,
                          message: submittedText,
                        });
                        setGuideTextByKey((prev) =>
                          (prev[key] ?? '') === submittedText ? { ...prev, [key]: '' } : prev,
                        );
                      })
                    }
                    style={[
                      styles.secondaryBtn,
                      {
                        borderColor: guideText.trim() ? theme.primary : theme.border,
                        opacity: guideText.trim() ? 1 : 0.5,
                      },
                    ]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>Send</Text>
                  </Pressable>
                </View>
                <SlideToConfirm
                  label={`delete ${task.name}`}
                  confirmLabel="Delete"
                  danger
                  busy={deleteTask.isPending}
                  onConfirm={async () => {
                    await runAction(() =>
                      deleteTask.mutateAsync({ namespace: task.namespace, name: task.name }),
                    );
                  }}
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {activeTab === 'tunnels' ? (
        <View style={styles.section}>
          {tunnelsQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
          {tunnelsQ.isError
            ? renderQueryError('tunnels', tunnelsQ.error, () => tunnelsQ.refetch?.())
            : null}
          {!tunnelsQ.isLoading && !tunnelsQ.isError && tunnelsQ.data !== undefined && tunnels.length === 0 ? (
            <Text style={[styles.meta, { color: theme.textMuted }]}>No active tunnels found.</Text>
          ) : null}
          {tunnels.map((tun) => (
            <View
              key={tun.tunnelId || `${tun.namespace}/${tun.previewId}/${tun.service}`}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.itemHeader}>
                <Text style={[styles.itemTitle, { color: theme.text }]}>
                  {tun.service}:{tun.port}
                </Text>
                <Text style={[styles.phasePill, { color: theme.primary }]}>
                  {tun.previewId || 'default'}
                </Text>
              </View>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {tun.namespace}
                {tun.owner ? ` · owner: ${tun.owner}` : ''}
                {tun.holderPod ? ` · pod: ${tun.holderPod}` : ''}
              </Text>
              {tun.tunnelId ? (
                <Text style={[styles.meta, { color: theme.textMuted }]}>ID: {tun.tunnelId}</Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {activeTab === 'finops' ? (
        <View style={styles.section}>
          {costQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
          {costQ.isError
            ? renderQueryError('cost summary', costQ.error, () => costQ.refetch?.())
            : null}
          {!costQ.isLoading && !costQ.isError && !cost ? (
            <Text style={[styles.meta, { color: theme.textMuted }]}>No cost summary available.</Text>
          ) : null}
          {cost ? (
            <>
              <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={[styles.itemTitle, { color: theme.text }]}>Spend & Savings</Text>
                <Text style={[styles.meta, { color: theme.text }]}>
                  Hourly: {fmtUsd(cost.totalHourlyCostUsd)} · Monthly run rate: {fmtUsd(cost.monthlyRunRateUsd)}
                </Text>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Accrued: {fmtUsd(cost.totalAccruedCostUsd)} · Agent tasks: {fmtUsd(cost.agentTaskCostUsd)} ·
                  Hibernation savings: {fmtUsd(cost.hibernationSavingsHourlyUsd)}/hr
                </Text>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Active: {cost.activeEnvironments} · Hibernated: {cost.hibernatedEnvironments} · Total:{' '}
                  {cost.totalEnvironments}
                </Text>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  Historical accrued: {fmtUsd(cost.historicalAccruedCostUsd)} · Historical savings:{' '}
                  {fmtUsd(cost.historicalSavingsUsd)} · Historical environments:{' '}
                  {cost.historicalEnvironments}
                </Text>
              </View>

              {dailyTrend.length > 0 ? (
                <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                  <Text style={[styles.itemTitle, { color: theme.text }]}>Daily Cost Trend</Text>
                  {dailyTrend.map((pt) => {
                    const pct = fmtBarPercent(pt.accruedCostUsd, maxDailyCost);
                    return (
                      <View key={pt.date} style={styles.trendRow}>
                        <Text style={[styles.trendDate, { color: theme.textMuted }]}>{pt.date}</Text>
                        <View
                          style={[
                            styles.barTrack,
                            { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                          ]}
                        >
                          <View
                            style={[
                              styles.barFill,
                              { width: `${pct}%`, backgroundColor: theme.primary },
                            ]}
                          />
                        </View>
                        <Text style={[styles.trendAmount, { color: theme.text }]}>
                          {fmtUsd(pt.accruedCostUsd)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {byCluster.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>BY CLUSTER</Text>
                  {byCluster.map((cl) => (
                    <View
                      key={cl.cluster}
                      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
                    >
                      <View style={styles.itemHeader}>
                        <Text style={[styles.itemTitle, { color: theme.text }]}>{cl.cluster}</Text>
                        <Text style={[styles.phasePill, { color: theme.primary }]}>
                          {fmtUsd(cl.hourlyCostUsd)}/hr
                        </Text>
                      </View>
                      <Text style={[styles.meta, { color: theme.textMuted }]}>
                        {cl.activeEnvironments} active / {cl.hibernatedEnvironments} hibernated · Accrued:{' '}
                        {fmtUsd(cl.accruedCostUsd)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {(cost.byNamespace ?? []).map((ns) => (
                <View
                  key={ns.namespace}
                  style={[
                    styles.card,
                    {
                      backgroundColor: theme.surface,
                      borderColor: ns.budgetWarning ? theme.danger : theme.border,
                    },
                  ]}
                >
                  <View style={styles.itemHeader}>
                    <Text style={[styles.itemTitle, { color: theme.text }]}>{ns.namespace}</Text>
                    <Text style={[styles.phasePill, { color: ns.budgetWarning ? theme.danger : theme.primary }]}>
                      {fmtUsd(ns.hourlyCostUsd)}/hr
                    </Text>
                  </View>
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    {ns.activeEnvironments} active / {ns.hibernatedEnvironments} hibernated ·{' '}
                    {ns.budgetUtilizationPercent.toFixed(0)}% quota
                  </Text>
                  {ns.budgetWarning && ns.warningReason ? (
                    <Text style={{ color: theme.danger, fontSize: 12 }}>{ns.warningReason}</Text>
                  ) : null}
                </View>
              ))}

              {historicalConsumers.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
                    HISTORICAL CONSUMERS
                  </Text>
                  {historicalConsumers.map((item) => (
                    <View
                      key={`${item.namespace}/${item.name}`}
                      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
                    >
                      <View style={styles.itemHeader}>
                        <Text style={[styles.itemTitle, { color: theme.text }]}>{item.name}</Text>
                        <Text style={[styles.phasePill, { color: theme.primary }]}>
                          {fmtUsd(item.accruedCostUsd)}
                        </Text>
                      </View>
                      <Text style={[styles.meta, { color: theme.textMuted }]}>
                        {item.namespace}
                        {item.branch ? ` · ${item.branch}` : ''}
                        {item.cluster ? ` · ${item.cluster}` : ''}
                        {item.terminatedAt ? ` · ended ${item.terminatedAt}` : ''}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
  },
  emptyWrap: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 420,
  },
  primaryBtn: {
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 42,
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 6,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  queryErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 220,
    gap: 2,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  livePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  livePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
  },
  costBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'flex-end',
  },
  costBadgeValue: {
    fontSize: 15,
    fontWeight: '800',
  },
  costBadgeSub: {
    fontSize: 11,
  },
  tabBar: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 4,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    minWidth: 96,
    minHeight: 38,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  section: {
    gap: 10,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginTop: 4,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  phasePill: {
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    fontSize: 13,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 4,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
  },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  guideInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    fontSize: 13,
  },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  trendDate: {
    width: 84,
    fontSize: 12,
  },
  barTrack: {
    flex: 1,
    height: 10,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 999,
  },
  trendAmount: {
    width: 64,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '600',
  },
});
