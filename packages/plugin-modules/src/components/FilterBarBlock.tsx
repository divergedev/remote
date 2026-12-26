import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  sanitizeDisplayText,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
} from '@divergedev/remote-core';
import type { FilterBarBlock } from '../types';

export interface FilterBarBlockViewProps {
  block: FilterBarBlock;
  values: Record<string, string>;
  onChange: (name: string, value: string, immediate?: boolean) => void;
  onSubmit: (submitScreenId: string) => void;
}

export function FilterBarBlockView({
  block,
  values,
  onChange,
  onSubmit,
}: FilterBarBlockViewProps) {
  const theme = useTheme();
  const hasTextControl = block.controls.some((c) => c.type === 'text');

  return (
    <View style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {block.controls.slice(0, 4).map((control) => {
        const current = values[control.name] ?? control.value ?? '';
        const label = sanitizeDisplayText(control.label);

        if (control.type === 'text') {
          return (
            <View key={control.name} style={styles.textRow}>
              <TextInput
                {...ZERO_PHI_TEXT_INPUT_PROPS}
                value={current}
                maxLength={128}
                onChangeText={(text) => onChange(control.name, text, false)}
                onSubmitEditing={() => onSubmit(block.submitScreenId)}
                placeholder={control.placeholder ? sanitizeDisplayText(control.placeholder) : label}
                placeholderTextColor={theme.textMuted}
                accessibilityLabel={label}
                returnKeyType="search"
                style={[
                  styles.searchInput,
                  {
                    backgroundColor: theme.surfaceAlt,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
              />
              {hasTextControl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Apply ${label}`}
                  onPress={() => onSubmit(block.submitScreenId)}
                  style={[styles.applyBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
                >
                  <Text style={[styles.applyText, { color: theme.primaryText }]}>Apply</Text>
                </Pressable>
              ) : null}
            </View>
          );
        }

        return (
          <View key={control.name} style={styles.controlGroup}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{label}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
              style={styles.chipScroll}
            >
              {control.options.map((opt) => {
                const active = current === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => onChange(control.name, opt.value, true)}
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
                      numberOfLines={1}
                    >
                      {sanitizeDisplayText(opt.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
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
    padding: 10,
    gap: 8,
  },
  controlGroup: {
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
  },
  textRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 40,
    fontSize: 14,
  },
  applyBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
  },
  applyText: {
    fontSize: 13,
    fontWeight: '700',
  },
  chipScroll: {
    maxHeight: 44,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
