import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SlideToConfirm, useTheme } from '@divergedev/remote-core';
import { AutonomyAction } from '../gen/converge/v1/studio_pb';

export interface ReadinessBadgeItem {
  repoPath: string;
  currentStage: string;
  recommendedStage: string;
  action: string;
  score: number;
  failingGates?: string[];
  demotionActive?: boolean;
  promotionEnabled?: boolean;
}

export interface ReadinessBadgeProps {
  item: ReadinessBadgeItem;
  busy?: boolean;
  onApplyAction?: (action: AutonomyAction, targetStage: string, reason: string) => Promise<void> | void;
}

export function ReadinessBadge({ item, busy = false, onApplyAction }: ReadinessBadgeProps) {
  const theme = useTheme();
  const actionUpper = (item.action || 'hold').toUpperCase();
  const isPromote = actionUpper === 'PROMOTE';
  const isDemote = actionUpper === 'DEMOTE' || Boolean(item.demotionActive);

  const pillBg = isDemote ? theme.warnBg : isPromote ? theme.okBg : theme.surfaceAlt;
  const pillBorder = isDemote ? theme.warn : isPromote ? theme.ok : theme.border;
  const pillText = isDemote ? theme.warnText : isPromote ? theme.okText : theme.text;

  const canPromote = Boolean(onApplyAction) && isPromote && Boolean(item.promotionEnabled);
  const canRequalify = Boolean(onApplyAction) && Boolean(item.demotionActive);
  const stageLabel =
    item.recommendedStage && item.recommendedStage !== item.currentStage
      ? `${item.currentStage || '—'} → ${item.recommendedStage}`
      : item.currentStage || '—';

  return (
    <View
      testID={`readiness-badge-${item.repoPath}`}
      style={[styles.container, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
    >
      <View style={styles.row}>
        <Text style={[styles.score, { color: theme.text }]}>Score {item.score}/100</Text>
        <Text style={[styles.stage, { color: theme.textMuted }]}>{stageLabel}</Text>
        <View style={[styles.pill, { backgroundColor: pillBg, borderColor: pillBorder }]}>
          <Text style={[styles.pillText, { color: pillText }]}>{actionUpper}</Text>
        </View>
        {item.demotionActive ? (
          <View style={[styles.pill, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
            <Text style={[styles.pillText, { color: theme.warnText }]}>DEMOTION ACTIVE</Text>
          </View>
        ) : null}
      </View>

      {(item.failingGates ?? []).length > 0 ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          Failing gates: {(item.failingGates ?? []).join(', ')}
        </Text>
      ) : null}

      {canPromote ? (
        <SlideToConfirm
          label={`Promote ${item.repoPath} to ${item.recommendedStage}`}
          confirmLabel="Promote"
          disabled={busy}
          danger={false}
          busy={busy}
          onConfirm={async (comment) => {
            await onApplyAction?.(
              AutonomyAction.PROMOTE,
              item.recommendedStage,
              comment || 'Promoted via Trust Ladder cockpit',
            );
          }}
        />
      ) : null}

      {canRequalify ? (
        <SlideToConfirm
          label={`Requalify ${item.repoPath}`}
          confirmLabel="Requalify"
          requireReason
          reasonPlaceholder="Root cause and verification note"
          disabled={busy}
          danger={false}
          busy={busy}
          onConfirm={async (reason) => {
            await onApplyAction?.(
              AutonomyAction.REQUALIFY,
              item.currentStage,
              reason || 'Requalified after remediation',
            );
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginTop: 6,
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  score: {
    fontSize: 12,
    fontWeight: '700',
  },
  stage: {
    fontSize: 12,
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
  meta: {
    fontSize: 11,
  },
});
