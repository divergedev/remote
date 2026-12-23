import React from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { formatTimestamp, useActionInbox } from '../api/queries';
import { useSessionStore } from '@divergedev/remote-core';
import { useTheme } from '@divergedev/remote-core';
import { RunStatePill } from '../components/RunStatePill';

export default function InboxScreen() {
  const theme = useTheme();
  const router = useRouter();
  const activeCell = useSessionStore((s) => s.getActiveCellForPlane('converge'));
  const { data: items = [], isLoading, isRefetching, refetch } = useActionInbox(50);

  if (Platform.OS !== 'web' && !activeCell) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
        <Text style={[styles.heading, { color: theme.text }]}>Welcome to Converge</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Pair a Converge cell to review pending approvals, missions, and operations.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pair a cell"
          onPress={() => router.push('/pair')}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: '700' }}>Pair a Cell</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
            To review
          </Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Runs that need your approval or your help.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh reviews"
          disabled={isLoading || isRefetching}
          onPress={() => void refetch()}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Refresh</Text>
        </Pressable>
      </View>

      {isLoading ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
      ) : items.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Nothing needs your review.
          </Text>
        </View>
      ) : (
        items.map((item) => {
          const run = item.run;
          if (!run) {
            return null;
          }
          return (
            <View
              key={run.workflowId}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.workflowId, { color: theme.text }]}>{run.workflowId}</Text>
                <RunStatePill state={run.state} />
              </View>
              <Text style={[styles.meta, { color: theme.textMuted }]}>{run.repoPath}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Waiting on: {item.waitingOn || run.waitingOn || 'reviewer'} · Action:{' '}
                {item.requiredAction || 'review'}
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Since: {formatTimestamp(item.since ?? run.updatedAt)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Review ${run.workflowId}`}
                onPress={() => router.push(`/runs/${encodeURIComponent(run.workflowId)}` as never)}
                style={[styles.openBtn, { backgroundColor: theme.primary }]}
              >
                <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 13 }}>
                  Review
                </Text>
              </Pressable>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  container: {
    padding: 16,
    gap: 12,
    maxWidth: 1080,
    width: '100%',
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  hint: {
    fontSize: 14,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  workflowId: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  meta: {
    fontSize: 13,
  },
  primaryBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  openBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
});
