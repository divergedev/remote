import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '@divergedev/remote-core';

export type CandelaSubTab = 'overview' | 'models' | 'budgets';

const SUB_TABS: { id: CandelaSubTab; label: string; href: string }[] = [
  { id: 'overview', label: 'Overview', href: '/p/candela/overview' },
  { id: 'models', label: 'Models', href: '/p/candela/models' },
  { id: 'budgets', label: 'Budgets', href: '/p/candela/budgets' },
];

export function CandelaSubNav({ active }: { active: CandelaSubTab }) {
  const theme = useTheme();
  const router = useRouter();

  return (
    <View style={[styles.row, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      {SUB_TABS.map((tab) => {
        const selected = tab.id === active;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="button"
            accessibilityLabel={`Candela ${tab.label}`}
            accessibilityState={{ selected }}
            onPress={() => router.replace(tab.href as never)}
            style={[
              styles.pill,
              selected
                ? { backgroundColor: theme.primary }
                : { backgroundColor: theme.surfaceAlt, borderColor: theme.border, borderWidth: 1 },
            ]}
          >
            <Text
              style={[
                styles.label,
                { color: selected ? theme.primaryText : theme.text },
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CandelaUnpairedState() {
  const theme = useTheme();
  const router = useRouter();
  return (
    <View style={[styles.emptyWrap, { backgroundColor: theme.bg }]}>
      <Text style={[styles.emptyTitle, { color: theme.text }]}>No Candela Endpoint Paired</Text>
      <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
        Pair a Candela LLM gateway endpoint to inspect metadata-only spend, cache hit ratios, model
        catalog pricing, and budget balances.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pair Candela Endpoint"
        onPress={() => router.push('/pair' as never)}
        style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
      >
        <Text style={[styles.primaryBtnText, { color: theme.primaryText }]}>
          Pair Candela Endpoint
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyWrap: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 420,
  },
  primaryBtn: {
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 8,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
