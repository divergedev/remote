import React, { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  isSafeHttpUrl,
  openAuthUrl,
  SessionErrorBanner,
  SlideToConfirm,
  useTheme,
  type PluginRouteProps,
} from '@divergedev/remote-core';
import {
  useDeletePreviewGroup,
  useDivergeCell,
  useDivergePreviewGroup,
} from '../api/queries';

export default function DivergeGroupDetailScreen(props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const router = useRouter();
  const cell = useDivergeCell();
  const namespace = props.params?.namespace ?? '';
  const name = props.params?.name ?? '';

  const [actionError, setActionError] = useState<string | null>(null);

  const groupQ = useDivergePreviewGroup(namespace, name);
  const deleteGroup = useDeletePreviewGroup();

  if (!cell) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>No Diverge Endpoint Paired</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Diverge hub"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.secondaryBtn, { borderColor: theme.primary }]}
        >
          <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 13 }}>Back to Hub</Text>
        </Pressable>
      </View>
    );
  }

  const runAction = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const grp = groupQ.data?.previewGroup;
  const services = grp?.status?.services ?? [];

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <SessionErrorBanner plane="diverge" onRefresh={() => groupQ.refetch?.()} />

      <View style={styles.topNav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Diverge hub"
          onPress={() => router.push('/p/diverge/hub' as never)}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>← Back to Hub</Text>
        </Pressable>
      </View>

      {groupQ.isLoading && !grp ? <ActivityIndicator color={theme.primary} /> : null}
      {groupQ.isError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>
            Failed to load PreviewGroup: {groupQ.error instanceof Error ? groupQ.error.message : String(groupQ.error)}
          </Text>
        </View>
      ) : null}

      {actionError ? (
        <View
          accessibilityRole="alert"
          style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.surfaceAlt }]}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>{actionError}</Text>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.itemHeader}>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
            {name || 'PreviewGroup'}
          </Text>
          <Text style={[styles.phasePill, { color: theme.primary }]}>
            {grp?.status?.phase || 'UNKNOWN'}
          </Text>
        </View>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          Namespace: {namespace || '—'} · Services: {grp?.status?.serviceCount ?? services.length}
        </Text>
        {grp?.spec?.owner ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>Owner: {grp.spec.owner}</Text>
        ) : null}
        {grp?.spec?.source?.branch ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Branch: {grp.spec.source.branch}
            {grp.spec.source.mr ? ` · MR !${grp.spec.source.mr}` : ''}
          </Text>
        ) : null}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Services</Text>
        {services.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No services reported.</Text>
        ) : (
          services.map((svc) => {
            const safeUrl = svc.url && isSafeHttpUrl(svc.url) ? svc.url : '';
            return (
              <View
                key={svc.name}
                style={[styles.serviceRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <View style={styles.serviceInfo}>
                  <View style={styles.itemHeader}>
                    <Text style={[styles.itemTitle, { color: theme.text }]}>{svc.name}</Text>
                    <Text style={[styles.phasePill, { color: theme.primary }]}>
                      {svc.phase || 'UNKNOWN'}
                    </Text>
                  </View>
                  {svc.message || svc.reason ? (
                    <Text style={[styles.meta, { color: theme.textMuted }]}>
                      {[svc.reason, svc.message].filter(Boolean).join(': ')}
                    </Text>
                  ) : null}
                  {svc.targetCluster ? (
                    <Text style={[styles.meta, { color: theme.textMuted }]}>
                      Cluster: {svc.targetCluster}
                    </Text>
                  ) : null}
                </View>
                {safeUrl ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${svc.name} preview`}
                    onPress={() => void openAuthUrl(safeUrl)}
                    style={[styles.secondaryBtn, { borderColor: theme.primary, backgroundColor: theme.surface }]}
                  >
                    <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '600' }}>
                      Open ↗
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
        <Text style={[styles.sectionTitle, { color: theme.danger }]}>Danger Zone</Text>
        <SlideToConfirm
          label={`delete ${name}`}
          confirmLabel="Delete"
          danger
          busy={deleteGroup.isPending}
          onConfirm={async () => {
            await runAction(async () => {
              await deleteGroup.mutateAsync({ namespace, name });
              router.push('/p/diverge/hub' as never);
            });
          }}
        />
      </View>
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
  emptyWrap: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  topNav: {
    flexDirection: 'row',
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  phasePill: {
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    fontSize: 13,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  serviceRow: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  serviceInfo: {
    flex: 1,
    minWidth: 180,
    gap: 2,
  },
});
