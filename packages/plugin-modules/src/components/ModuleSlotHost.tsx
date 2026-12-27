import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  assertNoSensitiveData,
  authAdapter,
  ClientDlpBlockedError,
  logicalKeyFor,
  sanitizeDisplayText,
  useSessionStore,
  useTheme,
  type CellConfig,
} from '@divergedev/remote-core';
import {
  fetchModuleSlot,
  generateIdempotencyKey,
  invokeModuleAction,
  isAllowedModuleExternalUrl,
  isValidCoreTargetId,
  isValidModuleScreenId,
  ModuleApiError,
  resolveOpenCoreCellSwitch,
} from '../client';
import { computeDisplayedConfirmHash } from '../confirm-hash';
import type { ActionItem, ModuleSlotName, SlotContext, ViewResponse } from '../types';
import { BlockRenderer } from './BlockRenderer';
import { ParameterSheet } from './ParameterSheet';

export interface ModuleSlotHostProps {
  slot: ModuleSlotName;
  context?: Partial<SlotContext>;
}

type SlotStatus = 'loading' | 'ready' | 'hidden' | 'needs_auth' | 'unavailable';

interface SlotCardState {
  cell: CellConfig;
  status: SlotStatus;
  view?: ViewResponse;
  message?: string;
}

class SlotErrorBoundary extends React.Component<
  { fallbackLabel: string; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.fallbackBox}>
          <Text style={styles.fallbackText}>{this.props.fallbackLabel}</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

function findActionById(view: ViewResponse | undefined, actionId: string): ActionItem | null {
  if (!view) return null;
  for (const b of view.blocks) {
    if (b.type === 'actions') {
      for (const a of b.actions) {
        if (a.target.type === 'mutate' && a.target.actionId === actionId) {
          return a;
        }
      }
    }
  }
  return null;
}

