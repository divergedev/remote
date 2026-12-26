import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  isSafeHttpUrl,
  openAuthUrl,
  SessionErrorBanner,
  SlideToConfirm,
  useTheme,
  type PluginRouteProps,
} from '@divergedev/remote-core';
import {
  isEnvironmentHibernated,
  useDeleteEnvironment,
  useDivergeCell,
  useDivergeEnvLogStream,
  useDivergeEnvironment,
  useDivergeHookJobs,
  useExtendEnvironmentTTL,
  useRetryDivergeHook,
  useWakeEnvironment,
} from '../api/queries';
import { LogTailViewer } from '../components/LogTailViewer';

function fmtTimestamp(ts?: { seconds: bigint }): string {
  if (!ts) {
    return '—';
  }
  const ms = Number(ts.seconds) * 1000;
  if (!Number.isFinite(ms)) {
    return '—';
  }
  return new Date(ms).toISOString();
}

export default function DivergeEnvDetailScreen(props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const router = useRouter();
  const cell = useDivergeCell();
  const namespace = props.params?.namespace ?? '';
  const name = props.params?.name ?? '';

  const [logsPaused, setLogsPaused] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [waking, setWaking] = useState(false);
  const [wakeAttemptId, setWakeAttemptId] = useState(0);
  const activeAttemptRef = useRef(0);

  const envQ = useDivergeEnvironment(namespace, name, {
    refetchInterval: waking ? 2000 : false,
  });
  const hooksQ = useDivergeHookJobs(namespace, name);
  const extendTTL = useExtendEnvironmentTTL();
  const wakeEnv = useWakeEnvironment();
  const deleteEnv = useDeleteEnvironment();
  const retryHook = useRetryDivergeHook();
  const logStream = useDivergeEnvLogStream(namespace, name, '', logsPaused);

  const env = envQ.data?.environment;
  const hibernated = isEnvironmentHibernated(env);
  const phase = env?.status?.phase ?? '';

  // Readiness check: ends waking as soon as the environment reaches Running.
  useEffect(() => {
    if (waking && !hibernated && phase === 'Running') {
      activeAttemptRef.current += 1;
      setWaking(false);
    }
  }, [waking, hibernated, phase]);

  // Timeout check: exactly one 45s deadline per wake attempt.
  useEffect(() => {
    if (wakeAttemptId === 0) {
      return;
    }
    const timer = setTimeout(() => {
      if (activeAttemptRef.current === wakeAttemptId) {
        activeAttemptRef.current += 1;
        setWaking(false);
        setActionError('Preview wake timed out after 45s. You can retry.');
      }
    }, 45_000);
    const maybeTimer = timer as unknown as { unref?: () => void };
    if (typeof maybeTimer.unref === 'function') {
      maybeTimer.unref();
    }
    return () => clearTimeout(timer);
  }, [wakeAttemptId]);

  if (!cell) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>No Diverge Endpoint Paired</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Diverge hub"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.secondaryBtn, { borderColor: theme.primary }]}
        >
          <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 13 }}>Back to Hub</Text>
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

  const hooks = hooksQ.data?.jobs ?? [];
  const rawUrl = env?.status?.url ?? '';
  const safeUrl = rawUrl && isSafeHttpUrl(rawUrl) ? rawUrl : '';
  const isWaking = waking;

  const handleWake = async () => {
    const attempt = activeAttemptRef.current + 1;
    activeAttemptRef.current = attempt;
    setActionError(null);
    setWakeAttemptId(attempt);
    setWaking(true);
    try {
      await wakeEnv.mutateAsync({ namespace, name });
    } catch (err) {
      if (activeAttemptRef.current === attempt) {
        activeAttemptRef.current += 1;
        setWaking(false);
        setActionError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <SessionErrorBanner
        plane="diverge"
        onRefresh={async () => {
          await Promise.all([envQ.refetch?.(), hooksQ.refetch?.()]);
        }}
      />

      <View style={styles.topNav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Diverge hub"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>← Back to Hub</Text>
        </Pressable>
      </View>

      {envQ.isLoading && !env ? <ActivityIndicator color={theme.primary} /> : null}
      {envQ.isError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>
            Failed to load environment: {envQ.error instanceof Error ? envQ.error.message : String(envQ.error)}
          </Text>
        </View>
      ) : null}

      {actionError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>{actionError}</Text>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.itemHeader}>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
            {name || 'Environment'}
          </Text>
          <Text style={[styles.phasePill, { color: theme.primary }]}>
            {env?.status?.phase || 'UNKNOWN'}
          </Text>
        </View>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          Namespace: {namespace || '—'}
          {env?.spec?.source?.branch ? ` · Branch: ${env.spec.source.branch}` : ''}
          {env?.spec?.source?.mr ? ` · MR !${env.spec.source.mr}` : ''}
        </Text>
        {env?.status?.targetCluster ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Cluster: {env.status.targetCluster}
          </Text>
        ) : null}
        {env?.status?.expiresAt ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Expires: {fmtTimestamp(env.status.expiresAt)}
          </Text>
        ) : null}
        {(env?.status?.services ?? []).length > 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Services: {env!.status!.services.join(', ')}
          </Text>
        ) : null}

        <View style={styles.actionsRow}>
          {hibernated || isWaking ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isWaking ? `Waking preview for ${name}` : `Wake preview for ${name}`}
              disabled={isWaking}
              onPress={() => void handleWake()}
              style={[
                styles.secondaryBtn,
                {
                  borderColor: theme.primary,
                  backgroundColor: isWaking ? theme.surfaceAlt : theme.primary,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                },
              ]}
            >
              {isWaking ? <ActivityIndicator size="small" color={theme.primary} /> : null}
              <Text
                style={{
                  color: isWaking ? theme.primary : theme.primaryText,
                  fontWeight: '700',
                  fontSize: 12,
                }}
              >
                {isWaking ? 'Waking…' : 'Wake Preview'}
              </Text>
            </Pressable>
          ) : safeUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open preview for ${name}`}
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
            accessibilityLabel={`Extend TTL for ${name}`}
            disabled={extendTTL.isPending}
            onPress={() =>
              void runAction(() => extendTTL.mutateAsync({ namespace, name, hours: 2 }))
            }
            style={[styles.secondaryBtn, { borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>+2h TTL</Text>
          </Pressable>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>HookJobs</Text>
        {hooksQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
        {hooksQ.isError ? (
          <Text style={{ color: theme.danger, fontSize: 13 }}>
            Failed to load hook jobs: {hooksQ.error instanceof Error ? hooksQ.error.message : String(hooksQ.error)}
          </Text>
        ) : null}
        {!hooksQ.isLoading && !hooksQ.isError && hooks.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No hook jobs found.</Text>
        ) : null}
        {hooks.map((job) => (
          <View
            key={job.name}
            style={[styles.hookRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
          >
            <View style={styles.hookInfo}>
              <View style={styles.itemHeader}>
                <Text style={[styles.itemTitle, { color: theme.text }]}>
                  {job.name} ({job.type || 'hook'})
                </Text>
                <Text style={[styles.phasePill, { color: theme.primary }]}>
                  {job.phase || 'UNKNOWN'}
                </Text>
              </View>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Duration: {job.durationSeconds}s
                {job.message ? ` · ${job.message}` : ''}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Retry hook ${job.type || job.name}`}
              disabled={retryHook.isPending}
              onPress={() =>
                void runAction(() =>
                  retryHook.mutateAsync({
                    namespace,
                    environmentName: name,
                    hookType: job.type,
                  }),
                )
              }
              style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surface }]}
            >
              <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>Retry</Text>
            </Pressable>
          </View>
        ))}
      </View>

      <LogTailViewer
        title="Environment Logs"
        lines={logStream.lines}
        connected={logStream.connected}
        paused={logsPaused}
        error={logStream.error}
        onTogglePause={() => setLogsPaused((p) => !p)}
        onClear={logStream.clear}
        onReconnect={logStream.reconnect}
      />

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
        <Text style={[styles.sectionTitle, { color: theme.danger }]}>Danger Zone</Text>
        <SlideToConfirm
          label={`delete ${name}`}
          confirmLabel="Delete"
          danger
          busy={deleteEnv.isPending}
          onConfirm={async () => {
            await runAction(async () => {
              await deleteEnv.mutateAsync({ namespace, name });
              router.push('/p/diverge/hub' as never);
            });
          }}
        />
      </View>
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
  topNav: {
    flexDirection: 'row',
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  itemTitle: {
    fontSize: 14,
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
    minHeight: 36,
    justifyContent: 'center',
  },
  hookRow: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  hookInfo: {
    flex: 1,
    minWidth: 180,
    gap: 2,
  },
});
