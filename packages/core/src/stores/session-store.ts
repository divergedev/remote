import type { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { authAdapter } from '../api/auth';
import type { ParsedConvergeError } from '../api/errors';
import { useUIStore } from './ui-store';
import type { CellConfig } from '../types/cell';

export const BIOMETRIC_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

function emptyErrorMap(): Record<string, ParsedConvergeError> {
  return Object.create(null) as Record<string, ParsedConvergeError>;
}

function cloneErrorMap(src: Record<string, ParsedConvergeError>): Record<string, ParsedConvergeError> {
  return Object.assign(emptyErrorMap(), src);
}

function errorKeyFor(err: ParsedConvergeError): string {
  return err.cellUrl || (err.plane ?? 'converge').trim().toLowerCase();
}

function nextLastError(errorsByKey: Record<string, ParsedConvergeError>): ParsedConvergeError | null {
  const values = Object.values(errorsByKey);
  return values.length > 0 ? values[values.length - 1] : null;
}

export interface SessionState {
  pairedCells: CellConfig[];
  activeCellUrl: string | null;
  principalId: string | null;
  sessionEpoch: number;
  cellsRevision: number;
  privacyVeilVisible: boolean;
  biometricLocked: boolean;
  lastBackgroundedAt: number | null;
  lastError: ParsedConvergeError | null;
  errorsByKey: Record<string, ParsedConvergeError>;
  addOrUpdateCell: (cell: CellConfig, queryClient: QueryClient, activate?: boolean) => void;
  addOrUpdateCells: (cells: CellConfig[], queryClient: QueryClient, activateCellUrl?: string | null) => void;
  removeCell: (apiBaseUrl: string, queryClient: QueryClient) => Promise<void>;
  switchCell: (apiBaseUrl: string, queryClient: QueryClient) => void;
  setPrincipalId: (principalId: string | null, expectedCellUrl?: string | null, expectedEpoch?: number) => void;
  signOut: (
    queryClient: QueryClient,
    clearTokens?: (cells: CellConfig[]) => Promise<unknown>,
  ) => Promise<void>;
  setPrivacyVeilVisible: (visible: boolean) => void;
  setBiometricLocked: (locked: boolean) => void;
  markBackgrounded: (atMs: number) => void;
  markForegrounded: (atMs: number, requiresBiometrics: boolean) => void;
  setLastError: (err: ParsedConvergeError | null) => void;
  getErrorForKey: (key: string) => ParsedConvergeError | null;
  clearErrorForKey: (key: string) => void;
  getActiveCell: () => CellConfig | null;
  getCellsByPlane: (plane: string) => CellConfig[];
  getActiveCellForPlane: (plane: string) => CellConfig | null;
}

export const useSessionStore = create<SessionState>((set, get) => ({
  pairedCells: [],
  activeCellUrl: null,
  principalId: null,
  sessionEpoch: 0,
  cellsRevision: 0,
  privacyVeilVisible: false,
  biometricLocked: false,
  lastBackgroundedAt: null,
  lastError: null,
  errorsByKey: emptyErrorMap(),

  addOrUpdateCell(cell, queryClient, activate = true) {
    const normRegion = cell.cellRegion.trim().toLowerCase();
    const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
    const conflict = get().pairedCells.find(
      (c) =>
        c.apiBaseUrl !== cell.apiBaseUrl &&
        (c.plane ?? 'converge').trim().toLowerCase() === normPlane &&
        c.cellRegion.trim().toLowerCase() === normRegion,
    );
    if (conflict) {
      throw new Error(
        `Region "${normRegion}" (${normPlane}) is already paired to ${conflict.apiBaseUrl}. Remove that cell before pairing a different origin for the same region.`,
      );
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
        errorsByKey: emptyErrorMap(),
      }));
    } else {
      queryClient.removeQueries({ queryKey: ['diverge'] });
      set((s) => ({ pairedCells: nextCells, cellsRevision: s.cellsRevision + 1 }));
    }
  },

  addOrUpdateCells(cells, queryClient, activateCellUrl = null) {
    if (cells.length === 0) {
      return;
    }
    const batchUrls = new Set<string>();
    const batchPlaneRegions = new Set<string>();
    for (const cell of cells) {
      const normRegion = cell.cellRegion.trim().toLowerCase();
      const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
      if (batchUrls.has(cell.apiBaseUrl)) {
        throw new Error(`Pairing bundle contains duplicate origin "${cell.apiBaseUrl}".`);
      }
      batchUrls.add(cell.apiBaseUrl);
      const planeRegionKey = `${normPlane}\0${normRegion}`;
      if (batchPlaneRegions.has(planeRegionKey)) {
        throw new Error(`Pairing bundle contains duplicate plane/region "${normPlane}/${normRegion}".`);
      }
      batchPlaneRegions.add(planeRegionKey);
    }

    const existing = get().pairedCells;
    for (const cell of cells) {
      const normRegion = cell.cellRegion.trim().toLowerCase();
      const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
      const conflict = existing.find(
        (c) =>
          c.apiBaseUrl !== cell.apiBaseUrl &&
          (c.plane ?? 'converge').trim().toLowerCase() === normPlane &&
          c.cellRegion.trim().toLowerCase() === normRegion,
      );
      if (conflict) {
        throw new Error(
          `Region "${normRegion}" (${normPlane}) is already paired to ${conflict.apiBaseUrl}. Remove that cell before pairing a different origin for the same region.`,
        );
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
        errorsByKey: emptyErrorMap(),
      }));
    } else {
      queryClient.removeQueries({ queryKey: ['diverge'] });
      set((s) => ({ pairedCells: nextCells, cellsRevision: s.cellsRevision + 1 }));
    }
  },

  async removeCell(apiBaseUrl, queryClient) {
    const removedCell = get().pairedCells.find((c) => c.apiBaseUrl === apiBaseUrl);
    if (!removedCell) {
      return;
    }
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
        errorsByKey: emptyErrorMap(),
      }));
    } else {
      set((s) => {
        const nextErrors = cloneErrorMap(s.errorsByKey);
        delete nextErrors[apiBaseUrl];
        const nextLast =
          s.lastError?.cellUrl === apiBaseUrl ? nextLastError(nextErrors) : s.lastError;
        return {
          pairedCells: nextCells,
          cellsRevision: s.cellsRevision + 1,
          errorsByKey: nextErrors,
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
      errorsByKey: emptyErrorMap(),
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
      errorsByKey: emptyErrorMap(),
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
        const nextErrors = cloneErrorMap(s.errorsByKey);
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
      const nextErrors = cloneErrorMap(s.errorsByKey);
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
      const nextErrors = cloneErrorMap(s.errorsByKey);
      delete nextErrors[key];
      const lastKey = s.lastError ? errorKeyFor(s.lastError) : null;
      return {
        errorsByKey: nextErrors,
        lastError: lastKey === key ? nextLastError(nextErrors) : s.lastError,
      };
    });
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
}));
