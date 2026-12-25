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
  useDivergeAgentTask,
  useDivergeCell,
  useDivergeTaskLogStream,
  useGuideDivergeTask,
  usePauseDivergeTask,
  useResumeDivergeTask,
} from '../api/queries';
import { LogTailViewer } from '../components/LogTailViewer';
import { AgentTaskPhase } from '../gen/diverge/v1alpha1/agenttask_pb';

export default function DivergeTaskDetailScreen(props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const router = useRouter();
  const cell = useDivergeCell();
  const namespace = props.params?.namespace ?? '';
  const name = props.params?.name ?? '';

  const [guideText, setGuideText] = useState('');
  const [logsPaused, setLogsPaused] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const taskQ = useDivergeAgentTask(namespace, name);
  const pauseTask = usePauseDivergeTask();
  const resumeTask = useResumeDivergeTask();
  const guideTask = useGuideDivergeTask();
  const deleteTask = useDeleteDivergeTask();
  const logStream = useDivergeTaskLogStream(namespace, name, logsPaused);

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

  const task = taskQ.data?.task;
  const phase = task?.status?.phase ?? AgentTaskPhase.UNSPECIFIED;
  const canPause = phase === AgentTaskPhase.ACTIVE || phase === AgentTaskPhase.PROVISIONING;
  const canResume = phase === AgentTaskPhase.PAUSED;
  const prUrl = task?.status?.prUrl ?? '';
  const safePrUrl = prUrl && isSafeHttpUrl(prUrl) ? prUrl : '';

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <SessionErrorBanner plane="diverge" onRefresh={() => taskQ.refetch?.()} />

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

      {taskQ.isLoading && !task ? <ActivityIndicator color={theme.primary} /> : null}
      {taskQ.isError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>
            Failed to load AgentTask: {taskQ.error instanceof Error ? taskQ.error.message : String(taskQ.error)}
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
            {name || 'AgentTask'}
          </Text>
          <Text style={[styles.phasePill, { color: theme.primary }]}>
            {formatAgentTaskPhase(phase)}
          </Text>
        </View>
        {task?.spec?.objective ? (
          <Text style={[styles.objective, { color: theme.text }]}>{task.spec.objective}</Text>
        ) : null}
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          Namespace: {namespace || '—'} · Iteration: {task?.status?.iteration ?? 0}
          {task?.status?.costUsd ? ` · Cost: $${task.status.costUsd}` : ''}
        </Text>
        {task?.status?.tokensConsumed ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Tokens consumed: {String(task.status.tokensConsumed)}
          </Text>
        ) : null}
        {task?.status?.message ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>{task.status.message}</Text>
        ) : null}

        <View style={styles.actionsRow}>
          {canPause ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Pause ${name}`}
              disabled={pauseTask.isPending}
              onPress={() => void runAction(() => pauseTask.mutateAsync({ namespace, name }))}
              style={[styles.secondaryBtn, { borderColor: theme.border }]}
            >
              <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>Pause</Text>
            </Pressable>
          ) : null}
          {canResume ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Resume ${name}`}
              disabled={resumeTask.isPending}
              onPress={() => void runAction(() => resumeTask.mutateAsync({ namespace, name }))}
              style={[styles.secondaryBtn, { borderColor: theme.primary }]}
            >
              <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 12 }}>Resume</Text>
            </Pressable>
          ) : null}
          {safePrUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open pull request for ${name}`}
              onPress={() => void openAuthUrl(safePrUrl)}
              style={[styles.secondaryBtn, { borderColor: theme.primary }]}
            >
              <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 12 }}>Open PR ↗</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.guideRow}>
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={guideText}
            onChangeText={setGuideText}
            placeholder="Send steering guidance..."
            placeholderTextColor={theme.textMuted}
            accessibilityLabel={`Guidance for ${name}`}
            style={[styles.guideInput, { borderColor: theme.border, color: theme.text }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Send guidance to ${name}`}
            disabled={!guideText.trim() || guideTask.isPending}
            onPress={() =>
              void runAction(async () => {
                const submitted = guideText;
                await guideTask.mutateAsync({ namespace, name, message: submitted });
                setGuideText((prev) => (prev === submitted ? '' : prev));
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
      </View>

      <LogTailViewer
        title="Task Logs"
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
          busy={deleteTask.isPending}
          onConfirm={async () => {
            await runAction(async () => {
              await deleteTask.mutateAsync({ namespace, name });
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
  objective: {
    fontSize: 14,
    lineHeight: 20,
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
    minHeight: 38,
    fontSize: 13,
  },
});
