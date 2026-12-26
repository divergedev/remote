import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';

export interface ExplainGate {
  name: string;
  passed: boolean;
  status: string;
  detail?: string;
  required?: boolean;
}

export interface ServerAutoMergeCheck {
  name: string;
  passed: boolean;
  reasonCode?: string;
  remediation?: string;
  detail?: string;
}

export interface ServerAutoMergeExplanation {
  allowed: boolean;
  primaryReason?: string;
  checks?: ServerAutoMergeCheck[];
}

export interface ExplainAutoMergeCardProps {
  gates: ExplainGate[];
  runState?: string;
  hasServerGates?: boolean;
  serverExplanation?: ServerAutoMergeExplanation;
}

export function ExplainAutoMergeCard({
  gates,
  runState,
  hasServerGates = true,
  serverExplanation,
}: ExplainAutoMergeCardProps) {
  const theme = useTheme();
  if (serverExplanation) {
    if (serverExplanation.allowed) {
      return (
        <View
          accessibilityRole="summary"
          testID="explain-automerge-card"
          style={[styles.card, { borderColor: theme.ok, backgroundColor: theme.okBg }]}
        >
          <Text style={[styles.title, { color: theme.okText }]}>Auto-Merge Eligible</Text>
          <Text style={[styles.body, { color: theme.okText }]}>
            {serverExplanation.primaryReason?.trim() ||
              `Server auto-merge policy checks passed${runState ? ` (state: ${runState})` : ''}.`}
          </Text>
        </View>
      );
    }
    const failingChecks = (serverExplanation.checks ?? []).filter((c) => !c.passed);
    return (
      <View
        accessibilityRole="summary"
        testID="explain-automerge-card"
        style={[styles.card, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
      >
        <Text style={[styles.title, { color: theme.warnText }]}>Why Not Auto-Merged?</Text>
        {serverExplanation.primaryReason?.trim() ? (
          <Text style={[styles.body, { color: theme.warnText }]}>
            {serverExplanation.primaryReason.trim()}
          </Text>
        ) : null}
        {failingChecks.length > 0 ? (
          <View style={styles.list}>
            {failingChecks.map((check) => (
              <Text key={check.name} style={[styles.item, { color: theme.warnText }]}>
                • {check.name}
                {check.reasonCode ? ` (${check.reasonCode})` : ''}:{' '}
                {check.detail?.trim() || 'Blocked by auto-merge policy'}
                {check.remediation?.trim() ? ` — Fix: ${check.remediation.trim()}` : ''}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    );
  }
  if (gates.length === 0) {
    return null;
  }

  const blockingGates = gates.filter((g) => g.required !== false && !g.passed);
  const advisoryUnpassed = gates.filter((g) => g.required === false && !g.passed);

  if (blockingGates.length === 0) {
    if (!hasServerGates) {
      return (
        <View
          accessibilityRole="summary"
          testID="explain-automerge-card"
          style={[styles.card, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
        >
          <Text style={[styles.title, { color: theme.warnText }]}>Gate Evidence Incomplete</Text>
          <Text style={[styles.body, { color: theme.warnText }]}>
            No server merge-gate rows were returned
            {runState ? ` (state: ${runState})` : ''}; local safety checks passed.
            {advisoryUnpassed.length > 0
              ? ` ${advisoryUnpassed.length} advisory gate(s) not passed.`
              : ''}
          </Text>
        </View>
      );
    }
    return (
      <View
        accessibilityRole="summary"
        testID="explain-automerge-card"
        style={[styles.card, { borderColor: theme.ok, backgroundColor: theme.okBg }]}
      >
        <Text style={[styles.title, { color: theme.okText }]}>Auto-Merge Gates Clear</Text>
        <Text style={[styles.body, { color: theme.okText }]}>
          All required safety fences passed
          {runState ? ` (state: ${runState})` : ''}.
          {advisoryUnpassed.length > 0
            ? ` ${advisoryUnpassed.length} advisory gate(s) not passed.`
            : ''}
        </Text>
      </View>
    );
  }

  return (
    <View
      accessibilityRole="summary"
      testID="explain-automerge-card"
      style={[styles.card, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
    >
      <Text style={[styles.title, { color: theme.warnText }]}>Why Not Auto-Merged?</Text>
      <Text style={[styles.body, { color: theme.warnText }]}>
        {blockingGates.length} required gate(s) blocking auto-merge
        {runState ? ` (state: ${runState})` : ''}:
      </Text>
      <View style={styles.list}>
        {blockingGates.map((gate) => (
          <Text key={gate.name} style={[styles.item, { color: theme.warnText }]}>
            • {gate.name} ({gate.status}): {gate.detail?.trim() || 'Awaiting verification'}
          </Text>
        ))}
      </View>
      {advisoryUnpassed.length > 0 ? (
        <Text style={[styles.advisory, { color: theme.warnText }]}>
          Plus {advisoryUnpassed.length} advisory gate(s) not passed.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 4,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  body: {
    fontSize: 12,
    lineHeight: 17,
  },
  list: {
    gap: 2,
    marginTop: 2,
  },
  item: {
    fontSize: 12,
    lineHeight: 17,
  },
  advisory: {
    fontSize: 11,
    marginTop: 2,
  },
});
