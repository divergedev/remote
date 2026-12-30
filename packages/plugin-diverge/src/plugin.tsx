import type { RemotePlugin } from '@divergedev/remote-core';
import { DivergeIncidentSection } from './components/DivergeIncidentSection';
import { DivergeInboxSection } from './components/DivergeInboxSection';
import { DivergeRunLinkSlot } from './components/DivergeRunLinkSlot';
import DivergeEnvDetailScreen from './screens/DivergeEnvDetailScreen';
import DivergeGroupDetailScreen from './screens/DivergeGroupDetailScreen';
import DivergeHubScreen from './screens/DivergeHubScreen';
import DivergeTaskDetailScreen from './screens/DivergeTaskDetailScreen';

export const divergePlugin: RemotePlugin = {
  id: 'diverge',
  name: 'Diverge',
  plane: 'diverge',
  tabs: [
    {
      id: 'diverge',
      label: 'Diverge',
      href: '/p/diverge/hub',
      match: '/p/diverge',
      order: 60,
      isVisible: ({ pairedCells, isGuidedMode }) =>
        !isGuidedMode &&
        pairedCells.some((c) => (c.plane ?? 'converge').trim().toLowerCase() === 'diverge'),
    },
  ],
  routes: [
    {
      pattern: 'hub',
      title: 'Diverge',
      component: DivergeHubScreen,
    },
    {
      pattern: 'envs/:namespace/:name',
      title: 'Environment',
      component: DivergeEnvDetailScreen,
    },
    {
      pattern: 'groups/:namespace/:name',
      title: 'PreviewGroup',
      component: DivergeGroupDetailScreen,
    },
    {
      pattern: 'tasks/:namespace/:name',
      title: 'AgentTask',
      component: DivergeTaskDetailScreen,
    },
  ],
  slots: [
    {
      id: 'diverge-inbox-section',
      slot: 'inbox.sections',
      order: 10,
      component: DivergeInboxSection,
    },
    {
      id: 'diverge-incident-section',
      slot: 'incident.detail.sections',
      order: 10,
      component: DivergeIncidentSection,
    },
    {
      id: 'diverge-run-links',
      slot: 'run.detail.links',
      order: 10,
      component: DivergeRunLinkSlot,
    },
    {
      id: 'diverge-mission-links',
      slot: 'mission.detail.links',
      order: 10,
      component: DivergeRunLinkSlot,
    },
  ],
};
