import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Code, ConnectError } from '@connectrpc/connect';
import { useTheme } from '@divergedev/remote-core';
import { useFailureMemories } from '../api/queries';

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

export function FailureMemoryCard() {
  const theme = useTheme();
  const [candidatesOnly, setCandidatesOnly] = useState(false);

  const { data, isLoading, isError, error, refetch } = useFailureMemories({
    graduationCandidatesOnly: candidatesOnly,
    limit: 50,
  });

  const memories = data?.memories ?? [];

  return (
    <View
      testID="failure-memory-card"
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
            L2 Failure Memory
          </Text>
          {data?.dataRegion ? (
            <View style={[styles.badge, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '700' }}>
                {data.dataRegion.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.filterRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Filter failure memories: All Memories"
            accessibilityState={{ selected: !candidatesOnly }}
            onPress={() => setCandidatesOnly(false)}
            style={[
              styles.chip,
              {
                backgroundColor: !candidatesOnly ? theme.primary : theme.surfaceAlt,
                borderColor: !candidatesOnly ? theme.primary : theme.border,
              },
            ]}
          >
            <Text style={{ color: !candidatesOnly ? theme.primaryText : theme.text, fontSize: 12, fontWeight: '700' }}>
              All Memories
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Filter failure memories: Graduation Candidates"
            accessibilityState={{ selected: candidatesOnly }}
            onPress={() => setCandidatesOnly(true)}
            style={[
              styles.chip,
              {
                backgroundColor: candidatesOnly ? theme.primary : theme.surfaceAlt,
                borderColor: candidatesOnly ? theme.primary : theme.border,
              },
            ]}
          >
            <Text style={{ color: candidatesOnly ? theme.primaryText : theme.text, fontSize: 12, fontWeight: '700' }}>
              Graduation Candidates
            </Text>
          </Pressable>
        </View>
      </View>

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginVertical: 10 }} />
      ) : isError ? (
        isUnimplementedError(error) ? (
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            L2 Failure Memory not enabled on this cell.
          </Text>
        ) : (
          <View
            accessibilityRole="alert"
            style={[styles.errorBox, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 13 }}>
              Failed to load failure memories: {error instanceof Error ? error.message : String(error)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry failure memories"
              onPress={() => void refetch()}
              style={[styles.retryBtn, { borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>Retry</Text>
            </Pressable>
          </View>
        )
      ) : (
        <>
          <View style={styles.summaryRow}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Prevented Retries: <Text style={{ color: theme.text, fontWeight: '700' }}>{data?.totalPreventedRetries ?? 0}</Text>
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Graduation Candidates:{' '}
              <Text style={{ color: theme.text, fontWeight: '700' }}>{data?.graduationCandidateCount ?? 0}</Text>
            </Text>
          </View>

          {memories.length === 0 ? (
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              {candidatesOnly
                ? 'No failure memories ready to graduate yet.'
                : 'No verified failure memories recorded in this region yet.'}
            </Text>
          ) : (
            memories.map((m) => {
              const readyToGrad = !m.graduatedToSkill && m.preventedRetries >= 3;
              return (
                <View
                  key={m.memoryId}
                  style={[styles.itemCard, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
                >
                  <View style={styles.itemHeader}>
                    <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13, flex: 1 }}>
                      {m.repoScope} · {m.toolName}
                    </Text>
                    {m.graduatedToSkill ? (
                      <View style={[styles.pill, { backgroundColor: theme.okBg }]}>
                        <Text style={{ color: theme.okText, fontSize: 10, fontWeight: '700' }}>Graduated</Text>
                      </View>
                    ) : readyToGrad ? (
                      <View style={[styles.pill, { backgroundColor: theme.warnBg }]}>
                        <Text style={{ color: theme.warnText, fontSize: 10, fontWeight: '700' }}>
                          Ready to Graduate
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>{m.errorSignature}</Text>
                  <Text style={{ color: theme.text, fontSize: 12 }}>Fix: {m.verifiedFixHint}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                    Prevented {m.preventedRetries} · Retrieved {m.timesRetrieved}
                  </Text>
                </View>
              );
            })
          )}
        </>
      )}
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
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 16,
    flexWrap: 'wrap',
  },
  itemCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  muted: {
    fontSize: 13,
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
