import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';
import type { RunArtifactSummary } from '../gen/converge/v1/studio_pb';

export interface ArtifactScenarioGroup {
  scenarioId: string;
  label: string;
  items: RunArtifactSummary[];
}

export function formatArtifactKind(kind: string): string {
  switch (kind) {
    case 'design_spec':
      return 'Design Spec';
    case 'holdout_proof':
      return 'Holdout Proof';
    case 'preview_keyframe':
      return 'Preview';
    default:
      return kind || 'Artifact';
  }
}

export function formatArtifactByteSize(size: bigint): string {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) {
    return '';
  }
  return n < 1024 ? `${n} B` : `${Math.round((n / 1024) * 10) / 10} KiB`;
}

/**
 * Groups artifact summaries by `scenarioId` and orders frames inside each group
 * by ascending `stepIndex`, tie-breaking deterministically on `artifactId`.
 */
export function groupArtifactSummaries(
  artifacts: readonly RunArtifactSummary[],
): ArtifactScenarioGroup[] {
  const byScenario = new Map<string, RunArtifactSummary[]>();
  for (const item of artifacts) {
    const key = item.scenarioId.trim();
    const list = byScenario.get(key);
    if (list) {
      list.push(item);
    } else {
      byScenario.set(key, [item]);
    }
  }

  return Array.from(byScenario.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([scenarioId, items]) => ({
      scenarioId,
      label: scenarioId || 'General',
      items: [...items].sort(
        (a, b) => a.stepIndex - b.stepIndex || a.artifactId.localeCompare(b.artifactId),
      ),
    }));
}

/**
 * Picks deterministic default preview and design-spec artifact IDs for zero-input rendering.
 */
export function selectDefaultArtifacts(artifacts: readonly RunArtifactSummary[]): {
  previewId: string;
  designId: string;
} {
  if (artifacts.length === 0) {
    return { previewId: '', designId: '' };
  }
  const ordered = groupArtifactSummaries(artifacts).flatMap((g) => g.items);
  const design = ordered.find((item) => item.kind === 'design_spec');
  const preview =
    ordered.find((item) => item.kind === 'preview_keyframe') ??
    ordered.find((item) => item.kind === 'holdout_proof') ??
    ordered.find((item) => item.kind !== 'design_spec');
  return {
    previewId: preview?.artifactId ?? '',
    designId: design?.artifactId ?? '',
  };
}

export interface ArtifactFilmstripProps {
  artifacts: readonly RunArtifactSummary[];
  selectedPreviewId: string;
  selectedDesignId: string;
  disabled?: boolean;
  onSelectArtifact: (target: 'preview' | 'design', artifactId: string) => void;
}

export function ArtifactFilmstrip({
  artifacts,
  selectedPreviewId,
  selectedDesignId,
  disabled = false,
  onSelectArtifact,
}: ArtifactFilmstripProps) {
  const theme = useTheme();
  const groups = useMemo(() => groupArtifactSummaries(artifacts), [artifacts]);

  if (groups.length === 0) {
    return null;
  }

  return (
    <View style={styles.container} accessibilityLabel="Run artifact filmstrip">
      {groups.map((group) => (
        <View key={group.scenarioId || '__general__'} style={styles.group}>
          <Text style={[styles.groupTitle, { color: theme.text }]}>
            {group.label} ({group.items.length})
          </Text>
          <ScrollView
            horizontal
            accessibilityLabel={`Artifact filmstrip for ${group.label}`}
            contentContainerStyle={styles.filmstripRow}
          >
            {group.items.map((item) => {
              const target: 'preview' | 'design' = item.kind === 'design_spec' ? 'design' : 'preview';
              const selected =
                target === 'design'
                  ? selectedDesignId === item.artifactId
                  : selectedPreviewId === item.artifactId;
              const kindLabel = formatArtifactKind(item.kind);
              const sizeLabel = formatArtifactByteSize(item.sizeBytes);
              const displayName = item.name || item.artifactId;
              const metaLine = [item.contentType, sizeLabel].filter(Boolean).join(' · ');

              return (
                <Pressable
                  key={item.artifactId}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => onSelectArtifact(target, item.artifactId)}
                  style={[
                    styles.card,
                    {
                      borderColor: selected ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.surfaceAlt : theme.surface,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View
                      style={[
                        styles.pill,
                        {
                          borderColor: selected ? theme.primary : theme.border,
                          backgroundColor: theme.surfaceAlt,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: selected ? theme.primary : theme.textMuted,
                          fontSize: 10,
                          fontWeight: '700',
                        }}
                      >
                        {kindLabel}
                      </Text>
                    </View>
                    <Text style={[styles.meta, { color: theme.textMuted }]}>
                      #{item.stepIndex}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}
                  >
                    {displayName}
                  </Text>
                  <Text numberOfLines={1} style={[styles.meta, { color: theme.textMuted }]}>
                    {metaLine}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  group: {
    gap: 6,
  },
  groupTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  filmstripRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: 168,
    maxWidth: 240,
    minHeight: 72,
    gap: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  meta: {
    fontSize: 11,
  },
});
