import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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
  type PluginRouteProps,
} from '@divergedev/remote-core';
import {
  fetchModuleScreen,
  generateIdempotencyKey,
  invokeModuleAction,
  isAllowedModuleExternalUrl,
  isValidCoreTargetId,
  isValidModuleScreenId,
  ModuleApiError,
} from '../client';
import { computeDisplayedConfirmHash } from '../confirm-hash';
import { BlockRenderer } from '../components/BlockRenderer';
import { ParameterSheet } from '../components/ParameterSheet';
import { RESERVED_ROUTER_KEYS, type ActionItem, type ViewResponse } from '../types';

function sanitizeFilterParams(raw: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (RESERVED_ROUTER_KEYS.has(k) || k.startsWith('__internal')) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

function findMutateAction(view: ViewResponse | null, actionId: string): ActionItem | null {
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

export function ModuleScreen({ params }: PluginRouteProps) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const moduleId = params.moduleId ?? '';
  const screenId = params.screenId || 'overview';
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const switchCell = useSessionStore((s) => s.switchCell);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const orgPolicy = useSessionStore((s) => s.orgPolicy);
  const moduleAuthStatus = useSessionStore((s) => s.moduleAuthStatus);
  const setModuleAuthStatus = useSessionStore((s) => s.setModuleAuthStatus);
  const activeModule = modules.find((m) => (m.moduleId ?? m.id) === moduleId) ?? null;
  const activeLogicalKey = activeModule ? (activeModule.logicalKey || logicalKeyFor(activeModule)) : '';

  const [view, setView] = useState<ViewResponse | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [appliedFilters, setAppliedFilters] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; tone: 'good' | 'warn' | 'danger' | 'neutral' } | null>(null);
  const [pendingAction, setPendingAction] = useState<ActionItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionStale, setActionStale] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | undefined>(undefined);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadScreen = useCallback(async (overrideParams?: Record<string, string>): Promise<ViewResponse | null> => {
    if (!activeModule) {
      return null;
    }
    const queryParams = sanitizeFilterParams(overrideParams ?? appliedFilters);
    try {
      assertNoSensitiveData(queryParams);
    } catch (err) {
      if (err instanceof ClientDlpBlockedError) {
        setError(err.message);
        return null;
      }
      throw err;
    }

    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setError(null);
    setNeedsSignIn(false);
    try {
      const next = await fetchModuleScreen(activeModule, screenId, queryParams, {
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) {
        return null;
      }
      setView(next);
      setModuleAuthStatus(activeLogicalKey, 'connected');
      return next;
    } catch (err) {
      if (seq !== loadSeqRef.current || controller.signal.aborted) {
        return null;
      }
      if (err instanceof ModuleApiError) {
        if (err.status === 401) {
          setModuleAuthStatus(activeLogicalKey, 'needs_sign_in');
          setNeedsSignIn(true);
        }
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load module screen.');
      }
      return null;
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [activeLogicalKey, activeModule, appliedFilters, screenId, setModuleAuthStatus]);

  useEffect(() => {
    void loadScreen();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadScreen]);

  const handleSignIn = useCallback(async () => {
    if (!activeModule) return;
    try {
      await authAdapter.signIn(activeModule);
      setModuleAuthStatus(activeLogicalKey, 'connected');
      setNeedsSignIn(false);
      await loadScreen();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was canceled.');
    }
  }, [activeLogicalKey, activeModule, loadScreen, setModuleAuthStatus]);

  const handleAction = useCallback(
    (action: ActionItem) => {
      if (!activeModule) {
        return;
      }
      const target = action.target;
      if (target.type === 'navigate') {
        if (isValidModuleScreenId(target.screenId)) {
          router.push(`/p/ext/${encodeURIComponent(moduleId)}/${encodeURIComponent(target.screenId)}` as never);
        }
        return;
      }
      if (target.type === 'open_core') {
        if (target.cellId) {
          const targetCell = pairedCells.find(
            (c) =>
              (c.plane ?? 'converge').trim().toLowerCase() !== 'module' &&
              (c.cellId ?? c.id).toLowerCase() === target.cellId!.toLowerCase(),
          );
          if (targetCell) {
            switchCell(targetCell.apiBaseUrl, queryClient);
          }
        }
        if (target.kind === 'inbox') {
          router.push('/(tabs)/inbox' as never);
        } else if (target.kind === 'ops') {
          router.push('/(tabs)/ops' as never);
        } else if (target.id && isValidCoreTargetId(target.id)) {
          const seg = target.kind === 'run' ? 'runs' : 'missions';
          router.push(`/${seg}/${encodeURIComponent(target.id)}` as never);
        }
        return;
      }
      if (target.type === 'open_link') {
        if (
          !orgPolicy.disableExternalLinks &&
          isAllowedModuleExternalUrl(target.url, activeModule.allowedLinkOrigins)
        ) {
          void Linking.openURL(target.url);
        } else {
          setNotice({ message: 'External link blocked by policy or origin allowlist.', tone: 'warn' });
        }
        return;
      }
      setActionError(null);
      setActionStale(false);
      setFieldErrors(undefined);
      setPendingAction(action);
    },
    [activeModule, moduleId, orgPolicy.disableExternalLinks, pairedCells, queryClient, switchCell],
  );

  const handleRefreshSheetState = useCallback(async () => {
    if (!pendingAction || pendingAction.target.type !== 'mutate') {
      return;
    }
    const nextView = await loadScreen();
    if (nextView) {
      const updated = findMutateAction(nextView, pendingAction.target.actionId);
      if (updated) {
        setPendingAction(updated);
      }
      setActionStale(false);
      setActionError(null);
    }
  }, [loadScreen, pendingAction]);

  const handleSubmitAction = useCallback(
    async (inputs: Record<string, string>, reason: string) => {
      if (!activeModule || !pendingAction || pendingAction.target.type !== 'mutate') {
        return;
      }
      const mutate = pendingAction.target;
      if (!view?.viewEtag) {
        setActionStale(true);
        setActionError('View state token is missing. Refresh the screen before submitting.');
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
        const res = await invokeModuleAction(activeModule, {
          actionId: mutate.actionId,
          params: mutate.params,
          inputs: Object.keys(inputs).length > 0 ? inputs : undefined,
          reason: reason || undefined,
          expectedViewEtag: view.viewEtag,
          displayedConfirmHash: confirmHash,
          idempotencyKey: generateIdempotencyKey(),
        });
        setPendingAction(null);
        setActionStale(false);
        setNotice({ message: sanitizeDisplayText(res.statusMessage), tone: res.tone });
        if (res.refreshView) {
          await loadScreen();
        }
        if (res.navigateTo && isValidModuleScreenId(res.navigateTo)) {
          router.push(`/p/ext/${encodeURIComponent(moduleId)}/${encodeURIComponent(res.navigateTo)}` as never);
        }
      } catch (err) {
        if (err instanceof ModuleApiError) {
          if (err.code === 'FRESH_AUTH_REQUIRED' || err.code === 'PASSKEY_REQUIRED') {
            try {
              if (Platform.OS === 'web' && typeof authAdapter.stepUpWeb === 'function') {
                const outcome = await authAdapter.stepUpWeb({
                  requirePasskey: err.code === 'PASSKEY_REQUIRED',
                  returnPath: typeof window !== 'undefined' ? window.location.pathname : '/ui/inbox',
                });
                if (outcome === 'completed') {
                  setActionError('Re-authenticated. Review details and slide again.');
                } else if (outcome === 'blocked') {
                  setActionError('Step-up authentication was blocked or timed out.');
                }
              } else {
                await authAdapter.stepUp(activeModule);
                setActionError('Re-authenticated. Review details and slide again.');
              }
            } catch (stepErr) {
              setActionError(stepErr instanceof Error ? stepErr.message : 'Step-up authentication failed.');
            }
          } else if (err.code === 'VIEW_STALE' || err.code === 'CONFIRM_MISMATCH') {
            // Preserve dirty inputs inside ParameterSheet; disable SlideToConfirm until user refreshes.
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
    [activeModule, loadScreen, moduleId, pendingAction, view?.viewEtag],
  );

  if (!activeModule) {
    return (
      <View style={[styles.container, styles.center, { backgroundColor: theme.bg }]}>
        <Text style={[styles.title, { color: theme.text }]}>Module not found</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Module &ldquo;{sanitizeDisplayText(moduleId)}&rdquo; is not bound to the active cell.
        </Text>
      </View>
    );
  }

  const showSignIn = needsSignIn || moduleAuthStatus[activeLogicalKey] === 'needs_sign_in';

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={[styles.title, { color: theme.text }]}>
              {sanitizeDisplayText(view?.title ?? activeModule.displayName)}
            </Text>
            {view?.subtitle ? (
              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                {sanitizeDisplayText(view.subtitle)}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => void loadScreen()}
            style={[styles.refreshBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
          >
            <Text style={[styles.refreshText, { color: theme.text }]}>
              {loading ? '...' : 'Refresh'}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.metaBar}
          contentContainerStyle={styles.metaBarContent}
        >
          <Text style={[styles.metaChip, { color: theme.textMuted, backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
            {sanitizeDisplayText(activeModule.ownerTeam ?? activeModule.displayName)} · {sanitizeDisplayText(activeModule.cellRegion)}
          </Text>
          {view?.generatedAt ? (
            <Text style={[styles.metaChip, { color: theme.textMuted, backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              Updated {sanitizeDisplayText(view.generatedAt)}
            </Text>
          ) : null}
        </ScrollView>

        {activeModule.sunsetAt ? (
          <View style={[styles.noticeBox, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
            <Text style={[styles.noticeText, { color: theme.warnText }]}>
              Deprecated (sunset {sanitizeDisplayText(activeModule.sunsetAt)})
              {activeModule.migrationMessage ? `: ${sanitizeDisplayText(activeModule.migrationMessage)}` : ''}
            </Text>
          </View>
        ) : null}

        {notice ? (
          <View
            style={[
              styles.noticeBox,
              {
                backgroundColor:
                  notice.tone === 'danger'
                    ? theme.dangerBg
                    : notice.tone === 'warn'
                      ? theme.warnBg
                      : notice.tone === 'good'
                        ? theme.okBg
                        : theme.surfaceAlt,
                borderColor:
                  notice.tone === 'danger'
                    ? theme.danger
                    : notice.tone === 'warn'
                      ? theme.warn
                      : notice.tone === 'good'
                        ? theme.ok
                        : theme.border,
              },
            ]}
          >
            <Text style={[styles.noticeText, { color: theme.text }]}>{notice.message}</Text>
          </View>
        ) : null}

        {showSignIn ? (
          <View style={[styles.noticeBox, styles.signInRow, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
            <Text style={[styles.noticeText, { color: theme.warnText, flex: 1 }]}>
              Sign in required to load {sanitizeDisplayText(activeModule.displayName)}.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sign in to ${sanitizeDisplayText(activeModule.displayName)}`}
              onPress={() => void handleSignIn()}
              style={[styles.signInBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
            >
              <Text style={[styles.signInText, { color: theme.primaryText }]}>Sign in</Text>
            </Pressable>
          </View>
        ) : null}

        {error && !showSignIn ? (
          <View style={[styles.noticeBox, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
            <Text style={[styles.noticeText, { color: theme.dangerText }]}>
              {sanitizeDisplayText(error)}
            </Text>
          </View>
        ) : null}

        {view ? (
          <BlockRenderer
            blocks={view.blocks}
            filterValues={filterValues}
            disableExternalLinks={Boolean(orgPolicy.disableExternalLinks)}
            disableClipboard={Boolean(orgPolicy.disableClipboard)}
            onFilterChange={(name, value, immediate) => {
              const next = { ...filterValues, [name]: value };
              setFilterValues(next);
              if (immediate) {
                setAppliedFilters(next);
              }
            }}
            onFilterSubmit={() => {
              setAppliedFilters({ ...filterValues });
            }}
            onAction={handleAction}
          />
        ) : loading ? (
          <Text style={[styles.subtitle, { color: theme.textMuted }]}>Loading module view...</Text>
        ) : null}
      </ScrollView>

      <ParameterSheet
        visible={pendingAction !== null}
        action={pendingAction}
        moduleAttribution={`${activeModule.displayName}${activeModule.ownerTeam ? ` · ${activeModule.ownerTeam}` : ''}`}
        busy={actionBusy}
        stale={actionStale}
        errorMessage={actionError}
        fieldErrors={fieldErrors}
        onRefreshState={() => void handleRefreshSheetState()}
        onCancel={() => {
          setPendingAction(null);
          setActionStale(false);
        }}
        onSubmit={handleSubmitAction}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    gap: 8,
  },
  content: {
    padding: 16,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
  },
  metaBar: {
    maxHeight: 32,
  },
  metaBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 11,
    fontWeight: '600',
    overflow: 'hidden',
  },
  refreshBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  refreshText: {
    fontSize: 12,
    fontWeight: '700',
  },
  noticeBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  noticeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  signInRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  signInBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  signInText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
