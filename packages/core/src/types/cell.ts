import { sha256Hex } from '../utils/sha256.ts';

export type EnvironmentTier = 'prod' | 'staging' | 'dev';
export type ModuleContextScope = 'repo_path' | 'branch';
export type OAuthResponseMode = 'query' | 'fragment';

export const EXTENDED_BIDI_CONTROL_RE =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g;

export function sanitizeDisplayText(raw: string): string {
  return raw.replace(EXTENDED_BIDI_CONTROL_RE, '');
}

export interface AuthDiscoveryDocument {
  plane?: string;
  cellId?: string;
  environmentTier?: EnvironmentTier;
  moduleId?: string;
  contractVersion?: string;
  minRemoteVersion?: string;
  supportedFeatures?: string[];
  responseMode?: OAuthResponseMode;
  ownerTeam?: string;
  supportUrl?: string;
  oidcEnabled?: boolean;
  providerName?: string;
  issuer?: string;
  issuerUrl?: string;
  mobileClientId?: string;
  cliClientId?: string;
  scopes?: string[];
  cellRegion?: string;
  displayName?: string;
  webBaseUrl?: string;
  apiBaseUrl?: string;
  redirectUri?: string;
  universalLinkHost?: string;
}

export interface RemoteCellPeer {
  region: string;
  displayName: string;
  studioUrl: string;
  current: boolean;
}

export interface CellConfig {
  id: string;
  logicalKey?: string;
  cellId?: string;
  orgId?: string;
  environmentTier?: EnvironmentTier;
  plane?: string;
  moduleId?: string;
  webApiPath?: string;
  boundCellIds?: string[];
  allowedLinkOrigins?: string[];
  contextScopes?: ModuleContextScope[];
  maxDataTier?: number;
  responseMode?: OAuthResponseMode;
  contractVersion?: string;
  minRemoteVersion?: string;
  ownerTeam?: string;
  supportUrl?: string;
  sunsetAt?: string;
  migrationMessage?: string;
  apiBaseUrl: string;
  webBaseUrl: string;
  universalLinkHost: string;
  issuer: string;
  mobileClientId: string;
  scopes: string[];
  redirectUri: string;
  cellRegion: string;
  displayName: string;
  devBypassToken?: string;
}

export function logicalKeyFor(
  cell: Pick<CellConfig, 'orgId' | 'plane' | 'cellId' | 'moduleId' | 'id' | 'apiBaseUrl' | 'cellRegion'>,
): string {
  const org = (cell.orgId ?? 'default').trim().toLowerCase() || 'default';
  const plane = (cell.plane ?? 'converge').trim().toLowerCase() || 'converge';
  const entityId = (cell.moduleId ?? cell.cellId ?? cell.id ?? cell.apiBaseUrl).trim().toLowerCase();
  const region = (cell.cellRegion ?? '').trim().toLowerCase();
  return `${org}\0${plane}\0${entityId}\0${region}`;
}

export function computeTokenKey(
  cell: Pick<
    CellConfig,
    'orgId' | 'plane' | 'cellId' | 'moduleId' | 'id' | 'apiBaseUrl' | 'cellRegion' | 'issuer' | 'mobileClientId'
  >,
): string {
  // Explicitly excludes webApiPath so Web proxy path changes never invalidate native tokens.
  const material = `${logicalKeyFor(cell)}\0${cell.apiBaseUrl}\0${cell.issuer}\0${cell.mobileClientId}`;
  return sha256Hex(material);
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAtMs: number;
  scope?: string;
}

export interface PairingPayload {
  v?: 1;
  plane?: string;
  apiUrl: string;
  webUrl?: string;
  region?: string;
  displayName?: string;
}

export interface PairingBundleCell {
  plane: string;
  apiUrl: string;
  webUrl?: string;
  region?: string;
  displayName?: string;
}

export interface PairingBundlePayload {
  v: 2;
  orgLabel?: string;
  cells: PairingBundleCell[];
}

export interface PairingV3Cell {
  cellId: string;
  plane: string;
  environmentTier?: EnvironmentTier;
  apiUrl: string;
  webUrl?: string;
  cellRegion: string;
  displayName?: string;
}

export interface PairingV3Module {
  moduleId: string;
  apiUrl: string;
  webApiPath?: string;
  cellRegion: string;
  boundCellIds?: string[];
  allowedLinkOrigins?: string[];
  contextScopes?: ModuleContextScope[];
  maxDataTier?: number;
  displayName?: string;
  ownerTeam?: string;
  supportUrl?: string;
}

export interface PairingV3BundlePayload {
  v: 3;
  orgId: string;
  orgLabel?: string;
  cells: PairingV3Cell[];
  modules?: PairingV3Module[];
}

export type ParsedPairingInput = PairingPayload | PairingBundlePayload | PairingV3BundlePayload;

export interface DiscoveredPairingBundle {
  v: 2;
  orgLabel?: string;
  cells: CellConfig[];
}

export interface DiscoveredV3Bundle {
  v: 3;
  orgId: string;
  orgLabel?: string;
  cells: CellConfig[];
  modules: CellConfig[];
}

export type AnyDiscoveredBundle = DiscoveredPairingBundle | DiscoveredV3Bundle;

export interface OrgPolicy {
  disableClipboard?: boolean;
  disableExternalLinks?: boolean;
  lockOrgConfig?: boolean;
  requireBiometricUnlock?: boolean;
  requireFipsNativeCrypto?: boolean;
  allowedModuleOrigins?: string[];
  maxContextScopes?: ModuleContextScope[];
  maxDataTier?: number;
}
