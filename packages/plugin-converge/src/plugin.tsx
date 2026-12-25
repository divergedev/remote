import React from 'react';
import { SessionErrorBanner, type RemotePlugin } from '@divergedev/remote-core';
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
    { id: 'inbox', href: '/(tabs)/inbox', match: '/inbox', label: 'Inbox', order: 10 },
    { id: 'missions', href: '/(tabs)/missions', match: '/missions', label: 'Missions', order: 20 },
    { id: 'floor', href: '/(tabs)/floor', match: '/floor', label: 'Floor', order: 30 },
    { id: 'catalog', href: '/(tabs)/catalog', match: '/catalog', label: 'Catalog', order: 40 },
    { id: 'ops', href: '/(tabs)/ops', match: '/ops', label: 'Ops', order: 50 },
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
