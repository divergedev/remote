import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  sanitizeDisplayText,
  useTheme,
  type ThemeTokens,
} from '@divergedev/remote-core';
import type { ActionItem, ModuleBlock, ModuleTone, NonMutateActionTarget } from '../types';
import { ChartBlockView } from './ChartBlock';
import { FilterBarBlockView } from './FilterBarBlock';

export interface BlockRendererProps {
  blocks: ModuleBlock[];
  filterValues?: Record<string, string>;
  onFilterChange?: (name: string, value: string, immediate?: boolean) => void;
  onFilterSubmit?: (submitScreenId: string) => void;
  onAction?: (action: ActionItem) => void;
  disableExternalLinks?: boolean;
  disableClipboard?: boolean;
}

function toneColors(tone: ModuleTone | undefined, theme: ThemeTokens): { bg: string; fg: string; border: string } {
  switch (tone) {
    case 'good':
      return { bg: theme.okBg, fg: theme.okText, border: theme.ok };
    case 'warn':
      return { bg: theme.warnBg, fg: theme.warnText, border: theme.warn };
    case 'danger':
      return { bg: theme.dangerBg, fg: theme.dangerText, border: theme.danger };
    default:
      return { bg: theme.surfaceAlt, fg: theme.text, border: theme.border };
  }
}

function tryCopyText(value: string): void {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(value).catch(() => undefined);
  }
}

function toActionItem(id: string, title: string, target: NonMutateActionTarget): ActionItem {
  return { id, label: title, target };
}

