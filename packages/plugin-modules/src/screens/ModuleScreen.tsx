import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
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
import type { ActionTarget, MutateActionTarget, ViewResponse } from '../types';

export function ModuleScreen({ params }: PluginRouteProps) {
  const theme = useTheme();
  const moduleId = params.moduleId ?? '';
  const screenId = params.screenId || 'overview';
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const modules = useMemo(
    () => useSessionStore.getState().getModulesForActiveCell(),
    [pairedCells, activeCellUrl],
  );
  const orgPolicy = useSessionStore((s) => s.orgPolicy);
  const setModuleAuthStatus = useSessionStore((s) => s.setModuleAuthStatus);
  const activeModule = modules.find((m) => (m.moduleId ?? m.id) === moduleId) ?? null;

  const [view, setView] = useState<ViewResponse | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' } | null>(null);
  const [pendingAction, setPendingAction] = useState<MutateActionTarget | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | undefined>(undefined);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadScreen = useCallback(async () => {
    if (!activeModule) {
      return;
    }
    const lKey = activeModule.logicalKey || logicalKeyFor(activeModule);
    try {
      assertNoSensitiveData(filterValues);
    } catch (err) {
      if (err instanceof ClientDlpBlockedError) {
        setError(err.message);
        return;
      }
      throw err;
    }

    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setError(null);
    try {
      const next = await fetchModuleScreen(activeModule, screenId, filterValues, {
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) {
        return;
      }
      setView(next);
      setModuleAuthStatus(lKey, 'connected');
    } catch (err) {
      if (seq !== loadSeqRef.current || controller.signal.aborted) {
        return;
      }
      if (err instanceof ModuleApiError) {
        if (err.status === 401) {
          setModuleAuthStatus(lKey, 'needs_sign_in');
        }
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load module screen.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [activeModule, filterValues, screenId, setModuleAuthStatus]);

  useEffect(() => {
    void loadScreen();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadScreen]);

  const handleAction = useCallback(
    (action: ActionTarget) => {
      if (!activeModule) {
        return;
      }
      if (action.kind === 'open_screen') {
        if (isValidModuleScreenId(action.screenId)) {
          router.push(`/p/modules/${encodeURIComponent(moduleId)}/${encodeURIComponent(action.screenId)}` as never);
        }
        return;
      }
      if (action.kind === 'open_core') {
        if (isValidCoreTargetId(action.id)) {
          const seg = action.target === 'run' ? 'runs' : action.target === 'mission' ? 'missions' : 'incidents';
          router.push(`/${seg}/${encodeURIComponent(action.id)}` as never);
        }
        return;
      }
      if (action.kind === 'open_external') {
        if (
          !orgPolicy.disableExternalLinks &&
          isAllowedModuleExternalUrl(action.url, activeModule.allowedLinkOrigins)
        ) {
          void Linking.openURL(action.url);
        } else {
          setNotice({ message: 'External link blocked by policy or origin allowlist.', tone: 'warn' });
        }
        return;
      }
      setActionError(null);
      setFieldErrors(undefined);
      setPendingAction(action);
    },
    [activeModule, moduleId, orgPolicy.disableExternalLinks],
  );

  const handleSubmitAction = useCallback(
    async (inputs: Record<string, string>, reason: string) => {
      if (!activeModule || !pendingAction) {
        return;
      }
      if (!view?.viewEtag) {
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
          pendingAction.actionId,
          pendingAction.confirmTitle,
          pendingAction.confirmSummary,
          pendingAction.params,
        );
        const res = await invokeModuleAction(activeModule, {
          actionId: pendingAction.actionId,
          params: pendingAction.params,
          inputs: Object.keys(inputs).length > 0 ? inputs : undefined,
          reason: reason || undefined,
          expectedViewEtag: view.viewEtag,
          displayedConfirmHash: confirmHash,
          idempotencyKey: generateIdempotencyKey(),
        });
        setPendingAction(null);
        setNotice({ message: sanitizeDisplayText(res.statusMessage), tone: res.tone });
        if (res.refreshView) {
          await loadScreen();
        }
        if (res.navigateTo && isValidModuleScreenId(res.navigateTo)) {
          router.push(`/p/modules/${encodeURIComponent(moduleId)}/${encodeURIComponent(res.navigateTo)}` as never);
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
                  setActionError('Re-authenticated. Review details and confirm again.');
                } else if (outcome === 'blocked') {
                  setActionError('Step-up authentication was blocked or timed out.');
                }
              } else {
                await authAdapter.stepUp(activeModule);
                setActionError('Re-authenticated. Review details and confirm again.');
              }
            } catch (stepErr) {
              setActionError(stepErr instanceof Error ? stepErr.message : 'Step-up authentication failed.');
            }
          } else if (err.code === 'VIEW_STALE' || err.code === 'CONFIRM_MISMATCH') {
            setActionError('State changed since this view loaded. Refreshed — please review and confirm again.');
            await loadScreen();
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
                      : notice.tone === 'ok'
                        ? theme.okBg
                        : theme.surfaceAlt,
                borderColor:
                  notice.tone === 'danger'
                    ? theme.danger
                    : notice.tone === 'warn'
                      ? theme.warn
                      : notice.tone === 'ok'
                        ? theme.ok
                        : theme.border,
              },
            ]}
          >
            <Text style={[styles.noticeText, { color: theme.text }]}>{notice.message}</Text>
          </View>
        ) : null}

        {error ? (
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
            onFilterChange={(k, v) => setFilterValues((prev) => ({ ...prev, [k]: v }))}
            onAction={handleAction}
          />
        ) : loading ? (
          <Text style={[styles.subtitle, { color: theme.textMuted }]}>Loading module view...</Text>
        ) : null}
      </ScrollView>

      <ParameterSheet
        visible={pendingAction !== null}
        action={pendingAction}
        busy={actionBusy}
        errorMessage={actionError}
        fieldErrors={fieldErrors}
        onCancel={() => setPendingAction(null)}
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
    gap: 12,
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
});
