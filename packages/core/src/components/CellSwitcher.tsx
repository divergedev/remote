import React, { useEffect, useId, useRef, useState } from 'react';
import { Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { isSafeHttpUrl } from '../api/errors';
import { useSessionStore } from '../stores/session-store';
import { CellPill, resolveTierBadge } from './CellPill';
import { regionBadgeColors, useTheme } from '../theme/tokens';
import { sanitizeDisplayText, type CellConfig, type RemoteCellPeer } from '../types/cell';

export interface CellSwitcherProps {
  currentRegion: string;
  currentDisplayName?: string;
  cells: RemoteCellPeer[];
  activeCell: CellConfig | null;
  onPressPair: () => void;
}

export function filterValidStudioCells(cells: RemoteCellPeer[]): RemoteCellPeer[] {
  return cells.filter(
    (c) => c.current || (Boolean(c.studioUrl) && isSafeHttpUrl(c.studioUrl)),
  );
}

function NativeCellSwitcher({
  activeCell,
  onPressPair,
}: {
  activeCell: CellConfig | null;
  onPressPair: () => void;
}) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const switchCell = useSessionStore((s) => s.switchCell);
  const [sheetOpen, setSheetOpen] = useState(false);

  const switchableCells = pairedCells.filter(
    (c) => (c.plane ?? 'converge').trim().toLowerCase() !== 'module',
  );
  return (
    <>
      <CellPill
        cell={activeCell}
        onPress={() => {
          if (switchableCells.length > 1) {
            setSheetOpen(true);
          } else {
            onPressPair();
          }
        }}
      />
      <Modal
        visible={sheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSheetOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss cell switcher"
            onPress={() => setSheetOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <View
            role="dialog"
            aria-modal={true}
            style={[
              styles.sheet,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: theme.text }]}>Switch Cell</Text>
            <ScrollView contentContainerStyle={styles.sheetList}>
              {switchableCells.map((cell) => {
                const isActive = activeCell?.apiBaseUrl === cell.apiBaseUrl;
                const tier = resolveTierBadge(cell);
                return (
                  <Pressable
                    key={cell.logicalKey ?? cell.apiBaseUrl}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                    onPress={() => {
                      setSheetOpen(false);
                      switchCell(cell.apiBaseUrl, queryClient);
                    }}
                    style={[
                      styles.sheetItem,
                      {
                        backgroundColor: isActive ? theme.surfaceAlt : 'transparent',
                        borderColor: isActive ? theme.primary : theme.border,
                      },
                    ]}
                  >
                    <View style={styles.sheetItemCopy}>
                      <Text style={[styles.sheetItemTitle, { color: theme.text }]}>
                        {isActive ? '✓ ' : ''}
                        {sanitizeDisplayText(cell.displayName)}
                      </Text>
                      <Text style={[styles.sheetItemSub, { color: theme.textMuted }]}>
                        {(cell.plane ?? 'converge').toUpperCase()} · {cell.cellRegion.toUpperCase()}
                      </Text>
                    </View>
                    {tier ? (
                      <View
                        style={[
                          styles.tierBadge,
                          {
                            backgroundColor: tier.isProd ? theme.warnBg : theme.surfaceAlt,
                            borderColor: tier.isProd ? theme.warn : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tierText,
                            { color: tier.isProd ? theme.warnText : theme.textMuted },
                          ]}
                        >
                          {tier.label}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setSheetOpen(false);
                onPressPair();
              }}
              style={[
                styles.manageBtn,
                { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.manageBtnText, { color: theme.primary }]}>
                Manage / Pair cells
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

export function CellSwitcher({
  currentRegion,
  currentDisplayName,
  cells,
  activeCell,
  onPressPair,
}: CellSwitcherProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrapperRef = useRef<View | null>(null);
  const triggerRef = useRef<View | null>(null);

  const validCells = filterValidStudioCells(cells);
  const displayLabel = sanitizeDisplayText(
    currentDisplayName || currentRegion || activeCell?.displayName || 'single-cell',
  );
  const regionForColor = currentRegion || activeCell?.cellRegion || 'us';
  const colors = regionBadgeColors(regionForColor, theme.isDark);
  const activeTier = resolveTierBadge(activeCell);

  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        const trig = triggerRef.current as unknown as HTMLElement | null;
        trig?.focus?.();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const node = wrapperRef.current as unknown as HTMLElement | null;
      if (node && typeof node.contains === 'function' && !node.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open]);

  // On native, open a bottom-sheet cell switcher when multiple cells are paired.
  if (Platform.OS !== 'web') {
    return <NativeCellSwitcher activeCell={activeCell} onPressPair={onPressPair} />;
  }

  // On web single-cell, render a clean region badge (never "UNPAIRED" on same-origin session).
  if (validCells.length <= 1) {
    return (
      <View
        accessibilityLabel={`Region: ${displayLabel}`}
        style={[
          styles.pill,
          { backgroundColor: colors.bg, borderColor: activeTier?.isProd ? theme.warn : theme.border },
        ]}
      >
        <View style={[styles.dot, { backgroundColor: colors.fg }]} />
        {activeTier ? (
          <View
            style={[
              styles.tierBadge,
              {
                backgroundColor: activeTier.isProd ? theme.warnBg : theme.surfaceAlt,
                borderColor: activeTier.isProd ? theme.warn : theme.border,
              },
            ]}
          >
            <Text
              style={[
                styles.tierText,
                { color: activeTier.isProd ? theme.warnText : theme.textMuted },
              ]}
            >
              {activeTier.label}
            </Text>
          </View>
        ) : null}
        <Text style={[styles.text, { color: colors.fg }]} numberOfLines={1}>
          {displayLabel}
        </Text>
      </View>
    );
  }

  const webTriggerProps = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
  };

  return (
    <View ref={wrapperRef} style={styles.wrapper}>
      <Pressable
        ref={triggerRef}
        accessibilityRole="button"
        accessibilityLabel={`Region: ${displayLabel}. Switch cell.`}
        onPress={() => setOpen((prev) => !prev)}
        style={({ pressed }) => [
          styles.pill,
          {
            backgroundColor: colors.bg,
            borderColor: activeTier?.isProd ? theme.warn : theme.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
        {...(Platform.OS === 'web' ? (webTriggerProps as object) : {})}
      >
        <View style={[styles.dot, { backgroundColor: colors.fg }]} />
        {activeTier ? (
          <View
            style={[
              styles.tierBadge,
              {
                backgroundColor: activeTier.isProd ? theme.warnBg : theme.surfaceAlt,
                borderColor: activeTier.isProd ? theme.warn : theme.border,
              },
            ]}
          >
            <Text
              style={[
                styles.tierText,
                { color: activeTier.isProd ? theme.warnText : theme.textMuted },
              ]}
            >
              {activeTier.label}
            </Text>
          </View>
        ) : null}
        <Text style={[styles.text, { color: colors.fg }]} numberOfLines={1}>
          {displayLabel} {open ? '▴' : '▾'}
        </Text>
      </Pressable>

      {open ? (
        <View
          nativeID={menuId}
          accessibilityRole="menu"
          style={[
            styles.menu,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {validCells.map((cell) => {
            const label = sanitizeDisplayText(cell.displayName || cell.region);
            if (cell.current) {
              return (
                <Pressable
                  key={`cell-${cell.region}`}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: true }}
                  onPress={() => setOpen(false)}
                  style={[styles.menuItem, { backgroundColor: theme.surfaceAlt }]}
                >
                  <Text style={[styles.menuText, { color: theme.text, fontWeight: '700' }]}>
                    ✓ {label} (current)
                  </Text>
                </Pressable>
              );
            }
            return (
              <Pressable
                key={`cell-${cell.region}`}
                accessibilityRole="menuitem"
                onPress={() => {
                  setOpen(false);
                  if (isSafeHttpUrl(cell.studioUrl)) {
                    void Linking.openURL(cell.studioUrl);
                  }
                }}
                style={({ pressed }) => [
                  styles.menuItem,
                  pressed ? { backgroundColor: theme.surfaceAlt } : undefined,
                ]}
              >
                <Text style={[styles.menuText, { color: theme.primary }]}>
                  {label} ↗
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    zIndex: 40,
    flexShrink: 1,
    minWidth: 0,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 260,
    minHeight: 32,
    flexShrink: 1,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  tierBadge: {
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 1,
    flexShrink: 0,
  },
  tierText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  menu: {
    position: 'absolute',
    top: '100%',
    left: 0,
    marginTop: 6,
    minWidth: 220,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 4,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
    zIndex: 50,
  },
  menuItem: {
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  menuText: {
    fontSize: 13,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    maxHeight: '75%',
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  sheetList: {
    gap: 8,
  },
  sheetItem: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sheetItemCopy: {
    flex: 1,
    gap: 2,
  },
  sheetItemTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  sheetItemSub: {
    fontSize: 11,
    fontWeight: '600',
  },
  manageBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  manageBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
