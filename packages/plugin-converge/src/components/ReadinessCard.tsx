import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SlideToConfirm, useTheme } from '@divergedev/remote-core';
import { AutonomyTier, Priority } from '../gen/converge/v1/converge_pb';
import {
  AutonomyAction,
  type RepoReadinessItem,
} from '../gen/converge/v1/studio_pb';
import {
  generateWorkOrderRunId,
  useApplyRepoAutonomyAction,
  useSubmitWorkOrder,
} from '../api/queries';

interface RemediationTemplate {
  label: string;
  intentSummary: string;
  command: string;
}

/**
 * Bounded, zero-free-text remediation templates strictly mapped from static
 * readiness gate codes. Unknown codes never expose a one-click submit action.
 */
const REMEDIATION_TEMPLATES: Record<string, RemediationTemplate> = {
  codeowners_non_compliant: {
    label: 'Fix CODEOWNERS',
    intentSummary: 'Align repository CODEOWNERS with autonomy readiness requirements',
    command: 'converge-remediate-codeowners',
  },
  missing_verify_ci: {
    label: 'Add Verify CI',
    intentSummary: 'Configure standalone verify-change CI gate for readiness compliance',
    command: 'converge-remediate-verify-ci',
  },
};

export interface ReadinessCardProps {
  item: RepoReadinessItem;
}

function stageLabel(raw: string): string {
  switch (raw.trim().toLowerCase()) {
    case 'tier0a':
      return 'TIER 0A';
    case 'tier0b':
      return 'TIER 0B';
    case 'tier1':
      return 'TIER 1';
    default:
      return 'SHADOW';
  }
}

function formatPct(rate: number | undefined): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return '0%';
  }
  return `${Math.round(rate * 100)}%`;
}

