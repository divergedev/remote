import type { QueryClient } from '@tanstack/react-query';
import { DEMO_CONVERGE_CELL, DEMO_MODULE_CELL } from '../demo/demo-fixtures';
import { create } from 'zustand';
import { authAdapter } from '../api/auth';
import type { ParsedConvergeError } from '../api/errors';
import { useUIStore } from './ui-store';
import { computeTokenKey, logicalKeyFor, type CellConfig, type OrgPolicy } from '../types/cell';
import { computeEffectiveOrgPolicy } from '../mdm/policy';
import type { SkippedModuleEntry } from '../mdm/catalog';

export const BIOMETRIC_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export type ModuleAuthStatus = 'unknown' | 'connected' | 'needs_sign_in' | 'unavailable';

function emptyMap<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function cloneMap<T>(src: Record<string, T>): Record<string, T> {
  return Object.assign(emptyMap<T>(), src);
}

function errorKeyFor(err: ParsedConvergeError): string {
  return err.logicalKey || err.cellUrl || (err.plane ?? 'converge').trim().toLowerCase();
}

function nextLastError(errorsByKey: Record<string, ParsedConvergeError>): ParsedConvergeError | null {
  const values = Object.values(errorsByKey);
  return values.length > 0 ? values[values.length - 1] : null;
}

function cellLogicalKey(cell: CellConfig): string {
  return cell.logicalKey || logicalKeyFor(cell);
}

function moduleOrgRegionKey(cell: CellConfig): string {
  const org = (cell.orgId ?? 'default').trim().toLowerCase() || 'default';
  const mod = (cell.moduleId ?? cell.id ?? '').trim().toLowerCase();
  const region = cell.cellRegion.trim().toLowerCase();
  return `${org}\0${mod}\0${region}`;
}

function checkCellConflict(existing: CellConfig[], candidate: CellConfig): string | null {
  const candPlane = (candidate.plane ?? 'converge').trim().toLowerCase();
  const candLogicalKey = cellLogicalKey(candidate);
  const candRegion = candidate.cellRegion.trim().toLowerCase();

  for (const c of existing) {
    if (c.apiBaseUrl === candidate.apiBaseUrl) {
      continue;
    }
    const cPlane = (c.plane ?? 'converge').trim().toLowerCase();
    // Exact logicalKey collision across different origins is always rejected.
    if (cellLogicalKey(c) === candLogicalKey) {
      return `Cell "${candidate.cellId ?? candidate.moduleId ?? candidate.id}" (${candPlane}/${candRegion}) is already paired to ${c.apiBaseUrl}. Remove that cell before pairing a different origin for the same logical key.`;
    }
    if (candPlane === 'module' && cPlane === 'module') {
      if (moduleOrgRegionKey(c) === moduleOrgRegionKey(candidate)) {
        return `Module "${candidate.moduleId ?? candidate.id}" in region "${candRegion}" is already paired to ${c.apiBaseUrl}. Remove it before pairing a different origin.`;
      }
      continue;
    }
    // Preserve v1/v2 single-cell-per-region invariant only when neither cell has an explicit distinct cellId.
    const bothHaveDistinctCellId =
      Boolean(c.cellId?.trim()) &&
      Boolean(candidate.cellId?.trim()) &&
      c.cellId!.trim().toLowerCase() !== candidate.cellId!.trim().toLowerCase();
    if (cPlane === candPlane && c.cellRegion.trim().toLowerCase() === candRegion && !bothHaveDistinctCellId) {
      return `Region "${candRegion}" (${candPlane}) is already paired to ${c.apiBaseUrl}. Remove that cell before pairing a different origin for the same region.`;
    }
  }
  return null;
}

export interface PreDemoSnapshot {
  pairedCells: CellConfig[];
  activeCellUrl: string | null;
  principalId: string | null;
  moduleAuthStatus: Record<string, ModuleAuthStatus>;
}

