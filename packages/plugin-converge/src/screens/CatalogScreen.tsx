import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useCatalogRepos, useLeases, useRepoReadiness } from '../api/queries';
import { ReadinessCard } from '../components/ReadinessCard';
import { useUIStore, useTheme } from '@divergedev/remote-core';

export default function CatalogScreen() {
  const theme = useTheme();
  const query = useUIStore((s) => s.catalogSearch);
  const setQuery = useUIStore((s) => s.setCatalogSearch);
  const { data: repos = [], isLoading: loadingRepos } = useCatalogRepos(query);
  const {
    data: readinessItems = [],
    isLoading: loadingReadiness,
    isError: readinessError,
    error: readinessErr,
    refetch: refetchReadiness,
  } = useRepoReadiness(query);
  const { data: leases = [], isLoading: loadingLeases } = useLeases();

  const readinessByRepo = React.useMemo(() => {
    const map = new Map<string, (typeof readinessItems)[number]>();
    for (const item of readinessItems) {
      map.set(item.repoPath.toLowerCase(), item);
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

      <Text style={[styles.sectionTitle, { color: theme.text }]}>Repositories</Text>
      {readinessError ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.card,
            { borderColor: theme.danger, backgroundColor: theme.dangerBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
          ]}
        >
          <Text style={{ color: theme.dangerText, fontSize: 13, flex: 1 }}>
            Readiness scorecards unavailable:{' '}
            {readinessErr instanceof Error ? readinessErr.message : 'Request failed.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry readiness scorecards"
            onPress={() => void refetchReadiness()}
            style={{ borderWidth: 1, borderColor: theme.danger, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}
          >
            <Text style={{ color: theme.dangerText, fontSize: 12, fontWeight: '700' }}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
      {loadingRepos ? (
        <ActivityIndicator color={theme.primary} />
      ) : repos.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>No matching repositories.</Text>
      ) : (
        repos.map((r) => {
          const readiness = readinessByRepo.get(r.repoPath.toLowerCase());
          return (
            <View
              key={r.repoPath}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>{r.repoPath}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Team: {r.team || '—'} · Region: {r.dataRegion || '—'} · Max tier: {r.maxTier}
              </Text>
              {loadingReadiness ? (
                <ActivityIndicator size="small" color={theme.primary} />
              ) : readiness ? (
                <ReadinessCard item={readiness} />
              ) : !readinessError ? (
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                  No readiness scorecard available yet.
                </Text>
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
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
});