export function ReadinessCard({ item }: ReadinessCardProps) {
  const theme = useTheme();
  const applyAction = useApplyRepoAutonomyAction();
  const submitWorkOrder = useSubmitWorkOrder();
  const [statusMsg, setStatusMsg] = useState('');
  const remediationAttemptRef = useRef<{ payloadKey: string; runId: string } | null>(null);

  const cal = item.calibration;
  const stage = stageLabel(item.currentStage);
  const recommended = stageLabel(item.recommendedStage);
  const canPromote =
    item.promotionEnabled &&
    !item.demotionActive &&
    item.action === 'promote' &&
    item.recommendedStage !== item.currentStage;
  const canRequalify =
    item.promotionEnabled &&
    item.demotionActive &&
    (item.failingGates?.length ?? 0) === 0;

  const remediationGate = (item.failingGates ?? []).find(
    (g) => Boolean(REMEDIATION_TEMPLATES[g]),
  );
  const remediation = remediationGate
    ? REMEDIATION_TEMPLATES[remediationGate]
    : undefined;

  const handleAction = async (
    action: AutonomyAction,
    targetStage: string,
    reason: string,
  ) => {
    setStatusMsg('');
    try {
      const res = await applyAction.mutateAsync({
        repoPath: item.repoPath,
        action,
        targetStage,
        reason,
      });
      setStatusMsg(
        `Stage updated: ${stageLabel(res.previousStage)} → ${stageLabel(res.effectiveStage)}`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleRemediate = async (tpl: RemediationTemplate) => {
    setStatusMsg('');
    const payload = {
      repoPath: item.repoPath,
      team: item.team,
      tenantId: item.tenantId,
      dataRegion: item.dataRegion,
      tier: AutonomyTier.AUTONOMY_TIER_1_SCOPED,
      priority: Priority.P2_PRODUCT,
      intentSummary: tpl.intentSummary,
      sourceRef: `readiness:${remediationGate ?? 'gate'}`,
      command: tpl.command,
      codemodOnly: true,
      allowAutoMerge: false,
      driver: '',
      model: '',
      budgetCentsUsd: 0,
    };
    const payloadKey = `${item.repoPath}|${remediationGate ?? ''}|${tpl.command}|${tpl.intentSummary}`;
    if (
      !remediationAttemptRef.current ||
      remediationAttemptRef.current.payloadKey !== payloadKey
    ) {
      remediationAttemptRef.current = {
        payloadKey,
        runId: generateWorkOrderRunId(),
      };
    }
    try {
      await submitWorkOrder.mutateAsync({
        runId: remediationAttemptRef.current.runId,
        ...payload,
      });
      remediationAttemptRef.current = null;
      setStatusMsg(`Submitted remediation task: ${tpl.label}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Remediation failed.');
    }
  };

  return (
    <View
      style={[
        styles.wrap,
        {
          borderColor: item.demotionActive ? theme.danger : theme.border,
          backgroundColor: theme.surfaceAlt,
        },
      ]}
    >
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.text }]}>
          Autonomy Readiness · {item.score}/100
        </Text>
        <View
          style={[
            styles.pill,
            {
              backgroundColor: item.demotionActive
                ? theme.dangerBg
                : canPromote
                  ? theme.okBg
                  : theme.surface,
              borderColor: item.demotionActive
                ? theme.danger
                : canPromote
                  ? theme.ok
                  : theme.border,
            },
          ]}
        >
          <Text
            style={[
              styles.pillText,
              {
                color: item.demotionActive
                  ? theme.dangerText
                  : canPromote
                    ? theme.okText
                    : theme.textMuted,
              },
            ]}
          >
            {stage}
            {item.action === 'promote' && item.recommendedStage !== item.currentStage
              ? ` → ${recommended}`
              : ''}
          </Text>
        </View>
      </View>

      {cal ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          {cal.windowDays}d shadow: {cal.shadowWouldHaveMergedCount} would have auto-merged ·{' '}
          {formatPct(cal.passRate)} pass · {formatPct(cal.revertRate)} revert ·{' '}
          {cal.sampleCount} runs
        </Text>
      ) : null}

      {item.demotionActive ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertBox, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}
        >
          <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>
            Fail-closed demotion active (locked at SHADOW)
          </Text>
          {(item.demotionReasonCodes?.length ?? 0) > 0 ? (
            <Text style={{ color: theme.dangerText, fontSize: 11 }}>
              Triggers: {item.demotionReasonCodes.join(', ')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {(item.reasons?.length ?? 0) > 0 ? (
        <View style={styles.reasonList}>
          {item.reasons.slice(0, 4).map((r, idx) => (
            <Text
              key={`${r.gate}-${r.code}-${idx}`}
              style={{ color: theme.textMuted, fontSize: 11 }}
            >
              • {r.gate}: {r.message}
            </Text>
          ))}
        </View>
      ) : null}

      {remediation ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Fix blocker: ${remediation.label}`}
          disabled={submitWorkOrder.isPending}
          onPress={() => void handleRemediate(remediation)}
          style={[styles.remediateBtn, { borderColor: theme.primary }]}
        >
          <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 12 }}>
            {submitWorkOrder.isPending ? 'Submitting…' : remediation.label}
          </Text>
        </Pressable>
      ) : null}

      {statusMsg ? (
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>{statusMsg}</Text>
      ) : null}

      {canRequalify ? (
        <SlideToConfirm
          label="Slide to Re-qualify"
          confirmLabel="Re-qualify"
          danger={false}
          busy={applyAction.isPending}
          onConfirm={(reason) =>
            handleAction(AutonomyAction.REQUALIFY, 'shadow', reason)
          }
        />
      ) : canPromote ? (
        <SlideToConfirm
          label={`Slide to Promote to ${recommended}`}
          confirmLabel={`Promote (${recommended})`}
          danger={false}
          busy={applyAction.isPending}
          onConfirm={(reason) =>
            handleAction(AutonomyAction.PROMOTE, item.recommendedStage, reason)
          }
        />
      ) : null}

      {item.currentStage !== 'shadow' || !item.demotionActive ? (
        <SlideToConfirm
          label="Slide to Demote to Shadow"
          confirmLabel="Demote to Shadow"
          danger
          busy={applyAction.isPending}
          onConfirm={(reason) =>
            handleAction(AutonomyAction.DEMOTE, 'shadow', reason)
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    fontSize: 11,
    lineHeight: 16,
  },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  alertBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 2,
  },
  reasonList: {
    gap: 2,
  },
  remediateBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
