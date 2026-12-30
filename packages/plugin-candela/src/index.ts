import type { RemotePlugin } from '@divergedev/remote-core';
import { purgeCandelaQueries } from './api/queries';
import { CandelaRunSpendSlot } from './components/CandelaRunSpendSlot';
import CandelaBudgetsScreen from './screens/CandelaBudgetsScreen';
import CandelaModelsScreen from './screens/CandelaModelsScreen';
import CandelaOverviewScreen from './screens/CandelaOverviewScreen';

export * from './api/types';
export * from './api/client';
export * from './api/queries';
export * from './components/CandelaRunSpendSlot';
export * from './components/CandelaSubNav';
export { default as CandelaOverviewScreen } from './screens/CandelaOverviewScreen';
export { default as CandelaModelsScreen } from './screens/CandelaModelsScreen';
export { default as CandelaBudgetsScreen } from './screens/CandelaBudgetsScreen';

export const candelaPlugin: RemotePlugin = {
  id: 'candela',
  name: 'Candela',
  plane: 'candela',
  tabs: [
    {
      id: 'candela-spend',
      label: 'Spend',
      href: '/p/candela/overview',
      match: '/p/candela',
      order: 70,
      isVisible: ({ pairedCells, isGuidedMode }) =>
        !isGuidedMode &&
        pairedCells.some((c) => (c.plane ?? '').trim().toLowerCase() === 'candela'),
    },
  ],
  routes: [
    {
      pattern: 'overview',
      title: 'Candela Spend',
      component: CandelaOverviewScreen,
    },
    {
      pattern: 'models',
      title: 'Model Catalog',
      component: CandelaModelsScreen,
    },
    {
      pattern: 'budgets',
      title: 'Budgets & Jobs',
      component: CandelaBudgetsScreen,
    },
  ],
  slots: [
    {
      id: 'candela-run-spend',
      slot: 'run.detail.links',
      order: 20,
      component: CandelaRunSpendSlot,
    },
  ],
  onCellUnpair: async (cell) => {
    if ((cell.plane ?? '').trim().toLowerCase() !== 'candela') {
      return;
    }
    purgeCandelaQueries();
  },
};
