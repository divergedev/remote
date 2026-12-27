import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { sanitizeDisplayText, useTheme, type ThemeTokens } from '@divergedev/remote-core';
import type { ChartBlock, ChartPoint, ModuleTone } from '../types';

export interface ChartBlockViewProps {
  block: ChartBlock;
}

const MAX_DISPLAY_BUCKETS = 30;

function toneColor(tone: ModuleTone | undefined, theme: ThemeTokens): string {
  switch (tone) {
    case 'good':
      return theme.ok;
    case 'warn':
      return theme.warn;
    case 'danger':
      return theme.danger;
    default:
      return theme.primary;
  }
}

function formatPointValue(val: number | null | undefined, unit: string, pos: 'prefix' | 'suffix'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return '—';
  }
  const num = Number.isInteger(val) ? String(val) : val.toFixed(2);
  if (!unit) {
    return num;
  }
  return pos === 'prefix' ? `${unit}${num}` : `${num} ${unit}`;
}

/**
 * Max-pools 31..60 points down to 30 buckets preserving peak spikes and danger tones.
 */
export function maxPoolPoints(raw: ChartPoint[]): ChartPoint[] {
  const safe = raw.filter((p) => p && typeof p.label === 'string');
  if (safe.length <= MAX_DISPLAY_BUCKETS) {
    return safe;
  }
  const bucketSize = safe.length / MAX_DISPLAY_BUCKETS;
  const pooled: ChartPoint[] = [];
  for (let i = 0; i < MAX_DISPLAY_BUCKETS; i += 1) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(safe.length, Math.floor((i + 1) * bucketSize));
    const slice = safe.slice(start, Math.max(start + 1, end));
    let best: ChartPoint = slice[0];
    let bestVal = best.value !== null && Number.isFinite(best.value) ? best.value : -Infinity;
    for (const pt of slice) {
      const v = pt.value !== null && Number.isFinite(pt.value) ? pt.value : -Infinity;
      if (v > bestVal) {
        best = pt;
        bestVal = v;
      } else if (pt.tone === 'danger' && best.tone !== 'danger') {
        best = { ...best, tone: 'danger' };
      }
    }
    pooled.push(best);
  }
  return pooled;
}

export function ChartBlockView({ block }: ChartBlockViewProps) {
  const theme = useTheme();
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const heading = block.heading ? sanitizeDisplayText(block.heading) : undefined;
  const unit = block.unit ? sanitizeDisplayText(block.unit) : '';
  const unitPos = block.unitPosition === 'prefix' ? 'prefix' : 'suffix';
  const points = useMemo(() => maxPoolPoints(Array.isArray(block.points) ? block.points : []), [block.points]);

  const stats = useMemo(() => {
    const finite = points
      .map((p, idx) => ({ idx, label: sanitizeDisplayText(p.label), value: p.value }))
      .filter((p): p is { idx: number; label: string; value: number } =>
        p.value !== null && Number.isFinite(p.value),
      );
    if (finite.length === 0) {
      return null;
    }
    const latest = finite[finite.length - 1];
    let peak = finite[0];
    let min = finite[0];
    for (const pt of finite) {
      if (pt.value > peak.value) peak = pt;
      if (pt.value < min.value) min = pt;
    }
    const baseVal = block.baseline === 'auto' ? min.value : Math.min(0, min.value);
    const range = Math.max(peak.value - baseVal, 1e-9);
    return { latest, peak, min, baseVal, range, minEqMax: peak.value === min.value };
  }, [block.baseline, points]);

  const selectedPoint =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < points.length
      ? points[selectedIdx]
      : null;

  const a11ySummary = stats
    ? `${heading ?? 'Chart'}: latest ${formatPointValue(stats.latest.value, unit, unitPos)}, peak ${formatPointValue(stats.peak.value, unit, unitPos)} (${stats.peak.label}), min ${formatPointValue(stats.min.value, unit, unitPos)}`
    : heading ?? 'Empty chart';

  const startLabel = points.length > 0 ? sanitizeDisplayText(points[0].label) : '';
  const endLabel = points.length > 1 ? sanitizeDisplayText(points[points.length - 1].label) : '';

  return (
    <View
      accessible={false}
      style={[
        styles.card,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}
    >
      <View accessible={true} accessibilityLabel={a11ySummary} style={styles.headerRow}>
        {heading ? <Text style={[styles.title, { color: theme.text }]}>{heading}</Text> : <View />}
        {stats ? (
          <Text style={[styles.statsText, { color: theme.textMuted }]} numberOfLines={1}>
            Latest {formatPointValue(stats.latest.value, unit, unitPos)} · Peak{' '}
            {formatPointValue(stats.peak.value, unit, unitPos)} ({stats.peak.label}) · Min{' '}
            {formatPointValue(stats.min.value, unit, unitPos)}
          </Text>
        ) : null}
      </View>

      {!stats ? (
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>No numeric data points.</Text>
      ) : (
        <>
          <View style={block.variant === 'sparkline' ? styles.sparkRow : styles.barRow}>
            {points.map((pt, idx) => {
              const valid = pt.value !== null && Number.isFinite(pt.value);
              const val = valid ? (pt.value as number) : 0;
              const pct = !valid
                ? 0
                : stats.minEqMax
                  ? val > 0 ? 60 : 0
                  : Math.max(0, Math.min(100, Math.round(((val - stats.baseVal) / stats.range) * 100)));
              const pxHeight = !valid ? 0 : val > 0 ? Math.max(2, Math.round((pct / 100) * 56)) : 0;
              const isPeak = idx === stats.peak.idx;
              const isDanger = pt.tone === 'danger';
              const isSelected = idx === selectedIdx;
              return (
                <Pressable
                  key={`${pt.label}-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${sanitizeDisplayText(pt.label)}: ${formatPointValue(pt.value, unit, unitPos)}`}
                  onPress={() => setSelectedIdx(isSelected ? null : idx)}
                  style={styles.barSlot}
                >
                  {isPeak || isDanger ? (
                    <Text style={[styles.peakCue, { color: isDanger ? theme.danger : theme.text }]}>
                      ▲
                    </Text>
                  ) : null}
                  <View
                    style={[
                      styles.barFill,
                      {
                        height: pxHeight,
                        backgroundColor: toneColor(pt.tone, theme),
                        opacity: isSelected ? 1 : 0.9,
                        borderWidth: isSelected ? 1 : 0,
                        borderColor: theme.text,
                      },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>

          <View style={styles.axisRow}>
            <Text style={[styles.axisLabel, { color: theme.textMuted }]} numberOfLines={1}>
              {startLabel}
            </Text>
            {selectedPoint ? (
              <Text style={[styles.inspectText, { color: theme.text }]} numberOfLines={1}>
                {sanitizeDisplayText(selectedPoint.label)}:{' '}
                {formatPointValue(selectedPoint.value, unit, unitPos)}
              </Text>
            ) : null}
            <Text style={[styles.axisLabel, { color: theme.textMuted }]} numberOfLines={1}>
              {endLabel}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  headerRow: {
    gap: 2,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  statsText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  emptyText: {
    fontSize: 13,
  },
  sparkRow: {
    height: 70,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  barRow: {
    height: 72,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
  },
  barSlot: {
    flex: 1,
    minWidth: 6,
    height: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  peakCue: {
    fontSize: 7,
    lineHeight: 8,
    marginBottom: 1,
  },
  barFill: {
    width: '100%',
    borderRadius: 2,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  axisLabel: {
    fontSize: 11,
    flexShrink: 1,
  },
  inspectText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
