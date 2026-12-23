import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { useTheme } from '@divergedev/remote-core';
import { WorkOrderForm } from '../components/WorkOrderForm';

export default function NewTaskScreen() {
  const theme = useTheme();
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
        New task
      </Text>
      <Text style={{ color: theme.textMuted, fontSize: 14 }}>
        An agent makes the change in the repository and opens it for your review.
      </Text>
      <WorkOrderForm />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, maxWidth: 760, width: '100%', alignSelf: 'center' },
  heading: { fontSize: 22, fontWeight: '700' },
});
