import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { usePluginRegistry } from '../plugins/context';
import { useSessionStore } from '../stores/session-store';
import { useTheme } from '../theme/tokens';
import { sanitizeDisplayText, type CellConfig } from '../types/cell';
import { ZERO_PHI_TEXT_INPUT_PROPS } from '../utils/dlp-guard';

export interface CommandPaletteItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  keywords?: string;
  selected?: boolean;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  items?: CommandPaletteItem[];
  disabled?: boolean;
  onNavigate?: (href: string) => void;
  onSwitchCell?: (cell: CellConfig) => void;
}

function normalizePlane(plane?: string): string {
  return (plane ?? 'converge').trim().toLowerCase();
}

export function CommandPalette({
  items: explicitItems,
  disabled = false,
  onNavigate,
  onSwitchCell,
}: CommandPaletteProps) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const registry = usePluginRegistry();

  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const switchCell = useSessionStore((s) => s.switchCell);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<TextInput | null>(null);

  const items = useMemo<CommandPaletteItem[]>(() => {
    if (explicitItems) {
      return explicitItems;
    }
    const out: CommandPaletteItem[] = [];
    const seenHrefs = new Set<string>();

    const navigate = (href: string) => {
      onNavigate?.(href);
    };

    const tabs = registry.getTabs({
      activeCell,
      pairedCells,
      isWeb: Platform.OS === 'web',
    });

    for (const tab of tabs) {
      if (seenHrefs.has(tab.href)) {
        continue;
      }
      seenHrefs.add(tab.href);
      out.push({
        id: `tab:${tab.pluginId}:${tab.id}`,
        group: 'Navigation',
        label: tab.label,
        subtitle: tab.href,
        keywords: `${tab.pluginId} ${tab.id} ${tab.href}`,
        onSelect: () => navigate(tab.href),
      });
    }

    for (const plugin of registry.getPlugins()) {
      const plane = normalizePlane(plugin.plane);
      if (
        plugin.plane &&
        plane !== 'converge' &&
        !pairedCells.some((c) => normalizePlane(c.plane) === plane)
      ) {
        continue;
      }
      for (const route of plugin.routes ?? []) {
        if (route.pattern.includes(':')) {
          continue;
        }
        const href = `/p/${plugin.id}/${route.pattern}`;
        if (seenHrefs.has(href)) {
          continue;
        }
        seenHrefs.add(href);
        out.push({
          id: `route:${plugin.id}:${route.pattern}`,
          group: 'Navigation',
          label: route.title || `${plugin.name} ${route.pattern}`,
          subtitle: href,
          keywords: `${plugin.id} ${plugin.name} ${route.pattern} ${href}`,
          onSelect: () => navigate(href),
        });
      }
    }

    if (!seenHrefs.has('/pair')) {
      out.push({
        id: 'route:core:pair',
        group: 'Navigation',
        label: 'Cells & Pairing',
        subtitle: '/pair',
        keywords: 'pair cells connect endpoint',
        onSelect: () => navigate('/pair'),
      });
    }

    for (const cell of pairedCells) {
      const isCurrent = activeCell?.apiBaseUrl === cell.apiBaseUrl;
      const cellName = cell.displayName || cell.cellRegion || cell.apiBaseUrl;
      const plane = normalizePlane(cell.plane);
      out.push({
        id: `cell:${cell.apiBaseUrl}`,
        group: 'Cells',
        label: `Switch to ${cellName}`,
        subtitle: `${plane} · ${cell.cellRegion}${isCurrent ? ' (current)' : ''}`,
        keywords: `${plane} ${cell.cellRegion} ${cell.displayName} ${cell.apiBaseUrl}`,
        selected: isCurrent,
        onSelect: () => {
          if (onSwitchCell) {
            onSwitchCell(cell);
            return;
          }
          switchCell(cell.apiBaseUrl, queryClient);
        },
      });
    }

    return out;
  }, [activeCell, explicitItems, onNavigate, onSwitchCell, pairedCells, queryClient, registry, switchCell]);
  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return items;
    }
    return items.filter((item) => {
      const hay = `${item.label} ${item.subtitle ?? ''} ${item.group} ${item.keywords ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  const closePalette = useCallback(() => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
  }, []);

  const executeItem = useCallback(
    (item: CommandPaletteItem | undefined) => {
      if (!item) {
        return;
      }
      closePalette();
      item.onSelect();
    },
    [closePalette],
  );

  useEffect(() => {
    if (disabled && open) {
      closePalette();
    }
  }, [closePalette, disabled, open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (activeIndex >= filteredItems.length) {
      setActiveIndex(Math.max(0, filteredItems.length - 1));
    }
  }, [activeIndex, filteredItems.length]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return;
    }
    const doc = document;
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'k') {
        if (disabled) {
          return;
        }
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (!next) {
            setQuery('');
            setActiveIndex(0);
          }
          return next;
        });
        return;
      }

      if (!open) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredItems.length > 0) {
          setActiveIndex((prev) => (prev + 1) % filteredItems.length);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredItems.length > 0) {
          setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeItem(filteredItems[activeIndex]);
      }
    };

    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, closePalette, disabled, executeItem, filteredItems, open]);

  useEffect(() => {
    if (open && Platform.OS === 'web') {
      const id = setTimeout(() => {
        inputRef.current?.focus?.();
      }, 0);
      return () => clearTimeout(id);
    }
  }, [open]);

  if (Platform.OS !== 'web' || !open) {
    return null;
  }

  return (
    <Modal
      visible={open}
      transparent
      animationType="none"
      accessibilityLabel="Command palette"
      onRequestClose={closePalette}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss command palette"
          onPress={closePalette}
          style={StyleSheet.absoluteFill}
        />
        <View
          role="dialog"
          aria-modal={true}
          accessibilityLabel="Command palette"
          style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <View style={[styles.searchRow, { borderBottomColor: theme.border }]}>
            <TextInput
              {...ZERO_PHI_TEXT_INPUT_PROPS}
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              placeholder="Jump to a screen or switch cell..."
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Search commands"
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  backgroundColor: theme.surfaceAlt,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close command palette"
              onPress={closePalette}
              style={[styles.closeBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.closeText, { color: theme.textMuted }]}>Esc</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {filteredItems.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No matching commands.
              </Text>
            ) : (
              filteredItems.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: isActive }}
                    onPress={() => executeItem(item)}
                    style={[
                      styles.item,
                      {
                        backgroundColor: isActive ? theme.surfaceAlt : 'transparent',
                        borderColor: isActive ? theme.primary : 'transparent',
                      },
                    ]}
                  >
                    <View style={styles.itemLeft}>
                      <Text style={[styles.itemLabel, { color: theme.text }]}>
                        {sanitizeDisplayText(item.label)}
                      </Text>
                      {item.subtitle ? (
                        <Text style={[styles.itemSub, { color: theme.textMuted }]} numberOfLines={1}>
                          {sanitizeDisplayText(item.subtitle)}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={[styles.groupBadge, { color: theme.textMuted }]}>
                      {sanitizeDisplayText(item.group)}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: 80,
    paddingHorizontal: 16,
  },
  dialog: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '70%',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderBottomWidth: 1,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  closeBtn: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  closeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  list: {
    maxHeight: 360,
  },
  listContent: {
    padding: 8,
    gap: 4,
  },
  empty: {
    padding: 16,
    textAlign: 'center',
    fontSize: 13,
  },
  item: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  itemLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    fontSize: 12,
  },
  groupBadge: {
    fontSize: 11,
    fontWeight: '600',
  },
});