export function ModuleSlotHost({ slot, context }: ModuleSlotHostProps) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const orgPolicy = useSessionStore((s) => s.orgPolicy);
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const switchCell = useSessionStore((s) => s.switchCell);
  const setContextNotice = useSessionStore((s) => s.setContextNotice);
  const setModuleAuthStatus = useSessionStore((s) => s.setModuleAuthStatus);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );

  const [cards, setCards] = useState<SlotCardState[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const [pending, setPending] = useState<{ mod: CellConfig; action: ActionItem; view?: ViewResponse } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionStale, setActionStale] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | undefined>(undefined);
  const [statusNotice, setStatusNotice] = useState<{ message: string; tone: 'good' | 'warn' | 'danger' | 'neutral' } | null>(null);
  const [pendingCellSwitch, setPendingCellSwitch] = useState<{
    targetCell: { apiBaseUrl: string; displayName: string };
    navigatePath: string;
  } | null>(null);

  useEffect(() => {
    if (!activeCell || modules.length === 0) {
      setCards([]);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    setCards(modules.map((cell) => ({ cell, status: 'loading' })));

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
        const lKey = mod.logicalKey || logicalKeyFor(mod);
        try {
          const view = await fetchModuleSlot(mod, slot, slotCtx, {
            signal: controller.signal,
            timeoutMs: 3_000,
          });
          setModuleAuthStatus(lKey, 'connected');
          if (view.empty || !Array.isArray(view.blocks) || view.blocks.length === 0) {
            return { cell: mod, status: 'hidden' };
          }
          return { cell: mod, status: 'ready', view };
        } catch (err) {
          if (err instanceof ModuleApiError) {
            // Silent-hide strictly for 403 PERMISSION_DENIED — never FRESH_AUTH_REQUIRED/PASSKEY_REQUIRED.
            if (err.status === 403 && err.code === 'PERMISSION_DENIED') {
              return { cell: mod, status: 'hidden' };
            }
            if (
              err.status === 401 ||
              err.code === 'FRESH_AUTH_REQUIRED' ||
              err.code === 'PASSKEY_REQUIRED'
            ) {
              setModuleAuthStatus(lKey, 'needs_sign_in');
              return { cell: mod, status: 'needs_auth', message: err.message };
            }
          }
          return { cell: mod, status: 'unavailable', message: 'Temporarily unavailable' };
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
  }, [
    activeCell,
    context?.branch,
    context?.missionId,
    context?.repoPath,
    context?.runId,
    context?.state,
    modules,
    reloadTick,
    setModuleAuthStatus,
    slot,
  ]);

  const handleSignIn = useCallback(
    async (mod: CellConfig) => {
      const lKey = mod.logicalKey || logicalKeyFor(mod);
      try {
        await authAdapter.signIn(mod);
        setModuleAuthStatus(lKey, 'connected');
        setReloadTick((t) => t + 1);
      } catch {
        setModuleAuthStatus(lKey, 'needs_sign_in');
      }
    },
    [setModuleAuthStatus],
  );

  const handleAction = useCallback(
    (mod: CellConfig, view: ViewResponse | undefined, action: ActionItem) => {
      const modId = mod.moduleId ?? mod.id;
      const target = action.target;
      if (target.type === 'navigate') {
        if (isValidModuleScreenId(target.screenId)) {
          router.push(`/p/ext/${encodeURIComponent(modId)}/${encodeURIComponent(target.screenId)}` as never);
        }
        return;
      }
      if (target.type === 'open_core') {
        let navigatePath: string | null = null;
        if (target.kind === 'inbox') {
          navigatePath = '/(tabs)/inbox';
        } else if (target.kind === 'ops') {
          navigatePath = '/(tabs)/ops';
        } else if (target.id && isValidCoreTargetId(target.id)) {
          const seg = target.kind === 'run' ? 'runs' : 'missions';
          navigatePath = `/${seg}/${encodeURIComponent(target.id)}`;
        }
        if (!navigatePath) {
          return;
        }
        if (target.cellId) {
          const decision = resolveOpenCoreCellSwitch(
            mod,
            target.cellId,
            pairedCells,
            activeCellUrl,
          );
          if (decision.status === 'blocked') {
            setStatusNotice({ message: decision.reason, tone: 'warn' });
            return;
          }
          if (decision.status === 'confirm_prod') {
            setPendingCellSwitch({ targetCell: decision.targetCell, navigatePath });
            return;
          }
          if (decision.status === 'switch') {
            switchCell(decision.targetCell.apiBaseUrl, queryClient);
            setContextNotice(`Switched to ${sanitizeDisplayText(decision.targetCell.displayName)}`);
          }
        }
        router.push(navigatePath as never);
        return;
      }
      if (target.type === 'open_link') {
        if (!orgPolicy.disableExternalLinks && isAllowedModuleExternalUrl(target.url, mod.allowedLinkOrigins)) {
          void Linking.openURL(target.url);
        }
        return;
      }
      setActionError(null);
      setActionStale(false);
      setFieldErrors(undefined);
      setPending({ mod, action, view });
    },
    [activeCellUrl, orgPolicy.disableExternalLinks, pairedCells, queryClient, setContextNotice, switchCell],
  );

  const handleRefreshPending = useCallback(async () => {
    if (!pending || !activeCell || pending.action.target.type !== 'mutate') {
      return;
    }
    try {
      const view = await fetchModuleSlot(pending.mod, slot, {
        cellRegion: activeCell.cellRegion,
        runId: context?.runId,
        missionId: context?.missionId,
        repoPath: context?.repoPath,
        branch: context?.branch,
        state: context?.state,
      });
      const refreshedAction = findActionById(view, pending.action.target.actionId);
      if (!refreshedAction) {
        setActionStale(true);
        setActionError('This action is no longer available on the refreshed view.');
        return;
      }
      setPending({ mod: pending.mod, action: refreshedAction, view });
      setActionStale(false);
      setActionError(null);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setActionStale(true);
      setActionError(err instanceof Error ? err.message : 'Failed to refresh module state.');
    }
  }, [activeCell, context?.branch, context?.missionId, context?.repoPath, context?.runId, context?.state, pending, slot]);

  const handleSubmitAction = useCallback(
    async (inputs: Record<string, string>, reason: string) => {
      if (!pending || pending.action.target.type !== 'mutate') {
        return;
      }
      const mutate = pending.action.target;
      if (!pending.view?.viewEtag) {
        setActionStale(true);
        setActionError('View state token missing. Refresh state before submitting.');
        return;
      }
      try {
        assertNoSensitiveData({ ...inputs, reason });
      } catch (err) {
        if (err instanceof ClientDlpBlockedError) {
          setActionError(err.message);
          return;
        }
        throw err;
      }
      setActionBusy(true);
      setActionError(null);
      setFieldErrors(undefined);
      try {
        const confirmHash = computeDisplayedConfirmHash(
          mutate.actionId,
          mutate.confirmTitle,
          mutate.confirmSummary,
          mutate.params,
        );
        const res = await invokeModuleAction(pending.mod, {
          actionId: mutate.actionId,
          params: mutate.params,
          inputs: Object.keys(inputs).length > 0 ? inputs : undefined,
          reason: reason || undefined,
          expectedViewEtag: pending.view.viewEtag,
          displayedConfirmHash: confirmHash,
          idempotencyKey: generateIdempotencyKey(),
          sourceRunId: context?.runId,
          sourceMissionId: context?.missionId,
        });
        setPending(null);
        if (res.statusMessage) {
          setStatusNotice({ message: sanitizeDisplayText(res.statusMessage), tone: res.tone });
        }
        if (res.refreshView) {
          setReloadTick((t) => t + 1);
        }
        if (res.navigateTo && isValidModuleScreenId(res.navigateTo)) {
          const modId = pending.mod.moduleId ?? pending.mod.id;
          router.push(`/p/ext/${encodeURIComponent(modId)}/${encodeURIComponent(res.navigateTo)}` as never);
        }
      } catch (err) {
        if (err instanceof ModuleApiError) {
          if (err.code === 'FRESH_AUTH_REQUIRED' || err.code === 'PASSKEY_REQUIRED') {
            try {
              if (Platform.OS === 'web' && typeof authAdapter.stepUpWeb === 'function') {
                const outcome = await authAdapter.stepUpWeb({
                  requirePasskey: err.code === 'PASSKEY_REQUIRED',
                  returnPath:
                    typeof window !== 'undefined' && window.location?.pathname
                      ? window.location.pathname
                      : '/ui/inbox',
                });
                if (outcome === 'completed') {
                  setActionError('Re-authenticated. Review details and confirm again.');
                } else if (outcome === 'blocked') {
                  setActionError('Step-up authentication was blocked or timed out.');
                }
              } else {
                await authAdapter.stepUp(pending.mod);
                setActionError('Re-authenticated. Review details and confirm again.');
              }
            } catch (stepErr) {
              setActionError(stepErr instanceof Error ? stepErr.message : 'Step-up failed.');
            }
          } else if (err.code === 'VIEW_STALE' || err.code === 'CONFIRM_MISMATCH') {
            setActionStale(true);
            setActionError('State changed since this view loaded. Refresh to review and re-slide.');
          } else if (err.status === 422 && err.fieldErrors) {
            setFieldErrors(err.fieldErrors);
            setActionError(err.message);
          } else {
            setActionError(err.message);
          }
        } else {
          setActionError(err instanceof Error ? err.message : 'Action failed.');
        }
      } finally {
        setActionBusy(false);
      }
    },
    [context?.missionId, context?.runId, pending],
  );

  const visibleCards = cards.filter((c) => c.status !== 'hidden');
  if (visibleCards.length === 0) {
    return null;
  }

  return (
    <View style={styles.stack}>
      {statusNotice ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[
            styles.compactRow,
            {
              backgroundColor:
                statusNotice.tone === 'danger'
                  ? theme.dangerBg
                  : statusNotice.tone === 'warn'
                    ? theme.warnBg
                    : statusNotice.tone === 'good'
                      ? theme.okBg
                      : theme.surfaceAlt,
              borderColor:
                statusNotice.tone === 'danger'
                  ? theme.danger
                  : statusNotice.tone === 'warn'
                    ? theme.warn
                    : statusNotice.tone === 'good'
                      ? theme.ok
                      : theme.border,
            },
          ]}
        >
          <Text style={[styles.compactText, { color: theme.text }]}>{statusNotice.message}</Text>
          <Pressable accessibilityRole="button" onPress={() => setStatusNotice(null)}>
            <Text style={[styles.openLink, { color: theme.primary }]}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}
      {pendingCellSwitch ? (
        <View style={[styles.compactRow, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
          <Text style={[styles.compactText, { color: theme.warnText }]}>
            Switch to PROD cell {sanitizeDisplayText(pendingCellSwitch.targetCell.displayName)}?
          </Text>
          <Pressable accessibilityRole="button" onPress={() => setPendingCellSwitch(null)}>
            <Text style={[styles.openLink, { color: theme.text }]}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const { targetCell, navigatePath } = pendingCellSwitch;
              setPendingCellSwitch(null);
              switchCell(targetCell.apiBaseUrl, queryClient);
              setContextNotice(`Switched to ${sanitizeDisplayText(targetCell.displayName)}`);
              router.push(navigatePath as never);
            }}
          >
            <Text style={[styles.openLink, { color: theme.danger }]}>Switch &amp; Open</Text>
          </Pressable>
        </View>
      ) : null}
      {visibleCards.map(({ cell, status, view }) => {
        const modId = cell.moduleId ?? cell.id;
        if (status === 'loading') {
          return (
            <View
              key={cell.logicalKey ?? cell.apiBaseUrl}
              style={[styles.skeleton, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
            />
          );
        }
        if (status === 'needs_auth') {
          return (
            <View
              key={cell.logicalKey ?? cell.apiBaseUrl}
              style={[styles.compactRow, { backgroundColor: theme.surfaceAlt, borderColor: theme.warn }]}
            >
              <Text style={[styles.compactText, { color: theme.text }]} numberOfLines={1}>
                Available: {sanitizeDisplayText(cell.displayName)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleSignIn(cell)}
              >
                <Text style={[styles.openLink, { color: theme.primary }]}>Sign in</Text>
              </Pressable>
            </View>
          );
        }
        if (status === 'unavailable') {
          return (
            <View
              key={cell.logicalKey ?? cell.apiBaseUrl}
              style={[styles.compactRow, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
            >
              <Text style={[styles.compactText, { color: theme.textMuted }]} numberOfLines={1}>
                {sanitizeDisplayText(cell.displayName)} · Temporarily unavailable
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setReloadTick((t) => t + 1)}
              >
                <Text style={[styles.openLink, { color: theme.primary }]}>Retry</Text>
              </Pressable>
            </View>
          );
        }

        return (
          <SlotErrorBoundary
            key={cell.logicalKey ?? cell.apiBaseUrl}
            fallbackLabel={`${sanitizeDisplayText(cell.displayName)} slot failed to render.`}
          >
            <View
              style={[styles.card, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
            >
              <View style={styles.header}>
                <Text style={[styles.title, { color: theme.text }]}>
                  {sanitizeDisplayText(view?.title ?? cell.displayName)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/p/ext/${encodeURIComponent(modId)}/overview` as never)}
                >
                  <Text style={[styles.openLink, { color: theme.primary }]}>Open</Text>
                </Pressable>
              </View>
              {view ? (
                <BlockRenderer
                  blocks={view.blocks}
                  disableExternalLinks={Boolean(orgPolicy.disableExternalLinks)}
                  disableClipboard={Boolean(orgPolicy.disableClipboard)}
                  onAction={(action) => handleAction(cell, view, action)}
                />
              ) : null}
            </View>
          </SlotErrorBoundary>
        );
      })}

      <ParameterSheet
        visible={pending !== null}
        action={pending?.action ?? null}
        moduleAttribution={
          pending ? `${pending.mod.displayName}${pending.mod.ownerTeam ? ` · ${pending.mod.ownerTeam}` : ''}` : undefined
        }
        busy={actionBusy}
        stale={actionStale}
        errorMessage={actionError}
        fieldErrors={fieldErrors}
        onRefreshState={() => void handleRefreshPending()}
        onCancel={() => setPending(null)}
        onSubmit={handleSubmitAction}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 10,
  },
  skeleton: {
    height: 48,
    borderWidth: 1,
    borderRadius: 10,
  },
  compactRow: {
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  compactText: {
    fontSize: 12,
    flex: 1,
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
  fallbackBox: {
    borderWidth: 1,
    borderColor: '#94a3b8',
    borderRadius: 10,
    padding: 10,
  },
  fallbackText: {
    fontSize: 12,
    color: '#64748b',
  },
});
