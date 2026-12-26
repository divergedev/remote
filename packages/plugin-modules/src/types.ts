export type ModuleTone = 'neutral' | 'ok' | 'warn' | 'danger';
export type ModulePlatform = 'ios' | 'android' | 'web';
export type ModuleRiskClass = 'operate' | 'emergency_stop';

export type ModuleErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VIEW_STALE'
  | 'CONFIRM_MISMATCH'
  | 'FRESH_AUTH_REQUIRED'
  | 'PASSKEY_REQUIRED'
  | 'VALIDATION_ERROR'
  | 'UPGRADE_REQUIRED'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface ClientInfo {
  remoteVersion: string;
  platform: ModulePlatform;
  blockTypes?: string[];
}

export interface ManifestTab {
  id: string;
  label: string;
  screenId: string;
}

export interface ManifestResponse {
  moduleId: string;
  displayName: string;
  description?: string;
  contractVersion: 'remote.module.v1alpha1';
  cellRegion: string;
  ownerTeam: string;
  supportUrl?: string;
  sunsetAt?: string;
  migrationMessage?: string;
  tab?: ManifestTab;
  slots?: string[];
  allowedLinkOrigins?: string[];
}

export interface SlotContext {
  cellRegion: string;
  runId?: string;
  missionId?: string;
  repoPath?: string;
  branch?: string;
  state?: string;
}

export interface FilterOption {
  label: string;
  value: string;
}

export interface SegmentedFilterControl {
  kind: 'segmented';
  key: string;
  label: string;
  value?: string;
  options: FilterOption[];
}

export interface SelectFilterControl {
  kind: 'select';
  key: string;
  label: string;
  value?: string;
  options: FilterOption[];
}

export interface SearchFilterControl {
  kind: 'search';
  key: string;
  label: string;
  value?: string;
  placeholder?: string;
}

export type FilterControl =
  | SegmentedFilterControl
  | SelectFilterControl
  | SearchFilterControl;

export interface ActionParameter {
  key: string;
  label: string;
  inputType: 'number' | 'text' | 'select';
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  options?: FilterOption[];
}

export interface OpenScreenActionTarget {
  kind: 'open_screen';
  label: string;
  screenId: string;
  params?: Record<string, string>;
}

export interface OpenCoreActionTarget {
  kind: 'open_core';
  label: string;
  target: 'run' | 'mission' | 'incident';
  id: string;
}

export interface OpenExternalActionTarget {
  kind: 'open_external';
  label: string;
  url: string;
}

export interface MutateActionTarget {
  kind: 'mutate';
  label: string;
  actionId: string;
  tone?: ModuleTone;
  riskClass?: ModuleRiskClass;
  params?: Record<string, string>;
  inputs?: ActionParameter[];
  confirmTitle: string;
  confirmSummary: string;
  requireReason?: boolean;
  requirePasskeyAmr?: boolean;
  maxAgeMinutes?: number;
}

export type ActionTarget =
  | OpenScreenActionTarget
  | OpenCoreActionTarget
  | OpenExternalActionTarget
  | MutateActionTarget;

export interface MetricItem {
  label: string;
  value: string;
  delta?: string;
  tone?: ModuleTone;
}

export interface MetricRowBlock {
  type: 'metric_row';
  items: MetricItem[];
}

export interface KeyValueItem {
  key: string;
  value: string;
  tone?: ModuleTone;
}

export interface KeyValueListBlock {
  type: 'key_value_list';
  title?: string;
  items: KeyValueItem[];
}

export interface TableColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export interface TableRow {
  id: string;
  cells: Record<string, string>;
  action?: ActionTarget;
}

export interface TableBlock {
  type: 'table';
  title?: string;
  columns: TableColumn[];
  rows: TableRow[];
}

export interface TimelineEvent {
  id: string;
  title: string;
  detail?: string;
  timestamp: string;
  tone?: ModuleTone;
}

export interface TimelineBlock {
  type: 'timeline';
  title?: string;
  events: TimelineEvent[];
}

export interface CalloutBlock {
  type: 'callout';
  tone: ModuleTone;
  title?: string;
  message: string;
}

export interface ActionBarBlock {
  type: 'action_bar';
  actions: ActionTarget[];
}

export interface EmptyStateBlock {
  type: 'empty_state';
  title: string;
  description?: string;
  action?: ActionTarget;
}

export interface ChartSeries {
  id: string;
  label: string;
  tone?: ModuleTone;
  values: number[];
}

export interface ChartBlock {
  type: 'chart';
  title?: string;
  variant: 'line' | 'bar' | 'sparkline';
  labels: string[];
  series: ChartSeries[];
  unit?: string;
}

export interface FilterBarBlock {
  type: 'filter_bar';
  controls: FilterControl[];
}

export type ModuleBlock =
  | MetricRowBlock
  | KeyValueListBlock
  | TableBlock
  | TimelineBlock
  | CalloutBlock
  | ActionBarBlock
  | EmptyStateBlock
  | ChartBlock
  | FilterBarBlock;

export interface ViewResponse {
  title: string;
  subtitle?: string;
  generatedAt: string;
  refreshAfterSeconds?: number;
  viewEtag?: string;
  blocks: ModuleBlock[];
  empty?: boolean;
}

export interface ActionRequest {
  actionId: string;
  params?: Record<string, string>;
  inputs?: Record<string, string>;
  reason?: string;
  expectedViewEtag: string;
  displayedConfirmHash: string;
  idempotencyKey: string;
  correlationId?: string;
  sourceRunId?: string;
  sourceMissionId?: string;
  client: ClientInfo;
}

export interface ActionResponse {
  statusMessage: string;
  tone: ModuleTone;
  refreshView: boolean;
  navigateTo?: string;
}

export interface ModuleErrorBody {
  code: ModuleErrorCode | string;
  message: string;
  fieldErrors?: Record<string, string>;
  minRemoteVersion?: string;
}

export const SUPPORTED_BLOCK_TYPES: readonly ModuleBlock['type'][] = [
  'metric_row',
  'key_value_list',
  'table',
  'timeline',
  'callout',
  'action_bar',
  'empty_state',
  'chart',
  'filter_bar',
] as const;

export const MAX_MODULE_RESPONSE_BYTES = 64 * 1024;
export const MODULE_CONTRACT_VERSION = 'remote.module.v1alpha1';
export const REMOTE_CLIENT_VERSION = '0.6.0';
