import type { Timestamp } from '@bufbuild/protobuf/wkt';
import type { Environment } from '../gen/diverge/v1alpha1/environment_pb';

export type EnvironmentAlertKind = 'failed' | 'degraded' | 'expiring';

export interface EnvironmentAlertItem {
  env: Environment;
  kind: EnvironmentAlertKind;
  expiresInMs: number | null;
}

export const EXPIRING_SOON_MS = 2 * 60 * 60 * 1000;

const SEVERITY_ORDER: Record<EnvironmentAlertKind, number> = {
  failed: 0,
  degraded: 1,
  expiring: 2,
};

export function timestampToMs(ts?: Timestamp): number | null {
  if (!ts) {
    return null;
  }
  const ms = Number(ts.seconds) * 1000 + Math.floor(ts.nanos / 1_000_000);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function classifyEnvironmentAlert(
  env: Environment,
  nowMs = Date.now(),
): EnvironmentAlertItem | null {
  const phase = (env.status?.phase ?? '').trim().toUpperCase();
  const expiresMs = timestampToMs(env.status?.expiresAt);
  const expiresInMs = expiresMs !== null ? expiresMs - nowMs : null;

  if (phase === 'FAILED' || phase === 'ERROR') {
    return { env, kind: 'failed', expiresInMs };
  }
  if (
    phase === 'DEGRADED' ||
    phase === 'WARNING' ||
    phase === 'UNHEALTHY' ||
    phase === 'CRASHLOOPBACKOFF'
  ) {
    return { env, kind: 'degraded', expiresInMs };
  }
  if (expiresInMs !== null && expiresInMs <= EXPIRING_SOON_MS) {
    return { env, kind: 'expiring', expiresInMs };
  }
  return null;
}

export function collectEnvironmentAlerts(
  environments: Environment[],
  nowMs = Date.now(),
): EnvironmentAlertItem[] {
  const items: EnvironmentAlertItem[] = [];
  for (const env of environments) {
    const item = classifyEnvironmentAlert(env, nowMs);
    if (item) {
      items.push(item);
    }
  }
  items.sort((a, b) => {
    const sev = SEVERITY_ORDER[a.kind] - SEVERITY_ORDER[b.kind];
    if (sev !== 0) {
      return sev;
    }
    if (a.expiresInMs !== null && b.expiresInMs !== null) {
      return a.expiresInMs - b.expiresInMs;
    }
    return a.env.name.localeCompare(b.env.name);
  });
  return items;
}

export function formatExpiryHint(expiresInMs: number | null): string {
  if (expiresInMs === null) {
    return '';
  }
  if (expiresInMs <= 0) {
    return 'Expired';
  }
  const minutes = Math.max(1, Math.round(expiresInMs / 60_000));
  if (minutes < 60) {
    return `Expires in ${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem > 0 ? `Expires in ${hours}h ${rem}m` : `Expires in ${hours}h`;
}

export function alertLabel(kind: EnvironmentAlertKind): string {
  switch (kind) {
    case 'failed':
      return 'FAILED';
    case 'degraded':
      return 'DEGRADED';
    case 'expiring':
      return 'EXPIRING';
  }
}
