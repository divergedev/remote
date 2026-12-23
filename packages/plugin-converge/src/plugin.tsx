import React from 'react';
import { SessionErrorBanner, type RemotePlugin } from '@divergedev/remote-core';
import { NewTaskButton } from './components/NewTaskButton';
import { useCallerIdentity } from './api/queries';
import {
  unregisterPushDeviceForCell,
  usePushNotifications,
} from './notifications/use-push-notifications';

function ConvergePushBridge() {
  usePushNotifications();
  return null;
}

function ConvergeSessionBanner() {
  const { data: identity, refetch } = useCallerIdentity();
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
    { id: 'floor', href: '/(tabs)/floor', match: '/floor', label: 'Runs', order: 10 },
    { id: 'inbox', href: '/(tabs)/inbox', match: '/inbox', label: 'To review', order: 20 },
    { id: 'missions', href: '/(tabs)/missions', match: '/missions', label: 'Projects', order: 30 },
    { id: 'catalog', href: '/(tabs)/catalog', match: '/catalog', label: 'Repositories', order: 40 },
    { id: 'ops', href: '/(tabs)/ops', match: '/ops', label: 'Admin', order: 50 },
  ],
  slots: [{ id: 'converge-new-task', slot: 'header.actions', order: 10, component: NewTaskButton }],
  deepLinkPrefixes: ['/new-task', '/inbox', '/missions', '/runs', '/floor', '/catalog', '/ops'],
  RootBridge: ConvergePushBridge,
  SessionBanner: ConvergeSessionBanner,
  onCellUnpair: async (cell) => {
    if ((cell.plane ?? 'converge').trim().toLowerCase() !== 'converge') {
      return;
    }
    await unregisterPushDeviceForCell(cell);
  },
};
