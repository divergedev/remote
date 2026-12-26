import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  sanitizeDisplayText,
  useTheme,
  type ThemeTokens,
} from '@divergedev/remote-core';
import type { ActionTarget, ModuleBlock, ModuleTone } from '../types';
import { ChartBlockView } from './ChartBlock';
import { FilterBarBlockView } from './FilterBarBlock';

export interface BlockRendererProps {
  blocks: ModuleBlock[];
  filterValues?: Record<string, string>;
  onFilterChange?: (key: string, value: string) => void;
  onAction?: (action: ActionTarget) => void;
  disableExternalLinks?: boolean;
}

function toneColors(tone: ModuleTone | undefined, theme: ThemeTokens): { bg: string; fg: string; border: string } {
  switch (tone) {
    case 'ok':
      return { bg: theme.okBg, fg: theme.okText, border: theme.ok };
    case 'warn':
      return { bg: theme.warnBg, fg: theme.warnText, border: theme.warn };
    case 'danger':
      return { bg: theme.dangerBg, fg: theme.dangerText, border: theme.danger };
    default:
      return { bg: theme.surfaceAlt, fg: theme.text, border: theme.border };
  }
}

export function BlockRenderer({
  blocks,
  filterValues = {},
  onFilterChange,
  onAction,
  disableExternalLinks = false,
}: BlockRendererProps) {
  const theme = useTheme();

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        switch (block.type) {
          case 'metric_row':
            return (
              <View key={key} style={styles.metricRow}>
                {block.items.slice(0, 6).map((item, idx) => {
                  const tc = toneColors(item.tone, theme);
                  return (
                    <View
                      key={`${item.label}-${idx}`}
                      style={[
                        styles.metricCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <Text style={[styles.metricLabel, { color: theme.textMuted }]} numberOfLines={1}>
                        {sanitizeDisplayText(item.label)}
                      </Text>
                      <Text style={[styles.metricValue, { color: item.tone ? tc.fg : theme.text }]}>
                        {sanitizeDisplayText(item.value)}
                      </Text>
                      {item.delta ? (
                        <Text style={[styles.metricDelta, { color: theme.textMuted }]}>
                          {sanitizeDisplayText(item.delta)}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            );

          case 'key_value_list':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.title ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.title)}
                  </Text>
                ) : null}
                {block.items.map((item, idx) => {
                  const tc = toneColors(item.tone, theme);
                  return (
                    <View
                      key={`${item.key}-${idx}`}
                      style={[styles.kvRow, idx > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
                    >
                      <Text style={[styles.kvKey, { color: theme.textMuted }]}>
                        {sanitizeDisplayText(item.key)}
                      </Text>
                      <Text style={[styles.kvVal, { color: item.tone ? tc.fg : theme.text }]}>
                        {sanitizeDisplayText(item.value)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            );

          case 'table':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.title ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.title)}
                  </Text>
                ) : null}
                <View style={styles.tableHeader}>
                  {block.columns.map((col) => (
                    <Text
                      key={col.key}
                      style={[
                        styles.tableHeadCell,
                        { color: theme.textMuted, textAlign: col.align === 'right' ? 'right' : 'left' },
                      ]}
                    >
                      {sanitizeDisplayText(col.label)}
                    </Text>
                  ))}
                </View>
                {block.rows.map((row) => (
                  <Pressable
                    key={row.id}
                    disabled={!row.action || !onAction}
                    onPress={() => row.action && onAction?.(row.action)}
                    style={[styles.tableRow, { borderTopColor: theme.border }]}
                  >
                    {block.columns.map((col) => (
                      <Text
                        key={col.key}
                        style={[
                          styles.tableCell,
                          { color: theme.text, textAlign: col.align === 'right' ? 'right' : 'left' },
                        ]}
                        numberOfLines={2}
                      >
                        {sanitizeDisplayText(row.cells[col.key] ?? '')}
                      </Text>
                    ))}
                  </Pressable>
                ))}
              </View>
            );

          case 'timeline':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.title ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.title)}
                  </Text>
                ) : null}
                {block.events.map((ev) => {
                  const tc = toneColors(ev.tone, theme);
                  return (
                    <View key={ev.id} style={styles.timelineRow}>
                      <View style={[styles.timelineDot, { backgroundColor: tc.border }]} />
                      <View style={styles.timelineBody}>
                        <Text style={[styles.timelineTitle, { color: theme.text }]}>
                          {sanitizeDisplayText(ev.title)}
                        </Text>
                        {ev.detail ? (
                          <Text style={[styles.timelineDetail, { color: theme.textMuted }]}>
                            {sanitizeDisplayText(ev.detail)}
                          </Text>
                        ) : null}
                        <Text style={[styles.timelineTs, { color: theme.textMuted }]}>
                          {sanitizeDisplayText(ev.timestamp)}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            );

          case 'callout': {
            const tc = toneColors(block.tone, theme);
            return (
              <View
                key={key}
                style={[
                  styles.callout,
                  { backgroundColor: tc.bg, borderColor: tc.border },
                ]}
              >
                {block.title ? (
                  <Text style={[styles.calloutTitle, { color: tc.fg }]}>
                    {sanitizeDisplayText(block.title)}
                  </Text>
                ) : null}
                <Text style={[styles.calloutMsg, { color: tc.fg }]}>
                  {sanitizeDisplayText(block.message)}
                </Text>
              </View>
            );
          }

          case 'action_bar':
            return (
              <View key={key} style={styles.actionBar}>
                {block.actions.map((action, idx) => {
                  const blocked = disableExternalLinks && action.kind === 'open_external';
                  if (blocked) {
                    return null;
                  }
                  const tone = action.kind === 'mutate' ? action.tone : 'neutral';
                  const isPrimary = tone === 'ok' || (action.kind === 'mutate' && tone !== 'danger');
                  const bg =
                    tone === 'danger'
                      ? theme.danger
                      : isPrimary
                        ? theme.primary
                        : theme.surface;
                  const fg = tone === 'danger' || isPrimary ? theme.primaryText : theme.text;
                  return (
                    <Pressable
                      key={`${action.kind}-${idx}-${action.label}`}
                      accessibilityRole="button"
                      onPress={() => onAction?.(action)}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: bg,
                          borderColor: tone === 'danger' ? theme.danger : isPrimary ? theme.primary : theme.border,
                        },
                      ]}
                    >
                      <Text style={[styles.actionBtnText, { color: fg }]}>
                        {sanitizeDisplayText(action.label)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            );

          case 'empty_state':
            return (
              <View
                key={key}
                style={[styles.emptyCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  {sanitizeDisplayText(block.title)}
                </Text>
                {block.description ? (
                  <Text style={[styles.emptyDesc, { color: theme.textMuted }]}>
                    {sanitizeDisplayText(block.description)}
                  </Text>
                ) : null}
                {block.action && !(disableExternalLinks && block.action.kind === 'open_external') ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => block.action && onAction?.(block.action)}
                    style={[styles.actionBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
                  >
                    <Text style={[styles.actionBtnText, { color: theme.primaryText }]}>
                      {sanitizeDisplayText(block.action.label)}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );

          case 'chart':
            return <ChartBlockView key={key} block={block} />;

          case 'filter_bar':
            return (
              <FilterBarBlockView
                key={key}
                block={block}
                values={filterValues}
                onChange={(k, v) => onFilterChange?.(k, v)}
              />
            );

          default: {
            const unknownType = String((block as { type?: unknown }).type ?? 'unknown');
            return (
              <View
                key={key}
                style={[styles.callout, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
              >
                <Text style={[styles.calloutMsg, { color: theme.textMuted }]}>
                  Unsupported block type: {sanitizeDisplayText(unknownType)}. Update Remote to view this content.
                </Text>
              </View>
            );
          }
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 12,
  },
  metricRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricCard: {
    flexGrow: 1,
    flexBasis: 130,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 2,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metricDelta: {
    fontSize: 11,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 8,
  },
  kvKey: {
    fontSize: 13,
    flexShrink: 1,
  },
  kvVal: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  tableHeader: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
  },
  tableHeadCell: {
    flex: 1,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    gap: 8,
    borderTopWidth: 1,
    paddingVertical: 8,
  },
  tableCell: {
    flex: 1,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  timelineRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 4,
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 6,
  },
  timelineBody: {
    flex: 1,
    gap: 2,
  },
  timelineTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  timelineDetail: {
    fontSize: 12,
  },
  timelineTs: {
    fontSize: 11,
  },
  callout: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  calloutTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  calloutMsg: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 18,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
  },
});
