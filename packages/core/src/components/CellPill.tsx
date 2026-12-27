import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { regionBadgeColors, useTheme } from '../theme/tokens';
import { sanitizeDisplayText, type CellConfig, type EnvironmentTier } from '../types/cell';

export interface CellPillProps {
  cell: CellConfig | null;
  onPress: () => void;
}

export function resolveTierBadge(cell: CellConfig | null): { label: string; isProd: boolean } | null {
  if (!cell) {
    return null;
  }
  const tier: EnvironmentTier | undefined = cell.environmentTier;
  if (tier === 'prod') {
    return { label: 'PROD', isProd: true };
  }
  if (tier === 'staging') {
    return { label: 'STG', isProd: false };
  }
  if (tier === 'dev') {
    return { label: 'DEV', isProd: false };
  }
  const r = cell.cellRegion.toLowerCase();
  if (r.includes('prod') || r.includes('prd')) {
    return { label: 'PROD', isProd: true };
  }
  return null;
}

export function CellPill({ cell, onPress }: CellPillProps) {
  const theme = useTheme();
  const region = cell?.cellRegion ?? 'unpaired';
  const name = cell ? sanitizeDisplayText(cell.displayName) : 'Pair Cell';
  const label = cell ? `${region.toUpperCase()} · ${name}` : 'Pair Cell';
  const colors = regionBadgeColors(region, theme.isDark);
  const tier = resolveTierBadge(cell);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Active cell ${tier ? `${tier.label} ` : ''}${label}. Switch or pair cell.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: colors.bg,
          borderColor: tier?.isProd ? theme.warn : theme.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: colors.fg }]} />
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
      <Text style={[styles.text, { color: colors.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 260,
    flexShrink: 1,
    minHeight: 32,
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
});