export interface SessionState {
  pairedCells: CellConfig[];
  activeCellUrl: string | null;
  principalId: string | null;
  sessionEpoch: number;
  cellsRevision: number;
  privacyVeilVisible: boolean;
  biometricLocked: boolean;
  demoMode: boolean;
  demoSessionNonce: number;
  preDemoSnapshot: PreDemoSnapshot | null;
  lastBackgroundedAt: number | null;
  contextNotice: string | null;
  lastError: ParsedConvergeError | null;
  errorsByKey: Record<string, ParsedConvergeError>;
  moduleAuthStatus: Record<string, ModuleAuthStatus>;
  orgPolicy: OrgPolicy;
  managedOrgIds: Record<string, 'mdm' | 'signed'>;
  mdmPolicy: OrgPolicy;
  signedPoliciesByOrg: Record<string, OrgPolicy>;
  identityPolicy: OrgPolicy;
  mdmStatus: 'idle' | 'loading' | 'ready' | 'error';
  mdmBootstrapError: string | null;
  skippedModules: SkippedModuleEntry[];
  addOrUpdateCell: (
    cell: CellConfig,
    queryClient: QueryClient,
    activate?: boolean,
    source?: 'interactive' | 'mdm' | 'signed',
  ) => void;
  addOrUpdateCells: (
    cells: CellConfig[],
    queryClient: QueryClient,
    activateCellUrl?: string | null,
    source?: 'interactive' | 'mdm' | 'signed',
  ) => void;
  removeCell: (apiBaseUrl: string, queryClient: QueryClient, forceManaged?: boolean) => Promise<void>;
  applyManagedOrgCells: (
    orgId: string,
    source: 'mdm' | 'signed',
    nextCellsForOrg: CellConfig[],
    queryClient: QueryClient,
    activateCellUrl?: string | null,
  ) => { removedCells: CellConfig[]; rotatedCells: CellConfig[] };
  switchCell: (apiBaseUrl: string, queryClient: QueryClient) => void;
  setPrincipalId: (principalId: string | null, expectedCellUrl?: string | null, expectedEpoch?: number) => void;
  signOut: (
    queryClient: QueryClient,
    clearTokens?: (cells: CellConfig[]) => Promise<unknown>,
  ) => Promise<void>;
  setPrivacyVeilVisible: (visible: boolean) => void;
  setBiometricLocked: (locked: boolean) => void;
  enterDemoMode: (queryClient: QueryClient) => void;
  exitDemoMode: (queryClient: QueryClient) => void;
  markBackgrounded: (atMs: number) => void;
  markForegrounded: (atMs: number, requiresBiometrics: boolean) => void;
  setLastError: (err: ParsedConvergeError | null) => void;
  setContextNotice: (msg: string | null) => void;
  getErrorForKey: (key: string) => ParsedConvergeError | null;
  clearErrorForKey: (key: string) => void;
  setModuleAuthStatus: (logicalKey: string, status: ModuleAuthStatus) => void;
  clearModuleAuthStatus: (logicalKey: string) => void;
  setOrgPolicy: (policy: OrgPolicy) => void;
  setMdmPolicy: (policy: OrgPolicy) => void;
  setSignedOrgPolicy: (orgId: string, policy: OrgPolicy) => void;
  setIdentityPolicy: (policy: OrgPolicy) => void;
  setMdmStatus: (status: 'idle' | 'loading' | 'ready' | 'error') => void;
  setMdmBootstrapError: (err: string | null) => void;
  setSkippedModules: (entries: SkippedModuleEntry[]) => void;
  getActiveCell: () => CellConfig | null;
  getCellsByPlane: (plane: string) => CellConfig[];
  getActiveCellForPlane: (plane: string) => CellConfig | null;
  getModulesForActiveCell: () => CellConfig[];
}

