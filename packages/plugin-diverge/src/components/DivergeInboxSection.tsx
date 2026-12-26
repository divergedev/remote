import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme, type CellConfig, type PluginSlotProps } from '@divergedev/remote-core';
import {
  isEnvironmentHibernated,
  useDivergeCell,
  useDivergeCostSummary,
  useDivergeEnvironments,
  useExtendEnvironmentTTL,
  useWakeEnvironment,
} from '../api/queries';
import { alertLabel, collectEnvironmentAlerts, formatExpiryHint } from './environment-alerts';

interface InboxSectionsContext {
  limit?: unknown;
}

function DivergeInboxSectionContent({ cell, limit }: { cell: CellConfig; limit: number }) {
  const theme = useTheme();
  const router = useRouter();
  const envsQ = useDivergeEnvironments();
  const costQ = useDivergeCostSummary();
  const extendTTL = useExtendEnvironmentTTL();
  const wakeEnv = useWakeEnvironment();
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingWakes, setPendingWakes] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    const maybeTimer = timer as unknown as { unref?: () => void };
    if (typeof maybeTimer.unref === 'function') {
      maybeTimer.unref();
    }
    return () => clearInterval(timer);
  }, []);

  const alertEnvs = useMemo(() => {
    const envs = envsQ.data?.environments ?? [];
    return collectEnvironmentAlerts(envs, nowMs).slice(0, limit);
  }, [envsQ.data?.environments, limit, nowMs]);

  const hibernatedEnvs = useMemo(() => {
    const alertKeys = new Set(alertEnvs.map((a) => `${a.env.namespace}/${a.env.name}`));
    const envs = envsQ.data?.environments ?? [];
    return envs
      .filter((env) => isEnvironmentHibernated(env) && !alertKeys.has(`${env.namespace}/${env.name}`))
      .slice(0, limit);
  }, [envsQ.data?.environments, alertEnvs, limit]);

  const budgetWarnings = useMemo(() => {
    const byNs = costQ.data?.byNamespace ?? [];
    return byNs.filter((ns) => ns.budgetWarning);
  }, [costQ.data?.byNamespace]);

  const isLoading = envsQ.isLoading && !envsQ.data && costQ.isLoading && !costQ.data;
  const hasError = Boolean(envsQ.isError || costQ.isError);

  if (
    !isLoading &&
    !hasError &&
    alertEnvs.length === 0 &&
    hibernatedEnvs.length === 0 &&
    budgetWarnings.length === 0
  ) {
    return null;
  }

  const handleWake = async (namespace: string, name: string) => {
    const key = `${namespace}/${name}`;
    setActionError(null);
    setPendingWakes((cur) => ({ ...cur, [key]: true }));
    try {
      await wakeEnv.mutateAsync({ namespace, name });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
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

  const handleExtendTTL = async (namespace: string, name: string) => {
    setActionError(null);
    try {
      await extendTTL.mutateAsync({ namespace, name, hours: 2 });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.eyebrow, { color: theme.textMuted }]}>
        DIVERGE ATTENTION — {cell.displayName}
      </Text>

      {isLoading ? <ActivityIndicator color={theme.primary} /> : null}

      {hasError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={[styles.alertText, { color: theme.dangerText }]}>
            Unable to load Diverge alerts:{' '}
            {envsQ.error instanceof Error
              ? envsQ.error.message
              : costQ.error instanceof Error
                ? costQ.error.message
                : 'Request failed.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry Diverge inbox alerts"
            onPress={() => {
              void envsQ.refetch?.();
              void costQ.refetch?.();
            }}
            style={[styles.secondaryBtn, { borderColor: theme.danger }]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {actionError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={[styles.alertText, { color: theme.dangerText }]}>{actionError}</Text>
        </View>
      ) : null}

      {budgetWarnings.map((ns) => (
        <View
          key={`budget:${ns.namespace}`}
          style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.warn }]}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.title, { color: theme.text }]}>
              Budget warning: {ns.namespace}
            </Text>
            <View style={[styles.pill, { backgroundColor: theme.warnBg }]}>
              <Text style={[styles.pillText, { color: theme.warnText }]}>
                {ns.budgetUtilizationPercent.toFixed(0)}% QUOTA
              </Text>
            </View>
          </View>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            {ns.warningReason || `${ns.activeEnvironments} active environments approaching budget limit.`}
          </Text>
        </View>
      ))}

      {alertEnvs.map(({ env, kind, expiresInMs }) => {
        const isDanger = kind === 'failed' || kind === 'degraded';
        const expiryHint = formatExpiryHint(expiresInMs);
        const inspectHref = `/p/diverge/envs/${encodeURIComponent(env.namespace)}/${encodeURIComponent(env.name)}`;
        return (
          <View
            key={`env:${env.namespace}/${env.name}`}
            style={[
              styles.card,
              {
                backgroundColor: theme.surface,
                borderColor: isDanger ? theme.danger : theme.warn,
              },
            ]}
          >
            <View style={styles.headerRow}>
              <Text style={[styles.title, { color: theme.text }]}>{env.name}</Text>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: isDanger ? theme.dangerBg : theme.warnBg },
                ]}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: isDanger ? theme.dangerText : theme.warnText },
                  ]}
                >
                  {env.status?.phase || alertLabel(kind)}
                </Text>
              </View>
            </View>
            <Text style={[styles.meta, { color: theme.textMuted }]}>
              {env.namespace}
              {expiryHint ? ` · ${expiryHint}` : ''}
            </Text>
            <View style={styles.actionsRow}>
              {isEnvironmentHibernated(env) ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Wake ${env.name}`}
                  disabled={Boolean(pendingWakes[`${env.namespace}/${env.name}`])}
                  onPress={() => void handleWake(env.namespace, env.name)}
                  style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.primary }]}
                >
                  <Text style={{ color: theme.primaryText, fontSize: 12, fontWeight: '700' }}>
                    {pendingWakes[`${env.namespace}/${env.name}`] ? 'Waking…' : 'Wake'}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Extend TTL for ${env.name}`}
                disabled={extendTTL.isPending}
                onPress={() => void handleExtendTTL(env.namespace, env.name)}
                style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>+2h TTL</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect environment ${env.name}`}
                onPress={() => router.push(inspectHref as never)}
                style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '700' }}>
                  Inspect →
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {hibernatedEnvs.map((env) => {
        const key = `${env.namespace}/${env.name}`;
        const inspectHref = `/p/diverge/envs/${encodeURIComponent(env.namespace)}/${encodeURIComponent(env.name)}`;
        const isWaking = Boolean(pendingWakes[key]);
        return (
          <View
            key={`hibernated:${key}`}
            style={[
              styles.card,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View style={styles.headerRow}>
              <Text style={[styles.title, { color: theme.text }]}>{env.name}</Text>
              <View style={[styles.pill, { backgroundColor: theme.surfaceAlt }]}>
                <Text style={[styles.pillText, { color: theme.textMuted }]}>HIBERNATED</Text>
              </View>
            </View>
            <Text style={[styles.meta, { color: theme.textMuted }]}>{env.namespace}</Text>
            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Wake ${env.name}`}
                disabled={isWaking}
                onPress={() => void handleWake(env.namespace, env.name)}
                style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.primary }]}
              >
                <Text style={{ color: theme.primaryText, fontSize: 12, fontWeight: '700' }}>
                  {isWaking ? 'Waking…' : 'Wake'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect environment ${env.name}`}
                onPress={() => router.push(inspectHref as never)}
                style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '700' }}>
                  Inspect →
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Cross-plane slot mounted in Converge's InboxScreen (`inbox.sections`).
 * Returns null and issues zero queries/fetches when no Diverge cell is paired.
 */
export function DivergeInboxSection(props: PluginSlotProps) {
  const divergeCell = useDivergeCell();
  if (!divergeCell) {
    return null;
  }
  const rawLimit = (props.context as InboxSectionsContext | undefined)?.limit;
  const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 20;
  return <DivergeInboxSectionContent cell={divergeCell} limit={limit} />;
}

const styles = StyleSheet.create({
  section: {
    marginTop: 4,
    gap: 8,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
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
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  meta: {
    fontSize: 13,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
});
