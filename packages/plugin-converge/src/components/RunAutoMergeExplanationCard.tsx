import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';
import type { GetRunAutoMergeExplanationResponse } from '../gen/converge/v1/studio_pb';

export interface RunAutoMergeExplanationCardProps {
  explanation: GetRunAutoMergeExplanationResponse;
}

export function RunAutoMergeExplanationCard({ explanation }: RunAutoMergeExplanationCardProps) {
  const theme = useTheme();
  const allowed = explanation.allowed;

  return (
    <View
      testID="run-automerge-explanation-card"
      style={[
        styles.card,
        {
          borderColor: allowed ? theme.ok : theme.warn,
          backgroundColor: theme.surfaceAlt,
        },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>
          Auto-Merge Gate Card
        </Text>
        <View
          style={[
            styles.badge,
            {
              backgroundColor: allowed ? theme.okBg : theme.warnBg,
              borderColor: allowed ? theme.ok : theme.warn,
            },
          ]}
        >
          <Text
            style={{
              color: allowed ? theme.okText : theme.warnText,
              fontSize: 10,
              fontWeight: '700',
            }}
          >
            {allowed ? 'ALLOWED' : 'BLOCKED'}
          </Text>
        </View>
      </View>

      {explanation.primaryReason ? (
        <Text style={[styles.reason, { color: theme.textMuted }]}>
          Primary: {explanation.primaryReason}
        </Text>
      ) : null}

      <View style={styles.list}>
        {(explanation.checks ?? []).map((chk, idx) => (
          <View
            key={`${chk.name}-${idx}`}
            style={[
              styles.row,
              {
                borderColor: theme.border,
                backgroundColor: theme.surface,
              },
            ]}
          >
            <Text
              style={{
                color: chk.passed ? theme.okText : theme.dangerText,
                fontWeight: '700',
                fontSize: 11,
                minWidth: 38,
              }}
            >
              {chk.passed ? 'PASS' : 'FAIL'}
            </Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
                {chk.name}
                {!chk.passed && chk.reasonCode ? ` (${chk.reasonCode})` : ''}
              </Text>
              {!chk.passed && chk.remediation ? (
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                  {chk.remediation}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>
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
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  reason: {
    fontSize: 12,
  },
  list: {
    gap: 6,
  },
  row: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
});
