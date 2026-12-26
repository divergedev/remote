export type ModuleTone = 'neutral' | 'good' | 'warn' | 'danger';
export type ModulePlatform = 'ios' | 'android' | 'web';
export type ModuleActionClass = 'approval' | 'emergency_stop' | 'operate';
export type ModuleSlotName =
  | 'inbox_sections'
  | 'run_detail_links'
  | 'mission_detail_links'
  | 'ops_sections';
export type SlotRunState =
  | 'queued'
  | 'running'
  | 'waiting_human'
  | 'paused'
  | 'failed'
  | 'succeeded';

export type ModuleErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VIEW_STALE'
  | 'CONFIRM_MISMATCH'
  | 'IDEMPOTENCY_KEY_CONFLICT'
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
  slots?: ModuleSlotName[];
  allowedLinkOrigins?: string[];
}

export interface SlotContext {
  cellRegion: string;
  runId?: string;
  missionId?: string;
  repoPath?: string;
  branch?: string;
  state?: SlotRunState;
}

export interface FilterOption {
  label: string;
  value: string;
}

export interface ChipGroupFilterControl {
  type: 'chip_group';
  name: string;
  label: string;
  value?: string;
  options: FilterOption[];
}

export interface SelectFilterControl {
  type: 'select';
  name: string;
  label: string;
  value?: string;
  options: FilterOption[];
}

export interface TextFilterControl {
  type: 'text';
  name: string;
  label: string;
  value?: string;
  placeholder?: string;
}

export type FilterControl =
  | ChipGroupFilterControl
  | SelectFilterControl
  | TextFilterControl;

export interface ActionInput {
  name: string;
  label: string;
  type: 'number' | 'text' | 'select';
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  options?: FilterOption[];
}

export interface OpenLinkTarget {
  type: 'open_link';
  url: string;
}

export interface NavigateTarget {
  type: 'navigate';
  screenId: string;
  params?: Record<string, string>;
}

export interface OpenCoreTarget {
  type: 'open_core';
  kind: 'run' | 'mission' | 'inbox' | 'ops';
  id?: string;
  cellId?: string;
}

export interface MutateTarget {
  type: 'mutate';
  actionId: string;
  actionClass?: ModuleActionClass;
  params?: Record<string, string>;
  confirm: 'slide' | 'slide_with_reason';
  confirmTitle: string;
  confirmSummary: string;
  reasonPlaceholder?: string;
  inputs?: ActionInput[];
  requireFreshAuthMinutes?: number;
  requirePasskeyAmr?: boolean;
}

export type NonMutateActionTarget = OpenLinkTarget | NavigateTarget | OpenCoreTarget;
export type ActionTarget = NonMutateActionTarget | MutateTarget;

export interface ActionItem {
  id: string;
  label: string;
  tone?: ModuleTone;
  target: ActionTarget;
}

export interface AlertBlock {
  id?: string;
  type: 'alert';
  tone: ModuleTone;
  title: string;
  body: string;
}

export interface MetricItem {
  label: string;
  value: string;
  delta?: string;
  tone?: ModuleTone;
}

export interface MetricsBlock {
  id?: string;
  type: 'metrics';
  items: MetricItem[];
}

export interface ChartPoint {
  label: string;
  value: number | null;
  tone?: ModuleTone;
}

export interface ChartBlock {
  id?: string;
  type: 'chart';
  variant: 'sparkline' | 'bar';
  heading?: string;
  unit?: string;
  unitPosition?: 'prefix' | 'suffix';
  baseline?: 'zero' | 'auto';
  points: ChartPoint[];
}

export interface FilterBarBlock {
  id?: string;
  type: 'filter_bar';
  submitScreenId: string;
  controls: FilterControl[];
}

export interface KvPair {
  key: string;
  value: string;
  tone?: ModuleTone;
  copyable?: boolean;
}

export interface KvListBlock {
  id?: string;
  type: 'kv_list';
  heading?: string;
  pairs: KvPair[];
}

export interface ItemListRow {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  tone?: ModuleTone;
  onTap?: NonMutateActionTarget;
}

export interface ItemListBlock {
  id?: string;
  type: 'item_list';
  heading?: string;
  truncated?: boolean;
  totalCount?: number;
  rows: ItemListRow[];
}

export interface TableColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export interface TableRow {
  id: string;
  cells: Record<string, string>;
}

export interface TableBlock {
  id?: string;
  type: 'table';
  heading?: string;
  truncated?: boolean;
  totalCount?: number;
  columns: TableColumn[];
  rows: TableRow[];
}

export interface LogSnippetBlock {
  id?: string;
  type: 'log_snippet';
  heading?: string;
  lines: string[];
  allowCopy?: boolean;
}

export interface ActionsBlock {
  id?: string;
  type: 'actions';
  actions: ActionItem[];
}

export type ModuleBlock =
  | AlertBlock
  | MetricsBlock
  | ChartBlock
  | FilterBarBlock
  | KvListBlock
  | ItemListBlock
  | TableBlock
  | LogSnippetBlock
  | ActionsBlock;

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
  'alert',
  'metrics',
  'chart',
  'filter_bar',
  'kv_list',
  'item_list',
  'table',
  'log_snippet',
  'actions',
] as const;

export const ALLOWED_SLOT_STATES: readonly SlotRunState[] = [
  'queued',
  'running',
  'waiting_human',
  'paused',
  'failed',
  'succeeded',
] as const;

export const RESERVED_ROUTER_KEYS = new Set([
  'pluginId',
  'path',
  'screen',
  'params',
]);

export const MAX_MODULE_RESPONSE_BYTES = 64 * 1024;
export const MODULE_CONTRACT_VERSION = 'remote.module.v1alpha1';
export const REMOTE_CLIENT_VERSION = '0.6.0';
