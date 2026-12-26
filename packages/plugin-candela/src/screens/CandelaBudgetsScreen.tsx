import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SessionErrorBanner, useTheme, type PluginRouteProps } from '@divergedev/remote-core';
import { toFiniteNumber } from '../api/client';
import {
  useCandelaCell,
  useCandelaJobLeaderboard,
  useCandelaMyBudget,
  useCandelaProjects,
} from '../api/queries';
import { CandelaSubNav, CandelaUnpairedState } from '../components/CandelaSubNav';

function fmtUsd(value: number): string {
  return `$${Number.isFinite(value) ? value.toFixed(2) : '0.00'}`;
}

export default function CandelaBudgetsScreen(_props: Partial<PluginRouteProps>) {
  const theme = useTheme();
  const cell = useCandelaCell();
  const budgetQ = useCandelaMyBudget();
  const projectsQ = useCandelaProjects();
  const leaderboardQ = useCandelaJobLeaderboard(24, 20);

  if (!cell) {
    return <CandelaUnpairedState />;
  }

  const budget = budgetQ.data;
  const totalRemainingUsd = toFiniteNumber(budget?.totalRemainingUsd);
  const budgetRemainingUsd = toFiniteNumber(budget?.budgetRemainingUsd);
  const grantsRemainingUsd = toFiniteNumber(budget?.grantsRemainingUsd);
  const grants = budget?.activeGrants ?? [];
  const projects = projectsQ.data?.projects ?? [];
  const jobs = leaderboardQ.data?.jobs ?? [];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.container}
    >
      <SessionErrorBanner plane="candela" />

      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Budgets & Jobs</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Personal balance, projects, and top job spenders on {cell.displayName}
        </Text>
      </View>

      <CandelaSubNav active="budgets" />

      {budgetQ.isError ? (
        <View style={[styles.card, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
          <Text style={[styles.meta, { color: theme.dangerText }]}>
            Failed to load budget:{' '}
            {budgetQ.error instanceof Error ? budgetQ.error.message : String(budgetQ.error)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading budget"
            onPress={() => void budgetQ.refetch()}
            style={[styles.retryBtn, { borderColor: theme.danger }]}
          >
            <Text style={[styles.retryText, { color: theme.dangerText }]}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.kpiGrid}>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Total Remaining</Text>
          <Text style={[styles.kpiValue, { color: theme.ok }]}>{fmtUsd(totalRemainingUsd)}</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Budget Remaining</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>{fmtUsd(budgetRemainingUsd)}</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Grants Remaining</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>{fmtUsd(grantsRemainingUsd)}</Text>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Active Grants</Text>
        {budgetQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
        {!budgetQ.isLoading && grants.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No active grants.</Text>
        ) : null}
        {grants.map((grant) => {
          const remaining = Math.max(
            0,
            toFiniteNumber(grant.amountUsd) - toFiniteNumber(grant.spentUsd),
          );
          return (
            <View key={grant.id} style={styles.listRow}>
              <View style={styles.listLeft}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>
                  {grant.reason || grant.id}
                </Text>
                {grant.expiresAt ? (
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    Expires: {grant.expiresAt}
                  </Text>
                ) : null}
              </View>
              <Text style={[styles.rowValue, { color: theme.text }]}>{fmtUsd(remaining)}</Text>
            </View>
          );
        })}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Projects</Text>
        {projectsQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
        {!projectsQ.isLoading && projects.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No projects found.</Text>
        ) : null}
        {projects.map((project) => (
          <View key={project.id} style={styles.listRow}>
            <View style={styles.listLeft}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>
                {project.name || project.id}
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {project.description || project.id}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Top Job Spenders</Text>
        {leaderboardQ.isLoading ? <ActivityIndicator color={theme.primary} /> : null}
        {!leaderboardQ.isLoading && jobs.length === 0 ? (
          <Text style={[styles.meta, { color: theme.textMuted }]}>No job spenders recorded.</Text>
        ) : null}
        {jobs.map((job) => (
          <View key={job.jobId} style={styles.listRow}>
            <View style={styles.listLeft}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>{job.jobId}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {Math.round(toFiniteNumber(job.callCount))} calls ·{' '}
                {Math.round(toFiniteNumber(job.totalTokens))} tokens
                {job.topModel ? ` · ${job.topModel}` : ''}
              </Text>
            </View>
            <Text style={[styles.rowValue, { color: theme.text }]}>
              {fmtUsd(toFiniteNumber(job.costUsd))}
            </Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
  },
  header: {
    gap: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 13,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    flexGrow: 1,
    minWidth: 140,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  listLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  rowValue: {
    fontSize: 13,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
