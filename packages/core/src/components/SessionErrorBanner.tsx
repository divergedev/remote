import React from 'react';
import { Platform } from 'react-native';
import { authAdapter } from '../api/auth';
import { isTrustedConfirmationUrl } from '../api/errors';
import { useSessionStore } from '../stores/session-store';
import { ConnectionBanner } from './ConnectionBanner';

export interface SessionErrorBannerProps {
  plane?: string;
  sessionRefreshUrl?: string;
  cellRegion?: string;
  onRefresh?: () => Promise<unknown>;
}

export function SessionErrorBanner({
  plane,
  sessionRefreshUrl = '',
  cellRegion = '',
  onRefresh,
}: SessionErrorBannerProps) {
  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCell = useSessionStore((s) => s.getActiveCell());
  const normalizedPlane = plane?.trim().toLowerCase();
  const activePlaneCell = useSessionStore((s) =>
    normalizedPlane ? s.getActiveCellForPlane(normalizedPlane) : s.getActiveCell(),
  );
  const errorsByKey = useSessionStore((s) => s.errorsByKey);
  const lastError = useSessionStore((s) => s.lastError);
  const clearErrorForKey = useSessionStore((s) => s.clearErrorForKey);
  const setLastError = useSessionStore((s) => s.setLastError);

  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(errorsByKey, key);

  let visibleError = null as typeof lastError;
  let visibleErrorKey: string | null = null;
  if (normalizedPlane) {
    if (activePlaneCell && hasOwn(activePlaneCell.apiBaseUrl)) {
      const candidate = errorsByKey[activePlaneCell.apiBaseUrl];
      if ((candidate.plane ?? 'converge').trim().toLowerCase() === normalizedPlane) {
        visibleError = candidate;
        visibleErrorKey = activePlaneCell.apiBaseUrl;
      }
    }
    if (!visibleError && hasOwn(normalizedPlane)) {
      const candidate = errorsByKey[normalizedPlane];
      if ((candidate.plane ?? 'converge').trim().toLowerCase() === normalizedPlane) {
        visibleError = candidate;
        visibleErrorKey = normalizedPlane;
      }
    }
    if (!visibleError && !activePlaneCell) {
      for (const [key, err] of Object.entries(errorsByKey)) {
        if ((err.plane ?? 'converge').trim().toLowerCase() === normalizedPlane) {
          visibleError = err;
          visibleErrorKey = key;
          break;
        }
      }
    }
    if (
      !visibleError &&
      lastError &&
      (lastError.plane ?? 'converge').trim().toLowerCase() === normalizedPlane &&
      (!activePlaneCell || !lastError.cellUrl || lastError.cellUrl === activePlaneCell.apiBaseUrl)
    ) {
      visibleError = lastError;
      visibleErrorKey = lastError.cellUrl || normalizedPlane;
    }
  } else if (activeCell && hasOwn(activeCell.apiBaseUrl)) {
    visibleError = errorsByKey[activeCell.apiBaseUrl];
    visibleErrorKey = activeCell.apiBaseUrl;
  } else if (lastError) {
    visibleError = lastError;
    visibleErrorKey = lastError.cellUrl || (lastError.plane ?? 'converge').trim().toLowerCase();
  }

  const errorPlane = (visibleError?.plane ?? 'converge').trim().toLowerCase();
  const targetCell = visibleError?.cellUrl
    ? (pairedCells.find((c) => c.apiBaseUrl === visibleError.cellUrl) ?? null)
    : visibleError?.plane
      ? (activePlaneCell ??
          pairedCells.find(
            (c) => (c.plane ?? 'converge').trim().toLowerCase() === errorPlane,
          ) ??
          null)
      : activeCell;

  const clearVisibleError = () => {
    if (visibleErrorKey) {
      clearErrorForKey(visibleErrorKey);
    } else {
      setLastError(null);
    }
  };

  const resolveTrustedWebUrl = (): string => {
    if (typeof window === 'undefined') {
      return '';
    }
    const allowedOrigin = targetCell?.webBaseUrl || window.location.origin;
    const allowInsecureLoopback = window.location.protocol === 'http:';
    const candidate = visibleError?.confirmationUrl;
    if (
      candidate &&
      errorPlane !== 'module' &&
      isTrustedConfirmationUrl(candidate, {
        allowedOrigin,
        plane: errorPlane,
        allowInsecureLoopback,
      })
    ) {
      return candidate;
    }
    if (
      sessionRefreshUrl &&
      isTrustedConfirmationUrl(sessionRefreshUrl, {
        allowedOrigin,
        plane: errorPlane,
        allowInsecureLoopback,
      })
    ) {
      return sessionRefreshUrl;
    }
    return window.location.origin;
  };

  const handleBannerAction = async () => {
    if (!visibleError) {
      return;
    }
    if (visibleError.requiresStepUp && errorPlane === 'module') {
      clearVisibleError();
      await onRefresh?.();
      return;
    }
    if (visibleError.requiresStepUp && Platform.OS === 'web') {
      const trustedUrl = resolveTrustedWebUrl();
      const fallbackCell = {
        id: 'web',
        plane: normalizedPlane ?? 'converge',
        apiBaseUrl: typeof window !== 'undefined' ? window.location.origin : '',
        webBaseUrl: trustedUrl,
        universalLinkHost: '',
        issuer: '',
        mobileClientId: '',
        scopes: [],
        redirectUri: '',
        cellRegion,
        displayName: '',
      };
      void authAdapter.stepUp({
        ...(targetCell ?? fallbackCell),
        webBaseUrl: trustedUrl,
      });
      return;
    }
    if (visibleError.requiresStepUp && targetCell) {
      try {
        await authAdapter.stepUp(targetCell);
        clearVisibleError();
        await onRefresh?.();
      } catch {
        // Keep alert visible on failed/canceled step-up.
      }
      return;
    }
    clearVisibleError();
    await onRefresh?.();
  };

  return (
    <ConnectionBanner
      error={visibleError}
      onAction={() => void handleBannerAction()}
      onDismiss={clearVisibleError}
    />
  );
}
