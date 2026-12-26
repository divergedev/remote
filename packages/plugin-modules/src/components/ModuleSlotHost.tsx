import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  sanitizeDisplayText,
  useSessionStore,
  useTheme,
  type CellConfig,
} from '@divergedev/remote-core';
import { fetchModuleSlot, isValidCoreTargetId, isValidModuleScreenId, ModuleApiError } from '../client';
import type { ActionTarget, SlotContext, ViewResponse } from '../types';
import { BlockRenderer } from './BlockRenderer';

export interface ModuleSlotHostProps {
  slot: string;
  context?: Partial<SlotContext>;
}

interface SlotCardState {
  cell: CellConfig;
  view?: ViewResponse;
  error?: string;
}

export function ModuleSlotHost({ slot, context }: ModuleSlotHostProps) {
  const theme = useTheme();
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const orgPolicy = useSessionStore((s) => s.orgPolicy);
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const [cards, setCards] = useState<SlotCardState[]>([]);

  useEffect(() => {
    if (!activeCell || modules.length === 0) {
      setCards([]);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    const slotCtx: SlotContext = {
      cellRegion: activeCell.cellRegion,
      runId: context?.runId,
      missionId: context?.missionId,
      repoPath: context?.repoPath,
      branch: context?.branch,
      state: context?.state,
    };

    void Promise.all(
      modules.map(async (mod): Promise<SlotCardState> => {
        try {
          const view = await fetchModuleSlot(mod, slot, slotCtx, {
            signal: controller.signal,
            timeoutMs: 3_000,
          });
          return { cell: mod, view };
        } catch (err) {
          const msg =
            err instanceof ModuleApiError
              ? err.message
              : 'Module slot unavailable.';
          return { cell: mod, error: msg };
        }
      }),
    ).then((results) => {
      if (!cancelled) {
        setCards(results);
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCell, context?.branch, context?.missionId, context?.repoPath, context?.runId, context?.state, modules, slot]);

  if (cards.length === 0) {
    return null;
  }

  const handleAction = (mod: CellConfig, action: ActionTarget) => {
    const modId = mod.moduleId ?? mod.id;
    if (action.kind === 'open_screen' && isValidModuleScreenId(action.screenId)) {
      router.push(`/p/modules/${encodeURIComponent(modId)}/${encodeURIComponent(action.screenId)}` as never);
    } else if (action.kind === 'open_core' && isValidCoreTargetId(action.id)) {
      const seg = action.target === 'run' ? 'runs' : action.target === 'mission' ? 'missions' : 'incidents';
      router.push(`/${seg}/${encodeURIComponent(action.id)}` as never);
    }
  };

  return (
    <View style={styles.stack}>
      {cards.map(({ cell, view, error }) => {
        const modId = cell.moduleId ?? cell.id;
        return (
          <View
            key={cell.logicalKey ?? cell.apiBaseUrl}
            style={[styles.card, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
          >
            <View style={styles.header}>
              <Text style={[styles.title, { color: theme.text }]}>
                {sanitizeDisplayText(view?.title ?? cell.displayName)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/p/modules/${encodeURIComponent(modId)}/overview` as never)}
              >
                <Text style={[styles.openLink, { color: theme.primary }]}>Open</Text>
              </Pressable>
            </View>
            {error ? (
              <Text style={[styles.errText, { color: theme.textMuted }]}>
                {sanitizeDisplayText(error)}
              </Text>
            ) : view && !view.empty ? (
              <BlockRenderer
                blocks={view.blocks}
                disableExternalLinks={Boolean(orgPolicy.disableExternalLinks)}
                onAction={(action) => handleAction(cell, action)}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 10,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  openLink: {
    fontSize: 12,
    fontWeight: '700',
  },
  errText: {
    fontSize: 12,
  },
});
