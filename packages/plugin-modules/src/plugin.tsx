import React from 'react';
import {
  useSessionStore,
  type RemotePlugin,
} from '@divergedev/remote-core';
import { ModuleSlotHost } from './components/ModuleSlotHost';
import { ModuleHubScreen } from './screens/ModuleHubScreen';
import { ModuleScreen } from './screens/ModuleScreen';
import type { SlotRunState } from './types';

const VALID_STATES = new Set<string>([
  'queued',
  'running',
  'waiting_human',
  'paused',
  'failed',
  'succeeded',
]);

function toSlotState(raw: unknown): SlotRunState | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase();
  return VALID_STATES.has(lower) ? (lower as SlotRunState) : undefined;
}

export const modulesPlugin: RemotePlugin = {
  id: 'ext',
  name: 'Modules',
  plane: 'module',
  tabs: [
    {
      id: 'modules',
      label: 'Modules',
      href: '/p/ext',
      match: '/p/ext',
      matchPrefixes: ['/p/ext'],
      order: 45,
      isVisible: (ctx) => {
        if (!ctx.activeCell) {
          return false;
        }
        const mods = useSessionStore.getState().getModulesForActiveCell();
        return mods.length > 0;
      },
    },
  ],
  routes: [
    {
      pattern: '',
      title: 'Modules',
      component: ModuleHubScreen,
    },
    {
      pattern: 'hub',
      title: 'Modules',
      component: ModuleHubScreen,
    },
    {
      pattern: ':moduleId/:screenId',
      title: 'Module',
      component: ModuleScreen,
    },
  ],
  slots: [
    {
      id: 'ext.inbox.sections',
      slot: 'inbox.sections',
      order: 50,
      component: () => <ModuleSlotHost slot="inbox_sections" />,
    },
    {
      id: 'ext.run.detail.links',
      slot: 'run.detail.links',
      order: 50,
      component: ({ context }) => (
        <ModuleSlotHost
          slot="run_detail_links"
          context={{
            runId: typeof context.runId === 'string' ? context.runId : undefined,
            repoPath: typeof context.repoPath === 'string' ? context.repoPath : undefined,
            branch: typeof context.branch === 'string' ? context.branch : undefined,
            state: toSlotState(context.state),
          }}
        />
      ),
    },
    {
      id: 'ext.mission.detail.links',
      slot: 'mission.detail.links',
      order: 50,
      component: ({ context }) => (
        <ModuleSlotHost
          slot="mission_detail_links"
          context={{
            missionId: typeof context.missionId === 'string' ? context.missionId : undefined,
            repoPath: typeof context.repoPath === 'string' ? context.repoPath : undefined,
            branch: typeof context.branch === 'string' ? context.branch : undefined,
          }}
        />
      ),
    },
    {
      id: 'ext.ops.sections',
      slot: 'ops.sections',
      order: 50,
      component: () => <ModuleSlotHost slot="ops_sections" />,
    },
  ],
};