export const useSessionStore = create<SessionState>((set, get) => ({
  pairedCells: [],
  activeCellUrl: null,
  principalId: null,
  sessionEpoch: 0,
  cellsRevision: 0,
  privacyVeilVisible: false,
  biometricLocked: false,
  demoMode: false,
  demoSessionNonce: 0,
  preDemoSnapshot: null,
  lastBackgroundedAt: null,
  contextNotice: null,
  lastError: null,
  errorsByKey: emptyMap<ParsedConvergeError>(),
  moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
  orgPolicy: {},
  managedOrgIds: emptyMap<'mdm' | 'signed'>(),
  mdmPolicy: {},
  signedPoliciesByOrg: emptyMap<OrgPolicy>(),
  identityPolicy: {},
  mdmStatus: 'idle',
  mdmBootstrapError: null,
  skippedModules: [],

  addOrUpdateCell(cell, queryClient, activate = true, source = 'interactive') {
    if (source === 'interactive') {
      if (get().orgPolicy.lockOrgConfig === true) {
        throw new Error('MDM_LOCKED: Manual cell pairing is disabled by organization MDM policy.');
      }
      const managedOrgIds = get().managedOrgIds;
      const normOrg = (cell.orgId ?? '').trim().toLowerCase();
      if (normOrg && Object.prototype.hasOwnProperty.call(managedOrgIds, normOrg)) {
        throw new Error(
          `MANAGED_ORG_IMMUTABLE: Organization "${normOrg}" is managed by MDM/signed config and cannot be modified by QR or manual pairing.`,
        );
      }
      const existingAtUrl = get().pairedCells.find((c) => c.apiBaseUrl === cell.apiBaseUrl);
      const existingOrg = (existingAtUrl?.orgId ?? '').trim().toLowerCase();
      if (existingOrg && Object.prototype.hasOwnProperty.call(managedOrgIds, existingOrg)) {
        throw new Error(
          `MANAGED_ORG_IMMUTABLE: Cell at "${cell.apiBaseUrl}" belongs to managed organization "${existingOrg}" and cannot be overwritten by QR or manual pairing.`,
        );
      }
    }
    const conflictErr = checkCellConflict(get().pairedCells, cell);
    if (conflictErr) {
      throw new Error(conflictErr);
    }
    const existing = get().pairedCells.filter((c) => c.apiBaseUrl !== cell.apiBaseUrl);
    const nextCells = [...existing, cell];
    if (activate) {
      void queryClient.cancelQueries();
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: cell.apiBaseUrl,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
        errorsByKey: emptyMap<ParsedConvergeError>(),
        moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
      }));
    } else {
      queryClient.removeQueries({ queryKey: ['diverge'] });
      set((s) => ({ pairedCells: nextCells, cellsRevision: s.cellsRevision + 1 }));
    }
  },

  addOrUpdateCells(cells, queryClient, activateCellUrl = null, source = 'interactive') {
    if (cells.length === 0) {
      return;
    }
    if (source === 'interactive') {
      if (get().orgPolicy.lockOrgConfig === true) {
        throw new Error('MDM_LOCKED: Manual cell pairing is disabled by organization MDM policy.');
      }
      const managedOrgIds = get().managedOrgIds;
      const existingByUrl = new Map(get().pairedCells.map((c) => [c.apiBaseUrl, c]));
      for (const cell of cells) {
        const normOrg = (cell.orgId ?? '').trim().toLowerCase();
        if (normOrg && Object.prototype.hasOwnProperty.call(managedOrgIds, normOrg)) {
          throw new Error(
            `MANAGED_ORG_IMMUTABLE: Organization "${normOrg}" is managed by MDM/signed config and cannot be modified by QR or manual pairing.`,
          );
        }
        const existingAtUrl = existingByUrl.get(cell.apiBaseUrl);
        const existingOrg = (existingAtUrl?.orgId ?? '').trim().toLowerCase();
        if (existingOrg && Object.prototype.hasOwnProperty.call(managedOrgIds, existingOrg)) {
          throw new Error(
            `MANAGED_ORG_IMMUTABLE: Cell at "${cell.apiBaseUrl}" belongs to managed organization "${existingOrg}" and cannot be overwritten by QR or manual pairing.`,
          );
        }
      }
    }
    const batchUrls = new Set<string>();
    const acceptedInBatch: CellConfig[] = [];
    for (const cell of cells) {
      if (batchUrls.has(cell.apiBaseUrl)) {
        throw new Error(`Pairing bundle contains duplicate origin "${cell.apiBaseUrl}".`);
      }
      const batchConflict = checkCellConflict(acceptedInBatch, cell);
      if (batchConflict) {
        throw new Error(`Pairing bundle conflict: ${batchConflict}`);
      }
      batchUrls.add(cell.apiBaseUrl);
      acceptedInBatch.push(cell);
    }

    const existing = get().pairedCells;
    for (const cell of cells) {
      const conflictErr = checkCellConflict(existing, cell);
      if (conflictErr) {
        throw new Error(conflictErr);
      }
    }

    const retained = existing.filter((c) => !batchUrls.has(c.apiBaseUrl));
    const nextCells = [...retained, ...cells];
    if (activateCellUrl) {
      if (!nextCells.some((c) => c.apiBaseUrl === activateCellUrl)) {
        throw new Error(`Cannot activate unknown cell "${activateCellUrl}".`);
      }
      void queryClient.cancelQueries();
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: activateCellUrl,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
        errorsByKey: emptyMap<ParsedConvergeError>(),
        moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
      }));
    } else {
      queryClient.removeQueries({ queryKey: ['diverge'] });
      set((s) => ({ pairedCells: nextCells, cellsRevision: s.cellsRevision + 1 }));
    }
  },

  async removeCell(apiBaseUrl, queryClient, forceManaged = false) {
    const removedCell = get().pairedCells.find((c) => c.apiBaseUrl === apiBaseUrl);
    if (!removedCell) {
      return;
    }
    if (!forceManaged) {
      if (get().orgPolicy.lockOrgConfig === true) {
        throw new Error('MDM_LOCKED: Removing cells is disabled by organization MDM policy.');
      }
      const normOrg = (removedCell.orgId ?? '').trim().toLowerCase();
      if (normOrg && Object.prototype.hasOwnProperty.call(get().managedOrgIds, normOrg)) {
        throw new Error(
          `MANAGED_ORG_IMMUTABLE: Cell belongs to managed organization "${normOrg}" and cannot be removed manually.`,
        );
      }
    }
    const removedLogicalKey = cellLogicalKey(removedCell);
    const nextCells = get().pairedCells.filter((c) => c.apiBaseUrl !== apiBaseUrl);
    if (get().activeCellUrl === apiBaseUrl) {
      void queryClient.cancelQueries();
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: nextCells[0]?.apiBaseUrl ?? null,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
        errorsByKey: emptyMap<ParsedConvergeError>(),
        moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
      }));
    } else {
      set((s) => {
        const nextErrors = cloneMap(s.errorsByKey);
        delete nextErrors[apiBaseUrl];
        delete nextErrors[removedLogicalKey];
        const nextModuleStatus = cloneMap(s.moduleAuthStatus);
        delete nextModuleStatus[removedLogicalKey];
        const nextLast =
          s.lastError?.cellUrl === apiBaseUrl || s.lastError?.logicalKey === removedLogicalKey
            ? nextLastError(nextErrors)
            : s.lastError;
        return {
          pairedCells: nextCells,
          cellsRevision: s.cellsRevision + 1,
          errorsByKey: nextErrors,
          moduleAuthStatus: nextModuleStatus,
          lastError: nextLast,
        };
      });
    }
    if (typeof authAdapter?.signOut === 'function') {
      await Promise.allSettled([authAdapter.signOut(removedCell)]);
    }
  },

  switchCell(apiBaseUrl, queryClient) {
    if (get().activeCellUrl === apiBaseUrl) {
      return;
    }
    const target = get().pairedCells.find((c) => c.apiBaseUrl === apiBaseUrl);
    if (!target) {
      return;
    }
    void queryClient.cancelQueries();
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => ({
      activeCellUrl: target.apiBaseUrl,
      principalId: null,
      sessionEpoch: s.sessionEpoch + 1,
      lastError: null,
      errorsByKey: emptyMap<ParsedConvergeError>(),
      moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
    }));
  },

  setPrincipalId(principalId, expectedCellUrl, expectedEpoch) {
    const state = get();
    if (expectedCellUrl !== undefined && state.activeCellUrl !== expectedCellUrl) {
      return;
    }
    if (expectedEpoch !== undefined && state.sessionEpoch !== expectedEpoch) {
      return;
    }
    const prev = state.principalId;
    if (prev !== null && prev !== principalId) {
      useUIStore.getState().resetTransientState();
      set((s) => ({ principalId, sessionEpoch: s.sessionEpoch + 1 }));
      return;
    }
    set({ principalId });
  },

  async signOut(queryClient, clearTokens) {
    const cellsToClear = [...get().pairedCells];
    void queryClient.cancelQueries();
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => ({
      principalId: null,
      sessionEpoch: s.sessionEpoch + 1,
      lastError: null,
      contextNotice: null,
      errorsByKey: emptyMap<ParsedConvergeError>(),
      moduleAuthStatus: emptyMap<ModuleAuthStatus>(),
      biometricLocked: false,
    }));
    if (clearTokens) {
      await clearTokens(cellsToClear);
    } else if (cellsToClear.length > 0 && typeof authAdapter?.signOut === 'function') {
      await Promise.allSettled(cellsToClear.map((c) => authAdapter.signOut(c)));
    }
  },

  setPrivacyVeilVisible(visible) {
    set({ privacyVeilVisible: visible });
  },

  setBiometricLocked(locked) {
    set({ biometricLocked: locked });
  },

  enterDemoMode(queryClient) {
    if (get().orgPolicy.lockOrgConfig === true) {
      throw new Error('MDM_LOCKED: Offline Demo Mode is disabled by organization MDM policy.');
    }
    void queryClient.cancelQueries();
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => ({
      demoMode: true,
      demoSessionNonce: s.demoSessionNonce + 1,
      preDemoSnapshot: s.demoMode
        ? s.preDemoSnapshot
        : {
            pairedCells: s.pairedCells,
            activeCellUrl: s.activeCellUrl,
            principalId: s.principalId,
            moduleAuthStatus: cloneMap(s.moduleAuthStatus),
          },
      pairedCells: [DEMO_CONVERGE_CELL, DEMO_MODULE_CELL],
      activeCellUrl: DEMO_CONVERGE_CELL.apiBaseUrl,
      principalId: 'demo-reviewer',
      sessionEpoch: s.sessionEpoch + 1,
      cellsRevision: s.cellsRevision + 1,
      lastError: null,
      contextNotice: 'Entered offline Demo Mode (zero network calls; paired cells preserved).',
      errorsByKey: emptyMap<ParsedConvergeError>(),
      moduleAuthStatus: { [DEMO_MODULE_CELL.logicalKey!]: 'connected' },
    }));
  },

  exitDemoMode(queryClient) {
    void queryClient.cancelQueries();
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => {
      const snap = s.preDemoSnapshot;
      return {
        demoMode: false,
        demoSessionNonce: s.demoSessionNonce + 1,
        preDemoSnapshot: null,
        pairedCells: snap ? snap.pairedCells : [],
        activeCellUrl: snap ? snap.activeCellUrl : null,
        principalId: snap ? snap.principalId : null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
        contextNotice: snap && snap.pairedCells.length > 0 ? 'Exited Demo Mode; paired cells restored.' : 'Exited Demo Mode.',
        errorsByKey: emptyMap<ParsedConvergeError>(),
        moduleAuthStatus: snap ? cloneMap(snap.moduleAuthStatus) : emptyMap<ModuleAuthStatus>(),
      };
    });
  },

  setContextNotice(msg) {
    set({ contextNotice: msg });
  },

  markBackgrounded(atMs) {
    set({ privacyVeilVisible: true, lastBackgroundedAt: atMs });
  },

  markForegrounded(atMs, requiresBiometrics) {
    const bgAt = get().lastBackgroundedAt;
    const expired = bgAt !== null && atMs - bgAt >= BIOMETRIC_IDLE_TIMEOUT_MS;
    set({
      privacyVeilVisible: false,
      lastBackgroundedAt: null,
      biometricLocked: get().biometricLocked || (requiresBiometrics && expired),
    });
  },

  setLastError(err) {
    if (!err) {
      set((s) => {
        if (!s.lastError) {
          return s;
        }
        const key = errorKeyFor(s.lastError);
        const nextErrors = cloneMap(s.errorsByKey);
        delete nextErrors[key];
        return {
          errorsByKey: nextErrors,
          lastError: nextLastError(nextErrors),
        };
      });
      return;
    }
    const key = errorKeyFor(err);
    set((s) => {
      const nextErrors = cloneMap(s.errorsByKey);
      nextErrors[key] = err;
      return {
        lastError: err,
        errorsByKey: nextErrors,
      };
    });
  },

  getErrorForKey(key) {
    return Object.prototype.hasOwnProperty.call(get().errorsByKey, key)
      ? get().errorsByKey[key]
      : null;
  },

  clearErrorForKey(key) {
    set((s) => {
      if (!Object.prototype.hasOwnProperty.call(s.errorsByKey, key)) {
        const lastKey = s.lastError ? errorKeyFor(s.lastError) : null;
        return lastKey === key ? { lastError: nextLastError(s.errorsByKey) } : s;
      }
      const nextErrors = cloneMap(s.errorsByKey);
      delete nextErrors[key];
      const lastKey = s.lastError ? errorKeyFor(s.lastError) : null;
      return {
        errorsByKey: nextErrors,
        lastError: lastKey === key ? nextLastError(nextErrors) : s.lastError,
      };
    });
  },

  setModuleAuthStatus(logicalKey, status) {
    set((s) => {
      const next = cloneMap(s.moduleAuthStatus);
      next[logicalKey] = status;
      return { moduleAuthStatus: next };
    });
  },

  clearModuleAuthStatus(logicalKey) {
    set((s) => {
      if (!Object.prototype.hasOwnProperty.call(s.moduleAuthStatus, logicalKey)) {
        return s;
      }
      const next = cloneMap(s.moduleAuthStatus);
      delete next[logicalKey];
      return { moduleAuthStatus: next };
    });
  },

  setOrgPolicy(policy) {
    set({ orgPolicy: { ...policy } });
  },

  setMdmPolicy(policy) {
    set((s) => {
      const mdmPolicy = { ...policy };
      return {
        mdmPolicy,
        orgPolicy: computeEffectiveOrgPolicy({
          mdm: mdmPolicy,
          signedOrgs: Object.values(s.signedPoliciesByOrg),
          identity: s.identityPolicy,
        }),
      };
    });
  },

  setSignedOrgPolicy(orgId, policy) {
    const key = orgId.trim().toLowerCase();
    set((s) => {
      const nextSigned = cloneMap(s.signedPoliciesByOrg);
      nextSigned[key] = { ...policy };
      return {
        signedPoliciesByOrg: nextSigned,
        orgPolicy: computeEffectiveOrgPolicy({
          mdm: s.mdmPolicy,
          signedOrgs: Object.values(nextSigned),
          identity: s.identityPolicy,
        }),
      };
    });
  },

  setIdentityPolicy(policy) {
    set((s) => {
      const identityPolicy = { ...policy };
      return {
        identityPolicy,
        orgPolicy: computeEffectiveOrgPolicy({
          mdm: s.mdmPolicy,
          signedOrgs: Object.values(s.signedPoliciesByOrg),
          identity: identityPolicy,
        }),
      };
    });
  },

  setMdmStatus(status) {
    set({ mdmStatus: status });
  },

  setMdmBootstrapError(err) {
    set({ mdmBootstrapError: err });
  },

  setSkippedModules(entries) {
    set({ skippedModules: [...entries] });
  },

  applyManagedOrgCells(orgId, source, nextCellsForOrg, queryClient, activateCellUrl = null) {
    const normOrg = orgId.trim().toLowerCase();
    const state = get();
    const prevForOrg = state.pairedCells.filter(
      (c) => (c.orgId ?? '').trim().toLowerCase() === normOrg,
    );
    const otherCells = state.pairedCells.filter(
      (c) => (c.orgId ?? '').trim().toLowerCase() !== normOrg,
    );

    const nextByLogicalKey = new Map<string, CellConfig>();
    for (const next of nextCellsForOrg) {
      nextByLogicalKey.set(cellLogicalKey(next), next);
    }

    const removedCells: CellConfig[] = [];
    const rotatedCells: CellConfig[] = [];
    for (const prev of prevForOrg) {
      const lk = cellLogicalKey(prev);
      const replacement = nextByLogicalKey.get(lk);
      if (!replacement) {
        removedCells.push(prev);
      } else if (computeTokenKey(prev) !== computeTokenKey(replacement)) {
        rotatedCells.push(prev);
      }
    }

    const nextCells = [...otherCells, ...nextCellsForOrg];
    const activeStillExists =
      state.activeCellUrl && nextCells.some((c) => c.apiBaseUrl === state.activeCellUrl);
    const nextActive =
      activeStillExists
        ? state.activeCellUrl
        : activateCellUrl && nextCells.some((c) => c.apiBaseUrl === activateCellUrl)
          ? activateCellUrl
          : nextCells[0]?.apiBaseUrl ?? null;

    const nextErrors = cloneMap(state.errorsByKey);
    const nextModuleStatus = cloneMap(state.moduleAuthStatus);
    for (const gone of [...removedCells, ...rotatedCells]) {
      const lk = cellLogicalKey(gone);
      delete nextErrors[gone.apiBaseUrl];
      delete nextErrors[lk];
      delete nextModuleStatus[lk];
    }
    for (const next of nextCellsForOrg) {
      if ((next.plane ?? 'converge').trim().toLowerCase() === 'module') {
        const lk = cellLogicalKey(next);
        if (!Object.prototype.hasOwnProperty.call(nextModuleStatus, lk)) {
          nextModuleStatus[lk] = 'needs_sign_in';
        }
      }
    }

    const nextManaged = cloneMap(state.managedOrgIds);
    nextManaged[normOrg] = source;

    const activeChanged = nextActive !== state.activeCellUrl;
    const activeRotated = rotatedCells.some((c) => c.apiBaseUrl === state.activeCellUrl);
    const activeInvalidated = activeChanged || activeRotated;
    if (activeInvalidated || removedCells.length > 0 || rotatedCells.length > 0) {
      void queryClient.cancelQueries();
      queryClient.clear();
    }
    if (activeInvalidated) {
      useUIStore.getState().resetTransientState();
    }

    set((s) => ({
      pairedCells: nextCells,
      activeCellUrl: nextActive,
      principalId: activeInvalidated ? null : s.principalId,
      sessionEpoch: activeInvalidated ? s.sessionEpoch + 1 : s.sessionEpoch,
      cellsRevision: s.cellsRevision + 1,
      managedOrgIds: nextManaged,
      errorsByKey: nextErrors,
      moduleAuthStatus: nextModuleStatus,
      lastError: nextLastError(nextErrors),
    }));

    return { removedCells, rotatedCells };
  },

  getActiveCell() {
    const { pairedCells, activeCellUrl } = get();
    if (!activeCellUrl) {
      return null;
    }
    return pairedCells.find((c) => c.apiBaseUrl === activeCellUrl) ?? null;
  },

  getCellsByPlane(plane) {
    const target = plane.trim().toLowerCase();
    return get().pairedCells.filter(
      (c) => (c.plane ?? 'converge').trim().toLowerCase() === target,
    );
  },

  getActiveCellForPlane(plane) {
    const target = plane.trim().toLowerCase();
    const { pairedCells, activeCellUrl } = get();
    const active = get().getActiveCell();
    if (active) {
      if ((active.plane ?? 'converge').trim().toLowerCase() === target) {
        return active;
      }
      const activeRegion = active.cellRegion.trim().toLowerCase();
      return (
        pairedCells.find(
          (c) =>
            (c.plane ?? 'converge').trim().toLowerCase() === target &&
            c.cellRegion.trim().toLowerCase() === activeRegion,
        ) ?? null
      );
    }
    if (activeCellUrl) {
      return null;
    }
    return (
      pairedCells.find((c) => (c.plane ?? 'converge').trim().toLowerCase() === target) ??
      null
    );
  },

  getModulesForActiveCell() {
    const active = get().getActiveCell();
    if (!active) {
      return [];
    }
    const activeRegion = active.cellRegion.trim().toLowerCase();
    const activeOrg = (active.orgId ?? 'default').trim().toLowerCase() || 'default';
    const activeIds = new Set<string>(
      (active.cellId?.trim() ? [active.cellId] : [active.id])
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim().toLowerCase()),
    );
    return get().pairedCells.filter((c) => {
      if ((c.plane ?? 'converge').trim().toLowerCase() !== 'module') {
        return false;
      }
      const modOrg = (c.orgId ?? 'default').trim().toLowerCase() || 'default';
      if (modOrg !== activeOrg) {
        return false;
      }
      if (c.boundCellIds && c.boundCellIds.length > 0) {
        return c.boundCellIds.some((id) => activeIds.has(id.trim().toLowerCase()));
      }
      return c.cellRegion.trim().toLowerCase() === activeRegion;
    });
  },
}));
