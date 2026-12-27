import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';
import type { SandboxLogEntry } from '../api/queries';
import type { GetRunSandboxStatusResponse } from '../gen/converge/v1/studio_pb';

export interface RunSandboxCardProps {
  status: GetRunSandboxStatusResponse;
  logsOpen: boolean;
  onToggleLogs: () => void;
  lines: SandboxLogEntry[];
  connected: boolean;
  truncated: boolean;
  streamError?: string | null;
  onClearLogs: () => void;
  onReconnect: () => void;
}

function formatCostCents(cents: bigint | number | undefined): string {
  const numeric = typeof cents === 'bigint' ? Number(cents) : (cents ?? 0);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return '$0.00';
  }
  return `$${(numeric / 100).toFixed(2)}`;
}

export function shouldRenderRunSandboxCard(
  status: GetRunSandboxStatusResponse | undefined,
): status is GetRunSandboxStatusResponse {
  if (!status) {
    return false;
  }
  const phase = (status.phase || '').trim().toLowerCase();
  return Boolean(status.sandboxName.trim() || (phase && phase !== 'notfound'));
}

export function RunSandboxCard({
  status,
  logsOpen,
  onToggleLogs,
  lines,
  connected,
  truncated,
  streamError,
  onClearLogs,
  onReconnect,
}: RunSandboxCardProps) {
  const theme = useTheme();
  if (!shouldRenderRunSandboxCard(status)) {
    return null;
  }

  const phaseLower = (status.phase || '').trim().toLowerCase();
  const isOk = phaseLower === 'running' || phaseLower === 'succeeded';
  const isFailed = phaseLower === 'failed' || phaseLower === 'error';
  const badgeBorder = isFailed ? theme.danger : isOk ? theme.ok : theme.border;
  const badgeBg = isFailed ? theme.dangerBg : isOk ? theme.okBg : theme.surfaceAlt;
  const badgeText = isFailed ? theme.dangerText : isOk ? theme.okText : theme.textMuted;

  return (
    <View
      testID="run-sandbox-card"
      style={[
        styles.card,
        {
          borderColor: theme.border,
          backgroundColor: theme.surface,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: theme.text }]}>Sandbox</Text>
          {status.phase ? (
            <View
              style={[
                styles.badge,
                { borderColor: badgeBorder, backgroundColor: badgeBg },
              ]}
            >
              <Text style={[styles.badgeText, { color: badgeText }]}>
                {status.phase.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={logsOpen ? 'Hide sandbox logs' : 'Tail sandbox logs'}
          onPress={onToggleLogs}
          style={[
            styles.btn,
            { borderColor: theme.primary, backgroundColor: logsOpen ? theme.surfaceAlt : theme.primary },
          ]}
        >
          <Text
            style={[
              styles.btnText,
              { color: logsOpen ? theme.text : '#FFFFFF' },
            ]}
          >
            {logsOpen ? 'Hide Logs' : 'Tail Logs'}
          </Text>
        </Pressable>
      </View>

      <Text style={[styles.meta, { color: theme.textMuted }]}>
        {status.sandboxName || 'sandbox'} · Pool: {status.poolRef || '—'} · Attempt{' '}
        {status.attempt || 1} · Iter {status.iteration || 0} · Cost{' '}
        {formatCostCents(status.costCentsUsd)}
      </Text>

      {status.summary ? (
        <Text style={[styles.summary, { color: theme.text }]}>{status.summary}</Text>
      ) : null}

      {logsOpen ? (
        <View
          testID="run-sandbox-logs"
          style={[
            styles.logPanel,
            { borderColor: theme.border, backgroundColor: theme.surfaceAlt },
          ]}
        >
          <View style={styles.logToolbar}>
            <Text style={[styles.logStatus, { color: theme.textMuted }]}>
              {connected ? 'Live stream' : 'Stream idle'} · {lines.length} line
              {lines.length === 1 ? '' : 's'}
            </Text>
            <View style={styles.logActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reconnect sandbox logs"
                onPress={onReconnect}
                style={[styles.smallBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.smallBtnText, { color: theme.text }]}>Reconnect</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear sandbox logs"
                onPress={onClearLogs}
                style={[styles.smallBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.smallBtnText, { color: theme.text }]}>Clear</Text>
              </Pressable>
            </View>
          </View>

          {streamError ? (
            <Text
              accessibilityRole="alert"
              style={[styles.alert, { color: theme.dangerText }]}
            >
              {streamError}
            </Text>
          ) : null}

          {truncated ? (
            <Text
              accessibilityRole="alert"
              style={[styles.truncated, { color: theme.warnText }]}
            >
              Log stream truncated at 64 KiB cap.
            </Text>
          ) : null}

          {lines.length === 0 ? (
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              {connected ? 'Waiting for sandbox log lines…' : 'No log lines received.'}
            </Text>
          ) : (
            <View style={styles.logLines}>
              {lines.map((entry) => (
                <Text
                  key={entry.id}
                  style={[styles.logLine, { color: theme.text }]}
                >
                  {entry.stream === 'stderr' ? `[err] ${entry.line}` : entry.line}
                </Text>
              ))}
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  btn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  btnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  summary: {
    fontSize: 12,
  },
  logPanel: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  logToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  logStatus: {
    fontSize: 11,
    fontWeight: '600',
  },
  logActions: {
    flexDirection: 'row',
    gap: 6,
  },
  smallBtn: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  smallBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  alert: {
    fontSize: 12,
  },
  truncated: {
    fontSize: 12,
    fontWeight: '600',
  },
  empty: {
    fontSize: 12,
  },
  logLines: {
    gap: 2,
  },
  logLine: {
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
  },
});
