import type { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import type { ParsedConvergeError } from '../api/errors';
import { useUIStore } from './ui-store';
import type { CellConfig } from '../types/cell';

export const BIOMETRIC_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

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
  addOrUpdateCell: (cell: CellConfig, queryClient: QueryClient, activate?: boolean) => void;
  addOrUpdateCells: (cells: CellConfig[], queryClient: QueryClient, activateCellUrl?: string | null) => void;
  removeCell: (apiBaseUrl: string, queryClient: QueryClient) => void;
  switchCell: (apiBaseUrl: string, queryClient: QueryClient) => void;
  setPrincipalId: (principalId: string | null, expectedCellUrl?: string | null, expectedEpoch?: number) => void;
  signOut: (queryClient: QueryClient) => void;
  setPrivacyVeilVisible: (visible: boolean) => void;
  setBiometricLocked: (locked: boolean) => void;
  markBackgrounded: (atMs: number) => void;
  markForegrounded: (atMs: number, requiresBiometrics: boolean) => void;
  setLastError: (err: ParsedConvergeError | null) => void;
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
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: cell.apiBaseUrl,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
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
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: activateCellUrl,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
      }));
    } else {
      queryClient.removeQueries({ queryKey: ['diverge'] });
      set((s) => ({ pairedCells: nextCells, cellsRevision: s.cellsRevision + 1 }));
    }
  },

  removeCell(apiBaseUrl, queryClient) {
    if (!get().pairedCells.some((c) => c.apiBaseUrl === apiBaseUrl)) {
      return;
    }
    const nextCells = get().pairedCells.filter((c) => c.apiBaseUrl !== apiBaseUrl);
    if (get().activeCellUrl === apiBaseUrl) {
      queryClient.clear();
      useUIStore.getState().resetTransientState();
      set((s) => ({
        pairedCells: nextCells,
        activeCellUrl: nextCells[0]?.apiBaseUrl ?? null,
        principalId: null,
        sessionEpoch: s.sessionEpoch + 1,
        cellsRevision: s.cellsRevision + 1,
        lastError: null,
      }));
    } else {
      set((s) => ({
        pairedCells: nextCells,
        cellsRevision: s.cellsRevision + 1,
        lastError: s.lastError?.cellUrl === apiBaseUrl ? null : s.lastError,
      }));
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
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => ({
      activeCellUrl: target.apiBaseUrl,
      principalId: null,
      sessionEpoch: s.sessionEpoch + 1,
      lastError: null,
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

  signOut(queryClient) {
    queryClient.clear();
    useUIStore.getState().resetTransientState();
    set((s) => ({
      principalId: null,
      sessionEpoch: s.sessionEpoch + 1,
      lastError: null,
      biometricLocked: false,
    }));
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
    set({ lastError: err });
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
    const active = get().getActiveCell();
    if (active && (active.plane ?? 'converge').trim().toLowerCase() === target) {
      return active;
    }
    return (
      get().pairedCells.find((c) => (c.plane ?? 'converge').trim().toLowerCase() === target) ??
      null
    );
  },
}));
