import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useTheme } from '@divergedev/remote-core';
import { useCallerIdentity } from '../api/queries';

export function NewTaskButton() {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const { data: identity } = useCallerIdentity();
  if (!identity?.capabilities?.canSubmitTask || pathname === '/new-task') {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New task"
      onPress={() => router.push('/(tabs)/new-task' as never)}
      style={[styles.btn, { backgroundColor: theme.primary }]}
    >
      <Text style={{ color: theme.primaryText, fontSize: 13, fontWeight: '700' }}>New task</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6, minHeight: 36, justifyContent: 'center' },
});
