import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@divergedev/remote-core';
import { runStateLabel, runStateTone } from '../utils/run-state';

export function RunStatePill({ state }: { state: string }) {
  const theme = useTheme();
  const colors = {
    ok: { bg: theme.okBg, fg: theme.okText },
    warn: { bg: theme.warnBg, fg: theme.warnText },
    danger: { bg: theme.dangerBg, fg: theme.dangerText },
    neutral: { bg: theme.surfaceAlt, fg: theme.text },
  }[runStateTone(state)];
  return (
    <View style={[styles.pill, { backgroundColor: colors.bg }]}>
      <Text style={{ color: colors.fg, fontSize: 11, fontWeight: '700' }}>{runStateLabel(state)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
});
