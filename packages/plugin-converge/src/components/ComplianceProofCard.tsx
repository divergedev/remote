import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import { useTheme } from '@divergedev/remote-core';
import { useCompliancePosture, useExportComplianceProof } from '../api/queries';

function formatUTCDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isUnimplementedError(err: unknown): boolean {
  if (err instanceof ConnectError && err.code === Code.Unimplemented) {
    return true;
  }
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (code === Code.Unimplemented || code === 'unimplemented') {
      return true;
    }
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && /unimplemented|not configured/i.test(msg)) {
      return true;
    }
  }
  return false;
}

export function ComplianceProofCard() {
  const theme = useTheme();
  const [windowDays, setWindowDays] = useState<7 | 30>(7);
  const { data: posture, isLoading, isError, error, refetch } = useCompliancePosture();
  const exportProof = useExportComplianceProof();

  const dateRange = useMemo(() => {
    const end = new Date();
    const start = new Date(end.getTime() - (windowDays - 1) * 24 * 60 * 60 * 1000);
    return { startDate: formatUTCDate(start), endDate: formatUTCDate(end) };
  }, [windowDays]);

  const proof = exportProof.data;

  return (
    <View
      testID="compliance-proof-card"
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
            Compliance Posture & Proof
          </Text>
          {posture?.profile ? (
            <View style={[styles.pill, { backgroundColor: theme.surfaceAlt, borderColor: theme.border, borderWidth: 1 }]}>
              <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>
                {posture.profile.toUpperCase()}
              </Text>
            </View>
          ) : null}
          {posture ? (
            <View
              style={[
                styles.pill,
                { backgroundColor: posture.overallPassed ? theme.okBg : theme.dangerBg },
              ]}
            >
              <Text
                style={{
                  color: posture.overallPassed ? theme.okText : theme.dangerText,
                  fontSize: 11,
                  fontWeight: '700',
                }}
              >
                {posture.overallPassed ? 'PASS' : 'FAIL'}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginVertical: 10 }} />
      ) : isError ? (
        isUnimplementedError(error) ? (
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            Lockdown compliance posture not enabled on this cell.
          </Text>
        ) : (
          <View
            accessibilityRole="alert"
            style={[styles.errorBox, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 13 }}>
              Failed to load compliance posture: {error instanceof Error ? error.message : String(error)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry compliance posture"
              onPress={() => void refetch()}
              style={[styles.retryBtn, { borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>Retry</Text>
            </Pressable>
          </View>
        )
      ) : posture ? (
        <>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Region: {(posture.dataRegion || 'default').toUpperCase()} · Policy Digest:{' '}
            {posture.policyDigestSha256 ? posture.policyDigestSha256.slice(0, 12) : '—'}
          </Text>

          <View style={styles.controlsList}>
            {(posture.controls ?? []).map((ctrl) => (
              <View
                key={ctrl.id}
                style={[styles.ctrlRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <View style={styles.ctrlHeader}>
                  <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700', flex: 1 }}>
                    {ctrl.id}
                  </Text>
                  <Text
                    style={{
                      color: ctrl.passed ? theme.okText : ctrl.required ? theme.dangerText : theme.warnText,
                      fontSize: 11,
                      fontWeight: '700',
                    }}
                  >
                    {ctrl.passed ? 'PASS' : ctrl.required ? 'FAIL' : 'WARN'}
                  </Text>
                </View>
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>{ctrl.summary}</Text>
              </View>
            ))}
          </View>

          <View style={styles.exportRow}>
            {([7, 30] as const).map((days) => {
              const selected = windowDays === days;
              return (
                <Pressable
                  key={days}
                  accessibilityRole="button"
                  accessibilityLabel={`Proof window: ${days}d`}
                  accessibilityState={{ selected }}
                  onPress={() => setWindowDays(days)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? theme.primary : theme.surfaceAlt,
                      borderColor: selected ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: selected ? theme.primaryText : theme.text, fontSize: 12, fontWeight: '700' }}>
                    {days}d
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Generate Compliance Proof"
              disabled={exportProof.isPending}
              onPress={() => {
                void exportProof.mutateAsync(dateRange);
              }}
              style={[styles.btn, { backgroundColor: theme.primary }]}
            >
              <Text style={{ color: theme.primaryText, fontSize: 12, fontWeight: '700' }}>
                {exportProof.isPending ? 'Generating...' : 'Generate Compliance Proof'}
              </Text>
            </Pressable>
          </View>

          {exportProof.isError ? (
            <View
              accessibilityRole="alert"
              style={[styles.errorBox, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
            >
              <Text style={{ color: theme.dangerText, fontSize: 12 }}>
                Proof export failed:{' '}
                {exportProof.error instanceof Error ? exportProof.error.message : String(exportProof.error)}
              </Text>
            </View>
          ) : null}

          {proof ? (
            <View
              testID="compliance-proof-receipt"
              style={[styles.receiptBox, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
            >
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>
                Receipt: {proof.overallPassed ? 'VERIFIED PASS' : 'FAILED CHECKS'}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                Bundle SHA-256: {proof.bundleSha256}
              </Text>
              {proof.auditSummary ? (
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                  WORM Audit ({proof.auditSummary.startDate} → {proof.auditSummary.endDate}):{' '}
                  {proof.auditSummary.daysChecked}d · {proof.auditSummary.recordsChecked} records ·{' '}
                  {proof.auditSummary.allValid ? 'VALID' : `INVALID (${proof.auditSummary.firstError})`}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  titleBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  meta: {
    fontSize: 12,
  },
  muted: {
    fontSize: 13,
  },
  controlsList: {
    gap: 6,
  },
  ctrlRow: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 2,
  },
  ctrlHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  exportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  btn: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  receiptBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
