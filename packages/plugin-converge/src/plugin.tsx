import React from 'react';
import { router } from 'expo-router';
import {
  ConnectionBanner,
  SessionErrorBanner,
  resolveGuidedMode,
  useSessionStore,
  useUIStore,
  type ParsedConvergeError,
  type RemotePlugin,
} from '@divergedev/remote-core';
import { useCallerIdentity, useControlFlags, useFactorySummary } from './api/queries';
import {
  unregisterPushDeviceForCell,
  usePushNotifications,
} from './notifications/use-push-notifications';

function ConvergePushBridge() {
  usePushNotifications();
  return null;
}

export function ConvergeSessionBanner() {
  const { data: identity, refetch } = useCallerIdentity();
  const flagsRes = useControlFlags();
  const summaryRes = useFactorySummary();
  const errorsByKey = useSessionStore((s) => s.errorsByKey);
  const paused = Boolean(flagsRes?.data?.paused ?? summaryRes?.data?.controlFlags?.paused);
  const breakerOpen = Boolean(summaryRes?.data?.canaryCircuitOpen);
  const guidedPreview = useUIStore((s) => s.guidedPreview);
  const isGuided = resolveGuidedMode(identity?.capabilities, guidedPreview);

  if (paused || breakerOpen) {
    const parts: string[] = [];
    if (paused) parts.push('Factory PAUSED');
    if (breakerOpen) parts.push('Canary breaker OPEN');
    const priorityError: ParsedConvergeError = {
      kind: 'RATE_LIMITED',
      code: paused ? 'FACTORY_PAUSED' : 'BREAKER_OPEN',
      message: isGuided
        ? 'Workspace runs are currently paused by an administrator'
        : `${parts.join(' · ')} — tap Ops to inspect`,
      plane: 'converge',
      retryable: true,
      requiresStepUp: false,
      requiresPasskey: false,
    };
    const extraErrors = Object.values(errorsByKey);
    return (
      <ConnectionBanner
        error={priorityError}
        extraErrors={extraErrors}
        actionLabelOverride={isGuided ? 'Refresh' : 'Ops'}
        onAction={isGuided ? () => void refetch() : () => router.push('/(tabs)/ops' as never)}
      />
    );
  }

  return (
    <SessionErrorBanner
      plane="converge"
      sessionRefreshUrl={identity?.sessionRefreshUrl ?? ''}
      cellRegion={identity?.cellRegion ?? ''}
      onRefresh={() => refetch()}
    />
  );
}

export const convergePlugin: RemotePlugin = {
  id: 'converge',
  name: 'Converge',
  plane: 'converge',
  tabs: [
    { id: 'inbox', href: '/(tabs)/inbox', match: '/inbox', label: 'Inbox', order: 10 },
    { id: 'missions', href: '/(tabs)/missions', match: '/missions', label: 'Missions', order: 20 },
    {
      id: 'floor',
      href: '/(tabs)/floor',
      match: '/floor',
      label: 'Floor',
      order: 30,
      isVisible: (ctx) => !ctx.isGuidedMode,
    },
    {
      id: 'catalog',
      href: '/(tabs)/catalog',
      match: '/catalog',
      label: 'Catalog',
      order: 40,
      isVisible: (ctx) => !ctx.isGuidedMode,
    },
    {
      id: 'ops',
      href: '/(tabs)/ops',
      match: '/ops',
      label: 'Ops',
      order: 50,
      isVisible: (ctx) => !ctx.isGuidedMode,
    },
  ],
  deepLinkPrefixes: ['/inbox', '/missions', '/runs', '/incidents', '/floor', '/catalog', '/ops'],
  RootBridge: ConvergePushBridge,
  SessionBanner: ConvergeSessionBanner,
  onCellUnpair: async (cell) => {
    if ((cell.plane ?? 'converge').trim().toLowerCase() !== 'converge') {
      return;
    }
    await unregisterPushDeviceForCell(cell);
  },
};
