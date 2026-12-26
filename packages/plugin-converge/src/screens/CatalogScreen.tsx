import React, { useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  useApplyRepoAutonomyAction,
  useCatalogRepos,
  useLeases,
  useRepoReadiness,
} from '../api/queries';
import { ReadinessBadge } from '../components/ReadinessBadge';
import { useTheme, useUIStore } from '@divergedev/remote-core';

export default function CatalogScreen() {
  const theme = useTheme();
  const query = useUIStore((s) => s.catalogSearch);
  const setQuery = useUIStore((s) => s.setCatalogSearch);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const { data: repos = [], isLoading: loadingRepos } = useCatalogRepos(query);
  const { data: leases = [], isLoading: loadingLeases } = useLeases();
  const { data: readinessItems = [] } = useRepoReadiness(query);
  const applyAutonomyAction = useApplyRepoAutonomyAction();

  const readinessByRepo = useMemo(() => {
    const map = new Map<string, (typeof readinessItems)[number]>();
    for (const item of readinessItems) {
      map.set(item.repoPath, item);
    }
    return map;
  }, [readinessItems]);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
        Catalog & Leases
      </Text>

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search repositories"
        placeholderTextColor={theme.textMuted}
        accessibilityLabel="Search repositories"
        style={[
          styles.input,
          { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text },
        ]}
      />

      {statusMessage ? (
        <Text
          accessibilityRole={statusMessage.kind === 'err' ? 'alert' : undefined}
          accessibilityLiveRegion={statusMessage.kind === 'err' ? 'assertive' : 'polite'}
          style={{
            color: statusMessage.kind === 'ok' ? theme.okText : theme.warnText,
            fontSize: 13,
          }}
        >
          {statusMessage.text}
        </Text>
      ) : null}

      <Text style={[styles.sectionTitle, { color: theme.text }]}>Repositories</Text>
      {loadingRepos ? (
        <ActivityIndicator color={theme.primary} />
      ) : repos.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>No matching repositories.</Text>
      ) : (
        repos.map((r) => {
          const readiness = readinessByRepo.get(r.repoPath);
          return (
            <View
              key={r.repoPath}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>{r.repoPath}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Team: {r.team || '—'} · Region: {r.dataRegion || '—'} · Max tier: {r.maxTier}
              </Text>
              {readiness ? (
                <ReadinessBadge
                  item={readiness}
                  busy={applyAutonomyAction.isPending}
                  onApplyAction={async (action, targetStage, reason) => {
                    setStatusMessage(null);
                    try {
                      const res = await applyAutonomyAction.mutateAsync({
                        repoPath: r.repoPath,
                        action,
                        targetStage,
                        reason,
                      });
                      setStatusMessage({
                        kind: 'ok',
                        text: res.message || `Updated autonomy stage for ${r.repoPath}.`,
                      });
                    } catch (err) {
                      setStatusMessage({
                        kind: 'err',
                        text: err instanceof Error ? err.message : String(err),
                      });
                    }
                  }}
                />
              ) : null}
            </View>
          );
        })
      )}

      <Text style={[styles.sectionTitle, { color: theme.text }]}>Active Leases</Text>
      {loadingLeases ? (
        <ActivityIndicator color={theme.primary} />
      ) : leases.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>No active repository leases.</Text>
      ) : (
        leases.map((l) => (
          <View
            key={`${l.repoPath}:${l.holderWorkflowId}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>{l.repoPath}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Holder: {l.holderWorkflowId || '—'} · Team: {l.team || '—'}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
    maxWidth: 1080,
    width: '100%',
    alignSelf: 'center',
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
});
