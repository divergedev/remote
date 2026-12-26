import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { sanitizeDisplayText, useTheme, type ThemeTokens } from '@divergedev/remote-core';
import type { ChartBlock, ModuleTone } from '../types';

export interface ChartBlockViewProps {
  block: ChartBlock;
}

function toneColor(tone: ModuleTone | undefined, theme: ThemeTokens): string {
  switch (tone) {
    case 'ok':
      return theme.ok;
    case 'warn':
      return theme.warn;
    case 'danger':
      return theme.danger;
    default:
      return theme.primary;
  }
}

export function ChartBlockView({ block }: ChartBlockViewProps) {
  const theme = useTheme();
  const series = block.series[0];
  const allValues = block.series.flatMap((s) => s.values.filter((v) => Number.isFinite(v)));
  const maxVal = allValues.length > 0 ? Math.max(...allValues, 1) : 1;
  const minVal = allValues.length > 0 ? Math.min(...allValues, 0) : 0;
  const range = Math.max(maxVal - minVal, 1);

  const title = block.title ? sanitizeDisplayText(block.title) : undefined;
  const unit = block.unit ? sanitizeDisplayText(block.unit) : '';

  const a11ySummary = series
    ? `${title ?? 'Chart'}: ${block.labels
        .map((l, i) => `${sanitizeDisplayText(l)} ${series.values[i] ?? 0}${unit}`)
        .join(', ')}`
    : title ?? 'Empty chart';

  return (
    <View
      accessible
      accessibilityLabel={a11ySummary}
      style={[
        styles.card,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}
    >
      {title ? <Text style={[styles.title, { color: theme.text }]}>{title}</Text> : null}

      {block.series.length === 0 || block.labels.length === 0 ? (
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>No data points.</Text>
      ) : block.variant === 'sparkline' && series ? (
        <View style={styles.sparkRow}>
          {series.values.map((v, idx) => {
            const pct = Math.max(8, Math.round(((v - minVal) / range) * 100));
            return (
              <View
                key={`${series.id}-${idx}`}
                style={[
                  styles.sparkBar,
                  {
                    height: `${pct}%`,
                    backgroundColor: toneColor(series.tone, theme),
                  },
                ]}
              />
            );
          })}
        </View>
      ) : (
        <View style={styles.barsWrap}>
          {block.labels.map((label, idx) => (
            <View key={`${label}-${idx}`} style={styles.barGroup}>
              <Text style={[styles.labelText, { color: theme.textMuted }]} numberOfLines={1}>
                {sanitizeDisplayText(label)}
              </Text>
              <View style={styles.seriesStack}>
                {block.series.map((s) => {
                  const val = s.values[idx] ?? 0;
                  const widthPct = Math.max(4, Math.round(((val - minVal) / range) * 100));
                  return (
                    <View key={`${s.id}-${idx}`} style={styles.barRow}>
                      <View style={[styles.track, { backgroundColor: theme.surfaceAlt }]}>
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${widthPct}%`,
                              backgroundColor: toneColor(s.tone, theme),
                              height: block.variant === 'line' ? 6 : 12,
                            },
                          ]}
                        />
                      </View>
                      <Text style={[styles.valueText, { color: theme.text }]}>
                        {val}
                        {unit}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
        </View>
      )}

      {block.series.length > 1 ? (
        <View style={styles.legend}>
          {block.series.map((s) => (
            <View key={s.id} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: toneColor(s.tone, theme) }]} />
              <Text style={[styles.legendLabel, { color: theme.textMuted }]}>
                {sanitizeDisplayText(s.label)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 13,
  },
  sparkRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  sparkBar: {
    flex: 1,
    minWidth: 3,
    borderRadius: 2,
  },
  barsWrap: {
    gap: 8,
  },
  barGroup: {
    gap: 4,
  },
  labelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  seriesStack: {
    gap: 4,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  track: {
    flex: 1,
    borderRadius: 6,
    overflow: 'hidden',
    justifyContent: 'center',
    minHeight: 12,
  },
  fill: {
    borderRadius: 6,
  },
  valueText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 48,
    textAlign: 'right',
    fontWeight: '600',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  swatch: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
  legendLabel: {
    fontSize: 12,
  },
});
