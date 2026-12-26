import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { isSafeHttpUrl, openAuthUrl, useTheme, type PluginSlotProps } from '@divergedev/remote-core';
import {
  formatAgentTaskPhase,
  isEnvironmentHibernated,
  useDivergeAgentTasks,
  useDivergeCell,
  useDivergeEnvironments,
  useDivergePreviewGroups,
  useWakeEnvironment,
} from '../api/queries';
import { AgentTaskPhase } from '../gen/diverge/v1alpha1/agenttask_pb';

interface RunLinkSlotContext {
  runId?: unknown;
  normalizedRunId?: unknown;
  runIds?: unknown;
  missionId?: unknown;
}

function normalizeCandidateId(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim().replace(/^factory-run-/, '').trim();
}

function collectCandidateRunIds(context: RunLinkSlotContext): string[] {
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesIdentifierBoundary(name: string, id: string): boolean {
  if (!name || !id) {
    return false;
  }
  const pattern = new RegExp(`(?:^|[^a-zA-Z0-9])${escapeRegExp(id)}(?:$|[^a-zA-Z0-9])`);
  return pattern.test(name);
}

function matchesAgentTaskName(taskName: string, id: string): boolean {
  return (
    taskName === id ||
    taskName === `converge-${id}` ||
    taskName.startsWith(`converge-${id}-`)
  );
}

function matchesPreviewGroup(
  grp: { name: string; labels?: Record<string, string> },
  candidateIds: string[],
): boolean {
  const labelRunId = grp.labels?.['converge.divergedev.io/run-id']?.trim();
  if (labelRunId) {
    return candidateIds.includes(labelRunId);
  }
  return candidateIds.some((id) => matchesIdentifierBoundary(grp.name, id));
}

/**
 * Cross-plane slot mounted in Converge's RunDetailScreen and MissionDetailScreen.
 * Renders nothing on Converge-only setups; correlates matching Diverge AgentTasks
 * and PreviewGroups when a Diverge endpoint is paired.
 */
export function DivergeRunLinkSlot(props: PluginSlotProps) {
  const theme = useTheme();
  const router = useRouter();
  const divergeCell = useDivergeCell();
  const tasksQ = useDivergeAgentTasks();
  const groupsQ = useDivergePreviewGroups();
  const envsQ = useDivergeEnvironments();
  const wakeEnv = useWakeEnvironment();
  const [pendingWakes, setPendingWakes] = useState<Record<string, boolean>>({});
  const [wakeError, setWakeError] = useState<string | null>(null);

  const candidateIds = useMemo(
    () => collectCandidateRunIds((props.context ?? {}) as RunLinkSlotContext),
    [props.context],
  );

  const matchedTasks = useMemo(() => {
    if (!divergeCell || candidateIds.length === 0) {
      return [];
    }
    const tasks = tasksQ.data?.tasks ?? [];
    return tasks.filter((task) => candidateIds.some((id) => matchesAgentTaskName(task.name, id)));
  }, [divergeCell, candidateIds, tasksQ.data?.tasks]);

  const matchedGroups = useMemo(() => {
    if (!divergeCell || candidateIds.length === 0) {
      return [];
    }
    const groups = groupsQ.data?.previewGroups ?? [];
    return groups.filter((grp) => matchesPreviewGroup(grp, candidateIds));
  }, [divergeCell, candidateIds, groupsQ.data?.previewGroups]);

  const matchedEnvs = useMemo(() => {
    if (!divergeCell || candidateIds.length === 0) {
      return [];
    }
    const envs = envsQ.data?.environments ?? [];
    return envs.filter((env) => {
      const labelRunId = env.labels?.['converge.divergedev.io/run-id']?.trim();
      return Boolean(labelRunId) && candidateIds.includes(labelRunId);
    });
  }, [divergeCell, candidateIds, envsQ.data?.environments]);

  const handleWakeEnv = async (namespace: string, name: string) => {
    const key = `${namespace}/${name}`;
    setWakeError(null);
    setPendingWakes((cur) => ({ ...cur, [key]: true }));
    try {
      await wakeEnv.mutateAsync({ namespace, name });
    } catch (err) {
      setWakeError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingWakes((cur) => {
        if (!cur[key]) {
          return cur;
        }
        const next = { ...cur };
        delete next[key];
        return next;
      });
    }
  };

  if (!divergeCell) {
    return null;
  }

  if (matchedTasks.length === 0 && matchedGroups.length === 0 && matchedEnvs.length === 0) {
    return (
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.info}>
          <Text style={[styles.eyebrow, { color: theme.textMuted }]}>
            DIVERGE SANDBOXES & PREVIEWS
          </Text>
          <Text style={[styles.title, { color: theme.text }]}>{divergeCell.displayName}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Inspect Diverge sandboxes and previews"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={[styles.btnText, { color: theme.primary }]}>Inspect →</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      <Text style={[styles.eyebrow, { color: theme.textMuted }]}>DIVERGE SANDBOXES & PREVIEWS</Text>
      {wakeError ? (
        <View
          accessibilityRole="alert"
          style={[styles.card, { backgroundColor: theme.surfaceAlt, borderColor: theme.danger }]}
        >
          <Text style={[styles.meta, { color: theme.danger }]}>{wakeError}</Text>
        </View>
      ) : null}

      {matchedTasks.map((task) => {
        const phase = task.status?.phase ?? AgentTaskPhase.UNSPECIFIED;
        const href = `/p/diverge/tasks/${encodeURIComponent(task.namespace)}/${encodeURIComponent(task.name)}`;
        return (
          <View
            key={`task:${task.namespace}/${task.name}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.info}>
              <Text style={[styles.kind, { color: theme.textMuted }]}>AGENT TASK</Text>
              <Text style={[styles.title, { color: theme.text }]}>{task.name}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {formatAgentTaskPhase(phase)} · iter {task.status?.iteration ?? 0}
                {task.status?.costUsd ? ` · $${task.status.costUsd}` : ''}
              </Text>
            </View>
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect task ${task.name}`}
                onPress={() => router.push(href as never)}
                style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.btnText, { color: theme.primary }]}>Inspect Task →</Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {matchedGroups.map((grp) => {
        const href = `/p/diverge/groups/${encodeURIComponent(grp.namespace)}/${encodeURIComponent(grp.name)}`;
        const firstSafeUrl =
          (grp.status?.services ?? [])
            .map((svc) => svc.url)
            .find((u) => Boolean(u && isSafeHttpUrl(u))) ?? '';
        return (
          <View
            key={`group:${grp.namespace}/${grp.name}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.info}>
              <Text style={[styles.kind, { color: theme.textMuted }]}>PREVIEW GROUP</Text>
              <Text style={[styles.title, { color: theme.text }]}>{grp.name}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {grp.status?.phase || 'UNKNOWN'} · {grp.status?.serviceCount ?? 0} services
              </Text>
            </View>
            <View style={styles.actions}>
              {firstSafeUrl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open preview for ${grp.name}`}
                  onPress={() => void openAuthUrl(firstSafeUrl)}
                  style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                >
                  <Text style={[styles.btnText, { color: theme.text }]}>Open Preview ↗</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect group ${grp.name}`}
                onPress={() => router.push(href as never)}
                style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.btnText, { color: theme.primary }]}>Inspect Group →</Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {matchedEnvs.map((env) => {
        const key = `${env.namespace}/${env.name}`;
        const href = `/p/diverge/envs/${encodeURIComponent(env.namespace)}/${encodeURIComponent(env.name)}`;
        const hibernated = isEnvironmentHibernated(env);
        const isWaking = Boolean(pendingWakes[key]);
        const rawUrl = env.status?.url ?? '';
        const safeUrl = rawUrl && isSafeHttpUrl(rawUrl) ? rawUrl : '';
        return (
          <View
            key={`env:${key}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.info}>
              <Text style={[styles.kind, { color: theme.textMuted }]}>ENVIRONMENT</Text>
              <Text style={[styles.title, { color: theme.text }]}>{env.name}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {hibernated ? 'HIBERNATED' : env.status?.phase || 'UNKNOWN'} · {env.namespace}
              </Text>
            </View>
            <View style={styles.actions}>
              {hibernated || isWaking ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isWaking ? `Waking preview for ${env.name}` : `Wake preview for ${env.name}`}
                  disabled={isWaking}
                  onPress={() => void handleWakeEnv(env.namespace, env.name)}
                  style={[
                    styles.btn,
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
                    style={[
                      styles.btnText,
                      { color: isWaking ? theme.primary : theme.primaryText },
                    ]}
                  >
                    {isWaking ? 'Waking…' : 'Wake Preview'}
                  </Text>
                </Pressable>
              ) : safeUrl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open preview for ${env.name}`}
                  onPress={() => void openAuthUrl(safeUrl)}
                  style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                >
                  <Text style={[styles.btnText, { color: theme.text }]}>Open Preview ↗</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect environment ${env.name}`}
                onPress={() => router.push(href as never)}
                style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.btnText, { color: theme.primary }]}>Inspect Env →</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    marginTop: 12,
    gap: 8,
  },
  card: {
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
  kind: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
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
