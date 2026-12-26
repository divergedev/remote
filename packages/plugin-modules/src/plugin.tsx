import React from 'react';
import {
  useSessionStore,
  type RemotePlugin,
} from '@divergedev/remote-core';
import { ModuleSlotHost } from './components/ModuleSlotHost';
import { ModuleHubScreen } from './screens/ModuleHubScreen';
import { ModuleScreen } from './screens/ModuleScreen';

export const modulesPlugin: RemotePlugin = {
  id: 'modules',
  name: 'Modules',
  plane: 'module',
  tabs: [
    {
      id: 'modules',
      label: 'Modules',
      href: '/p/modules',
      match: '/p/modules',
      matchPrefixes: ['/p/modules'],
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
      id: 'modules.run.detail.links',
      slot: 'run.detail.links',
      order: 50,
      component: ({ context }) => (
        <ModuleSlotHost
          slot="run.detail.links"
          context={{
            runId: typeof context.runId === 'string' ? context.runId : undefined,
            repoPath: typeof context.repoPath === 'string' ? context.repoPath : undefined,
            branch: typeof context.branch === 'string' ? context.branch : undefined,
            state: typeof context.state === 'string' ? context.state : undefined,
          }}
        />
      ),
    },
    {
      id: 'modules.mission.detail.links',
      slot: 'mission.detail.links',
      order: 50,
      component: ({ context }) => (
        <ModuleSlotHost
          slot="mission.detail.links"
          context={{
            missionId: typeof context.missionId === 'string' ? context.missionId : undefined,
            repoPath: typeof context.repoPath === 'string' ? context.repoPath : undefined,
            branch: typeof context.branch === 'string' ? context.branch : undefined,
          }}
        />
      ),
    },
    {
      id: 'modules.incident.detail.sections',
      slot: 'incident.detail.sections',
      order: 50,
      component: ({ context }) => (
        <ModuleSlotHost
          slot="incident.detail.sections"
          context={{
            state: typeof context.incidentId === 'string' ? context.incidentId : undefined,
          }}
        />
      ),
    },
    {
      id: 'modules.ops.sections',
      slot: 'ops.sections',
      order: 50,
      component: () => <ModuleSlotHost slot="ops.sections" />,
    },
  ],
};
