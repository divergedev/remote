import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme, type CellConfig, type PluginSlotProps } from '@divergedev/remote-core';
import {
  useDivergeCell,
  useDivergeCostSummary,
  useDivergeEnvironments,
  useExtendEnvironmentTTL,
} from '../api/queries';
import { alertLabel, collectEnvironmentAlerts, formatExpiryHint } from './environment-alerts';

interface IncidentContext {
  incidentId?: unknown;
}

function DivergeIncidentSectionContent({
  cell,
  incidentId,
}: {
  cell: CellConfig;
  incidentId: string;
}) {
  const theme = useTheme();
  const router = useRouter();
  const envsQ = useDivergeEnvironments();
  const costQ = useDivergeCostSummary();
  const extendTTL = useExtendEnvironmentTTL();
  const [actionError, setActionError] = useState<string | null>(null);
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
    return collectEnvironmentAlerts(envs, nowMs);
  }, [envsQ.data?.environments, nowMs]);

  const budgetWarnings = useMemo(() => {
    const byNs = costQ.data?.byNamespace ?? [];
    return byNs.filter((ns) => ns.budgetWarning);
  }, [costQ.data?.byNamespace]);

  const handleExtendTTL = async (namespace: string, name: string) => {
    setActionError(null);
    try {
      await extendTTL.mutateAsync({ namespace, name, hours: 2 });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
            Diverge Environment Health
          </Text>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            {cell.displayName}
            {incidentId ? ` · Incident ${incidentId}` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Diverge Hub"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '700' }}>Hub →</Text>
        </Pressable>
      </View>

      {envsQ.isLoading && !envsQ.data ? <ActivityIndicator color={theme.primary} /> : null}

      {envsQ.isError || costQ.isError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={[styles.alertText, { color: theme.dangerText }]}>
            Failed to load Diverge health:{' '}
            {envsQ.error instanceof Error
              ? envsQ.error.message
              : costQ.error instanceof Error
                ? costQ.error.message
                : 'Request failed.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry Diverge incident health"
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
          style={[styles.subCard, { borderColor: theme.warn, backgroundColor: theme.surfaceAlt }]}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.itemTitle, { color: theme.text }]}>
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

      {!envsQ.isLoading && !envsQ.isError && alertEnvs.length === 0 && budgetWarnings.length === 0 ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          No failed, degraded, or expiring Diverge environments.
        </Text>
      ) : null}

      {alertEnvs.map(({ env, kind, expiresInMs }) => {
        const isDanger = kind === 'failed' || kind === 'degraded';
        const expiryHint = formatExpiryHint(expiresInMs);
        const inspectHref = `/p/diverge/envs/${encodeURIComponent(env.namespace)}/${encodeURIComponent(env.name)}`;
        return (
          <View
            key={`env:${env.namespace}/${env.name}`}
            style={[
              styles.subCard,
              {
                borderColor: isDanger ? theme.danger : theme.warn,
                backgroundColor: theme.surfaceAlt,
              },
            ]}
          >
            <View style={styles.headerRow}>
              <Text style={[styles.itemTitle, { color: theme.text }]}>{env.name}</Text>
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Extend TTL for ${env.name}`}
                disabled={extendTTL.isPending}
                onPress={() => void handleExtendTTL(env.namespace, env.name)}
                style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
              >
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>+2h TTL</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect environment ${env.name}`}
                onPress={() => router.push(inspectHref as never)}
                style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surface }]}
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
 * Cross-plane slot mounted in Converge's WarRoomScreen (`incident.detail.sections`).
 * Returns null and issues zero queries/fetches when no Diverge cell is paired.
 */
export function DivergeIncidentSection(props: PluginSlotProps) {
  const divergeCell = useDivergeCell();
  if (!divergeCell) {
    return null;
  }
  const rawId = (props.context as IncidentContext | undefined)?.incidentId;
  const incidentId = typeof rawId === 'string' ? rawId : '';
  return <DivergeIncidentSectionContent cell={divergeCell} incidentId={incidentId} />;
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  subCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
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
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  itemTitle: {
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
    marginTop: 2,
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
