// SPDX-License-Identifier: Apache-2.0
import type { CellConfig } from '../types/cell';

export const DEMO_ORG_ID = 'demo';
export const DEMO_CONVERGE_URL = 'https://demo.divergedev.invalid';
export const DEMO_MODULE_URL = 'https://demo-spend.divergedev.invalid';

export const DEMO_CONVERGE_CELL: CellConfig = {
  id: 'demo-us-prod',
  cellId: 'demo-us-prod',
  orgId: DEMO_ORG_ID,
  plane: 'converge',
  environmentTier: 'prod',
  displayName: 'Demo Workspace (Offline)',
  cellRegion: 'us',
  apiBaseUrl: DEMO_CONVERGE_URL,
  webBaseUrl: DEMO_CONVERGE_URL,
  universalLinkHost: 'demo.divergedev.invalid',
  scopes: ['openid', 'profile', 'email'],
  issuer: DEMO_CONVERGE_URL,
  mobileClientId: 'demo-offline-client',
  redirectUri: `${DEMO_CONVERGE_URL}/auth/mobile/callback`,
  logicalKey: 'demo\0converge\0demo-us-prod\0us',
};

export const DEMO_MODULE_CELL: CellConfig = {
  id: 'demo-spend',
  moduleId: 'demo-spend',
  orgId: DEMO_ORG_ID,
  plane: 'module',
  environmentTier: 'prod',
  displayName: 'LLM Spend (Demo)',
  ownerTeam: 'finops-demo',
  cellRegion: 'us',
  boundCellIds: ['demo-us-prod'],
  apiBaseUrl: DEMO_MODULE_URL,
  webBaseUrl: DEMO_CONVERGE_URL,
  universalLinkHost: 'demo.divergedev.invalid',
  scopes: ['openid', 'profile', 'email'],
  webApiPath: '/ext/demo-spend',
  issuer: DEMO_MODULE_URL,
  mobileClientId: 'demo-spend-offline-client',
  redirectUri: `${DEMO_MODULE_URL}/auth/mobile/callback`,
  allowedLinkOrigins: [],
  logicalKey: 'demo\0module\0demo-spend\0us',
};
