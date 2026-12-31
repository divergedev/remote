import type { ComponentType } from 'react';
import type { CellConfig } from '../types/cell';

export type PluginSlotId =
  | 'header.actions'
  | 'inbox.sections'
  | 'mission.detail.links'
  | 'run.detail.links'
  | 'incident.detail.sections'
  | 'ops.sections';

export interface IncidentDetailSectionsContext {
  incidentId: string;
}

export interface WorkspaceCapabilities {
  canCreateMission?: boolean;
  canChat?: boolean;
  canSubmitTask?: boolean;
  canSteerTask?: boolean;
  canApprovePlan?: boolean;
  canMergeChange?: boolean;
  canFleetRollout?: boolean;
  canWriteFlags?: boolean;
  canResetCanary?: boolean;
  canVerifyAudit?: boolean;
  canProposeRule?: boolean;
}

/**
 * Returns true when an authenticated caller has loaded capabilities and holds
 * none of the operator or engineering execution permissions. Returns false
 * while capabilities are unknown (null/undefined) to preserve default views.
 */
export function isGuidedWorkspace(
  capabilities?: WorkspaceCapabilities | null,
): boolean {
  if (!capabilities) {
    return false;
  }
  return !(
    Boolean(capabilities.canSubmitTask) ||
    Boolean(capabilities.canMergeChange) ||
    Boolean(capabilities.canFleetRollout) ||
    Boolean(capabilities.canWriteFlags) ||
    Boolean(capabilities.canResetCanary) ||
    Boolean(capabilities.canVerifyAudit) ||
    Boolean(capabilities.canProposeRule)
  );
}

/**
 * Resolves effective Guided Mode by OR-ing capability-enforced Guided Mode
 * with an optional in-memory operator preview toggle. Capability-guided
 * callers can never exit Guided Mode via preview state.
 */
export function resolveGuidedMode(
  capabilities?: WorkspaceCapabilities | null,
  guidedPreview?: boolean,
): boolean {
  return isGuidedWorkspace(capabilities) || Boolean(guidedPreview);
}

export interface PluginVisibilityContext {
  activeCell: CellConfig | null;
  pairedCells: CellConfig[];
  isWeb: boolean;
  capabilities?: WorkspaceCapabilities | null;
  isGuidedMode?: boolean;
}

export interface PluginTab {
  id: string;
  label: string;
  href: string;
  match: string;
  matchPrefixes?: string[];
  order: number;
  isVisible?: (ctx: PluginVisibilityContext) => boolean;
}

export interface PluginRouteProps {
  pluginId: string;
  path: string;
  params: Record<string, string>;
}

export interface PluginRoute {
  /** Relative pattern under /p/<pluginId>/, e.g. "items/:id" or "overview". */
  pattern: string;
  title?: string;
  component: ComponentType<PluginRouteProps>;
}

export interface PluginSlotProps<TContext = Record<string, unknown>> {
  context: TContext;
}

export interface PluginSlotEntry {
  id: string;
  slot: PluginSlotId;
  order: number;
  component: ComponentType<PluginSlotProps>;
}

export interface RemotePlugin {
  id: string;
  name: string;
  plane?: string;
  tabs?: PluginTab[];
  routes?: PluginRoute[];
  slots?: PluginSlotEntry[];
  deepLinkPrefixes?: string[];
  RootBridge?: ComponentType;
  SessionBanner?: ComponentType;
  onCellUnpair?: (cell: CellConfig) => Promise<void>;
}

export interface MatchedPluginRoute {
  plugin: RemotePlugin;
  route: PluginRoute;
  params: Record<string, string>;
  path: string;
}

export interface ResolvedPluginTab extends PluginTab {
  pluginId: string;
}

export interface RemoteAppConfig {
  appName: string;
  plugins: RemotePlugin[];
}