export function BlockRenderer({
  blocks,
  filterValues = {},
  onFilterChange,
  onFilterSubmit,
  onAction,
  disableExternalLinks = false,
  disableClipboard = false,
}: BlockRendererProps) {
  const theme = useTheme();

  return (
    <View style={styles.root}>
      {blocks.slice(0, 20).map((block, index) => {
        const key = `${block.id ?? block.type}-${index}`;
        switch (block.type) {
          case 'alert': {
            const tc = toneColors(block.tone, theme);
            return (
              <View
                key={key}
                style={[styles.callout, { backgroundColor: tc.bg, borderColor: tc.border }]}
              >
                <Text style={[styles.calloutTitle, { color: tc.fg }]}>
                  {sanitizeDisplayText(block.title)}
                </Text>
                <Text style={[styles.calloutMsg, { color: tc.fg }]}>
                  {sanitizeDisplayText(block.body)}
                </Text>
              </View>
            );
          }

          case 'metrics':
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

          case 'chart':
            return <ChartBlockView key={key} block={block} />;

          case 'filter_bar':
            return (
              <FilterBarBlockView
                key={key}
                block={block}
                values={filterValues}
                onChange={(name, value, immediate) => onFilterChange?.(name, value, immediate)}
                onSubmit={(submitScreenId) => onFilterSubmit?.(submitScreenId)}
              />
            );

          case 'kv_list':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.heading ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.heading)}
                  </Text>
                ) : null}
                {block.pairs.slice(0, 20).map((item, idx) => {
                  const tc = toneColors(item.tone, theme);
                  const cleanVal = sanitizeDisplayText(item.value);
                  return (
                    <View
                      key={`${item.key}-${idx}`}
                      style={[styles.kvRow, idx > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
                    >
                      <Text style={[styles.kvKey, { color: theme.textMuted }]}>
                        {sanitizeDisplayText(item.key)}
                      </Text>
                      <View style={styles.kvRight}>
                        <Text style={[styles.kvVal, { color: item.tone ? tc.fg : theme.text }]}>
                          {cleanVal}
                        </Text>
                        {item.copyable && !disableClipboard ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Copy ${sanitizeDisplayText(item.key)}`}
                            onPress={() => tryCopyText(cleanVal)}
                            style={[styles.copyChip, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                          >
                            <Text style={[styles.copyChipText, { color: theme.primary }]}>Copy</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            );

          case 'item_list':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.heading ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.heading)}
                  </Text>
                ) : null}
                {block.rows.slice(0, 50).map((row, idx) => {
                  const tc = toneColors(row.tone, theme);
                  const blocked =
                    Boolean(row.onTap) &&
                    row.onTap!.type === 'open_link' &&
                    disableExternalLinks;
                  const canTap = Boolean(row.onTap) && !blocked && Boolean(onAction);
                  return (
                    <Pressable
                      key={row.id}
                      disabled={!canTap}
                      onPress={() =>
                        row.onTap && onAction?.(toActionItem(row.id, row.title, row.onTap))
                      }
                      style={[
                        styles.listRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                      ]}
                    >
                      <View style={styles.listRowText}>
                        <Text style={[styles.listRowTitle, { color: theme.text }]}>
                          {sanitizeDisplayText(row.title)}
                        </Text>
                        {row.subtitle ? (
                          <Text style={[styles.listRowSub, { color: theme.textMuted }]}>
                            {sanitizeDisplayText(row.subtitle)}
                          </Text>
                        ) : null}
                      </View>
                      {row.badge ? (
                        <View style={[styles.badge, { backgroundColor: tc.bg, borderColor: tc.border }]}>
                          <Text style={[styles.badgeText, { color: tc.fg }]}>
                            {sanitizeDisplayText(row.badge)}
                          </Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
                {block.truncated ? (
                  <Text style={[styles.truncText, { color: theme.textMuted }]}>
                    Showing {Math.min(50, block.rows.length)}
                    {block.totalCount ? ` of ${block.totalCount}` : ''} — Open full view ↗
                  </Text>
                ) : null}
              </View>
            );

          case 'table':
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                {block.heading ? (
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    {sanitizeDisplayText(block.heading)}
                  </Text>
                ) : null}
                <View style={styles.tableHeader}>
                  {block.columns.slice(0, 6).map((col) => (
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
                {block.rows.slice(0, 50).map((row) => (
                  <View key={row.id} style={[styles.tableRow, { borderTopColor: theme.border }]}>
                    {block.columns.slice(0, 6).map((col) => (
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
                  </View>
                ))}
                {block.truncated ? (
                  <Text style={[styles.truncText, { color: theme.textMuted }]}>
                    Showing {Math.min(50, block.rows.length)}
                    {block.totalCount ? ` of ${block.totalCount}` : ''} — Open full view ↗
                  </Text>
                ) : null}
              </View>
            );

          case 'log_snippet': {
            const text = block.lines.slice(0, 200).map(sanitizeDisplayText).join('\n');
            return (
              <View
                key={key}
                style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={styles.logHeader}>
                  {block.heading ? (
                    <Text style={[styles.cardTitle, { color: theme.text }]}>
                      {sanitizeDisplayText(block.heading)}
                    </Text>
                  ) : (
                    <View />
                  )}
                  {block.allowCopy && !disableClipboard ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Copy log snippet"
                      onPress={() => tryCopyText(text)}
                      style={[styles.copyChip, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                    >
                      <Text style={[styles.copyChipText, { color: theme.primary }]}>Copy</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={[styles.logBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
                  <Text style={[styles.logText, { color: theme.text }]}>{text}</Text>
                </View>
              </View>
            );
          }

          case 'actions':
            return (
              <View key={key} style={styles.actionBar}>
                {block.actions.slice(0, 4).map((action) => {
                  const blocked = disableExternalLinks && action.target.type === 'open_link';
                  if (blocked) {
                    return null;
                  }
                  const tone = action.tone ?? 'neutral';
                  const isPrimary = tone === 'good' || (action.target.type === 'mutate' && tone !== 'danger');
                  const bg =
                    tone === 'danger'
                      ? theme.danger
                      : isPrimary
                        ? theme.primary
                        : theme.surface;
                  const fg = tone === 'danger' || isPrimary ? theme.primaryText : theme.text;
                  return (
                    <Pressable
                      key={action.id}
                      accessibilityRole="button"
                      onPress={() => onAction?.(action)}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: bg,
                          borderColor:
                            tone === 'danger' ? theme.danger : isPrimary ? theme.primary : theme.border,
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
    flexBasis: 110,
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
    alignItems: 'center',
    gap: 12,
    paddingTop: 8,
  },
  kvKey: {
    fontSize: 13,
    flexShrink: 1,
  },
  kvRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  kvVal: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  copyChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  copyChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
  },
  listRowText: {
    flex: 1,
    gap: 2,
  },
  listRowTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  listRowSub: {
    fontSize: 12,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  truncText: {
    fontSize: 11,
    fontWeight: '600',
    paddingTop: 4,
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
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  logText: {
    fontSize: 11,
    lineHeight: 16,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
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
});
