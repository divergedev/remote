import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';

export interface LogTailViewerProps {
  title?: string;
  lines: string[];
  connected: boolean;
  paused: boolean;
  error?: string | null;
  emptyMessage?: string;
  onTogglePause: () => void;
  onClear: () => void;
  onReconnect: () => void;
}

export function LogTailViewer({
  title = 'Live Logs',
  lines,
  connected,
  paused,
  error,
  emptyMessage = 'Waiting for log output...',
  onTogglePause,
  onClear,
  onReconnect,
}: LogTailViewerProps) {
  const theme = useTheme();
  const statusLabel = paused ? 'Paused' : connected ? 'Live' : 'Disconnected';
  const statusColor = paused ? theme.textMuted : connected ? theme.okText : theme.danger;
  const statusBg = paused ? theme.surfaceAlt : connected ? theme.okBg : theme.dangerBg;
  const statusBorder = paused ? theme.border : connected ? theme.ok : theme.danger;

  return (
    <View style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
          <View
            accessibilityLabel={`Log stream status: ${statusLabel}`}
            style={[styles.pill, { backgroundColor: statusBg, borderColor: statusBorder }]}
          >
            <Text style={[styles.pillText, { color: statusColor }]}>{statusLabel}</Text>
          </View>
        </View>
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={paused ? `Resume ${title}` : `Pause ${title}`}
            onPress={onTogglePause}
            style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
          >
            <Text style={[styles.btnText, { color: theme.text }]}>{paused ? 'Resume' : 'Pause'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Clear ${title}`}
            onPress={onClear}
            style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
          >
            <Text style={[styles.btnText, { color: theme.text }]}>Clear</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reconnect ${title}`}
            onPress={onReconnect}
            style={[styles.btn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
          >
            <Text style={[styles.btnText, { color: theme.primary }]}>Reconnect</Text>
          </Pressable>
        </View>
      </View>

      {error ? (
        <View
          accessibilityRole="alert"
          style={[styles.errorBox, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
        >
          <Text style={[styles.errorText, { color: theme.dangerText }]}>{error}</Text>
        </View>
      ) : null}

      <ScrollView
        nestedScrollEnabled
        style={[styles.logViewport, { backgroundColor: theme.bg, borderColor: theme.border }]}
        contentContainerStyle={styles.logContent}
      >
        {lines.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.textMuted }]}>{emptyMessage}</Text>
        ) : (
          lines.map((line, idx) => (
            <Text key={idx} style={[styles.logLine, { color: theme.text }]} selectable>
              {line}
            </Text>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const monoFont = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 10,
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
    fontSize: 15,
    fontWeight: '700',
  },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  btn: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 7,
    padding: 8,
  },
  errorText: {
    fontSize: 12,
  },
  logViewport: {
    borderWidth: 1,
    borderRadius: 8,
    maxHeight: 280,
    minHeight: 120,
  },
  logContent: {
    padding: 10,
    gap: 2,
  },
  emptyText: {
    fontFamily: monoFont,
    fontSize: 12,
  },
  logLine: {
    fontFamily: monoFont,
    fontSize: 12,
    lineHeight: 17,
  },
});
