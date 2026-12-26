import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';

export interface QuickSteerPreset {
  id: string;
  label: string;
  instructions: string;
}

export const QUICK_STEER_PRESETS: readonly QuickSteerPreset[] = [
  {
    id: 'fix-lint',
    label: 'Fix lint & format',
    instructions: 'Fix all lint, formatting, and static analysis failures without expanding scope.',
  },
  {
    id: 'tighten-tests',
    label: 'Tighten tests only',
    instructions: 'Focus strictly on fixing failing tests and adding targeted regression coverage.',
  },
  {
    id: 'minimal-diff',
    label: 'Keep diff minimal',
    instructions: 'Minimize diff size and revert any unrelated refactors or formatting churn.',
  },
  {
    id: 'rebase-main',
    label: 'Rebase on main',
    instructions: 'Rebase cleanly onto the latest target branch head and re-run verification.',
  },
] as const;

export interface QuickSteerChipsProps {
  canSteer: boolean;
  busy?: boolean;
  disabledHint?: string;
  onSteer: (instructions: string, label: string) => Promise<void> | void;
}

export function QuickSteerChips({
  canSteer,
  busy = false,
  disabledHint,
  onSteer,
}: QuickSteerChipsProps) {
  const theme = useTheme();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const disabled = !canSteer || busy || activeId !== null;

  const handlePress = async (preset: QuickSteerPreset) => {
    if (disabled) {
      return;
    }
    setActiveId(preset.id);
    setFeedback(null);
    try {
      await onSteer(preset.instructions, preset.label);
      setFeedback({ kind: 'ok', text: `Steer queued: ${preset.label}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'err', text: message || 'Quick steer failed.' });
    } finally {
      setActiveId(null);
    }
  };

  return (
    <View style={styles.container} testID="quick-steer-chips">
      <Text style={[styles.heading, { color: theme.textMuted }]}>Quick Steer</Text>
      <View style={styles.row}>
        {QUICK_STEER_PRESETS.map((preset) => (
          <Pressable
            key={preset.id}
            accessibilityRole="button"
            accessibilityLabel={`Quick steer: ${preset.label}`}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => void handlePress(preset)}
            style={[
              styles.chip,
              {
                borderColor: theme.border,
                backgroundColor: theme.surfaceAlt,
                opacity: disabled ? 0.5 : 1,
              },
            ]}
          >
            <Text style={[styles.chipText, { color: theme.text }]}>
              {activeId === preset.id ? `Sending: ${preset.label}…` : preset.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {!canSteer && disabledHint ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{disabledHint}</Text>
      ) : null}
      {feedback ? (
        <Text
          accessibilityRole={feedback.kind === 'err' ? 'alert' : undefined}
          accessibilityLiveRegion={feedback.kind === 'err' ? 'assertive' : 'polite'}
          style={[
            styles.hint,
            { color: feedback.kind === 'ok' ? theme.okText : theme.warnText },
          ]}
        >
          {feedback.text}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 6,
    marginTop: 4,
  },
  heading: {
    fontSize: 12,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  hint: {
    fontSize: 12,
  },
});
