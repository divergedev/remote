import { create } from 'zustand';

export interface UIState {
  missionSearch: string;
  catalogSearch: string;
  missionDrafts: Record<string, string>;
  moduleFilterText: Record<string, string>;
  moduleParamDrafts: Record<string, Record<string, string>>;
  guidedPreview: boolean;
  setMissionSearch: (q: string) => void;
  setCatalogSearch: (q: string) => void;
  setMissionDraft: (missionId: string, text: string) => void;
  clearMissionDraft: (missionId: string) => void;
  setModuleFilterText: (key: string, text: string) => void;
  clearModuleFilterText: (key: string) => void;
  setModuleParamDraft: (key: string, draft: Record<string, string>) => void;
  clearModuleParamDraft: (key: string) => void;
  setGuidedPreview: (enabled: boolean) => void;
  toggleGuidedPreview: () => void;
  resetTransientState: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  missionSearch: '',
  catalogSearch: '',
  missionDrafts: {},
  moduleFilterText: {},
  moduleParamDrafts: {},
  guidedPreview: false,

  setMissionSearch: (missionSearch) => set({ missionSearch }),
  setCatalogSearch: (catalogSearch) => set({ catalogSearch }),
  setMissionDraft: (missionId, text) =>
    set((s) => ({
      missionDrafts: { ...s.missionDrafts, [missionId]: text },
    })),
  clearMissionDraft: (missionId) =>
    set((s) => {
      const next = { ...s.missionDrafts };
      delete next[missionId];
      return { missionDrafts: next };
    }),
  setModuleFilterText: (key, text) =>
    set((s) => ({
      moduleFilterText: { ...s.moduleFilterText, [key]: text },
    })),
  clearModuleFilterText: (key) =>
    set((s) => {
      const next = { ...s.moduleFilterText };
      delete next[key];
      return { moduleFilterText: next };
    }),
  setModuleParamDraft: (key, draft) =>
    set((s) => ({
      moduleParamDrafts: { ...s.moduleParamDrafts, [key]: draft },
    })),
  clearModuleParamDraft: (key) =>
    set((s) => {
      const next = { ...s.moduleParamDrafts };
      delete next[key];
      return { moduleParamDrafts: next };
    }),
  setGuidedPreview: (guidedPreview) => set({ guidedPreview }),
  toggleGuidedPreview: () => set((s) => ({ guidedPreview: !s.guidedPreview })),
  resetTransientState: () =>
    set({
      missionSearch: '',
      catalogSearch: '',
      missionDrafts: {},
      moduleFilterText: {},
      moduleParamDrafts: {},
      guidedPreview: false,
    }),
}));
