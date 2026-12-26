import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  sanitizeDisplayText,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
} from '@divergedev/remote-core';
import type { FilterBarBlock } from '../types';

export interface FilterBarBlockViewProps {
  block: FilterBarBlock;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}

export function FilterBarBlockView({ block, values, onChange }: FilterBarBlockViewProps) {
  const theme = useTheme();

  return (
    <View style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {block.controls.map((control) => {
        const current = values[control.key] ?? control.value ?? '';
        const label = sanitizeDisplayText(control.label);

        if (control.kind === 'search') {
          return (
            <View key={control.key} style={styles.controlGroup}>
              <Text style={[styles.label, { color: theme.textMuted }]}>{label}</Text>
              <TextInput
                {...ZERO_PHI_TEXT_INPUT_PROPS}
                value={current}
                onChangeText={(text) => onChange(control.key, text)}
                placeholder={control.placeholder ? sanitizeDisplayText(control.placeholder) : 'Filter...'}
                placeholderTextColor={theme.textMuted}
                accessibilityLabel={label}
                style={[
                  styles.searchInput,
                  {
                    backgroundColor: theme.surfaceAlt,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
              />
            </View>
          );
        }

        return (
          <View key={control.key} style={styles.controlGroup}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{label}</Text>
            <View style={styles.chipRow}>
              {control.options.map((opt) => {
                const active = current === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => onChange(control.key, opt.value)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.primary : theme.surfaceAlt,
                        borderColor: active ? theme.primary : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: active ? theme.primaryText : theme.text },
                      ]}
                    >
                      {sanitizeDisplayText(opt.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  controlGroup: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
