import type { CellConfig } from '../types/cell';
import { checkTextForSensitiveData } from '../utils/dlp-guard.ts';

export type DeepLinkResult =
  | {
      ok: true;
      cell: CellConfig;
      targetPath: string;
      params?: Record<string, string>;
    }
  | { ok: false; error: string };

const EXACT_ROUTES: Record<string, string> = {
  '/inbox': '/(tabs)/inbox',
  '/missions': '/(tabs)/missions',
  '/floor': '/(tabs)/floor',
  '/catalog': '/(tabs)/catalog',
  '/ops': '/(tabs)/ops',
  '/pair': '/pair',
};

export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const PLUGIN_SEGMENT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_QUERY_KEYS = 8;
const MAX_QUERY_VAL_LEN = 128;
const BIDI_AND_CONTROL_RE =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;
const BIDI_AND_CONTROL_GLOBAL_RE =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g;
const FORBIDDEN_QUERY_KEYS = new Set([
  'pluginid',
  'path',
  'screen',
  'params',
  'cell',
  'targetunverified',
  'id',
  '__proto__',
  'constructor',
  'prototype',
]);

function normalizeTargetPath(rawPathname: string): string | null {
  if (!rawPathname || !rawPathname.startsWith('/')) {
    return null;
  }
  if (rawPathname.includes('..') || rawPathname.includes('\\') || rawPathname.includes('//')) {
    return null;
  }

  let normalized = rawPathname;
  if (normalized.startsWith('/ui/')) {
    normalized = normalized.slice(3);
  } else if (normalized.startsWith('/u/')) {
    normalized = normalized.slice(2);
  } else if (normalized === '/ui' || normalized === '/u') {
    return '/(tabs)/inbox';
  }

  if (normalized.endsWith('/') && normalized.length > 1) {
    normalized = normalized.slice(0, -1);
  }
  if (normalized === '/') {
    return '/(tabs)/inbox';
  }
  if (normalized in EXACT_ROUTES) {
    return EXACT_ROUTES[normalized];
  }

  if (normalized.startsWith('/p/')) {
    const rest = normalized.slice(3);
    const segments = rest.split('/');
    if (segments.length < 2) {
      return null;
    }
    if (!PLUGIN_ID_RE.test(segments[0])) {
      return null;
    }
    for (const seg of segments) {
      if (!seg || seg.includes('.') || !PLUGIN_SEGMENT_RE.test(seg)) {
        return null;
      }
    }
    return `/p/${segments.join('/')}`;
  }

  for (const prefix of ['/missions/', '/runs/', '/incidents/']) {
    if (normalized.startsWith(prefix)) {
      const rawId = normalized.slice(prefix.length);
      if (!rawId) {
        return null;
      }
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawId);
      } catch {
        return null;
      }
      if (
        decoded &&
        !BIDI_AND_CONTROL_RE.test(decoded) &&
        !decoded.includes('/') &&
        !decoded.includes('.') &&
        !/\s/.test(decoded)
      ) {
        return `${prefix}${encodeURIComponent(decoded)}`;
      }
      return null;
    }
  }

  return null;
}

function sanitizeQueryParams(
  searchParams: URLSearchParams,
): { ok: true; params?: Record<string, string> } | { ok: false; error: string } {
  const entries = Array.from(searchParams.entries());
  if (entries.length === 0) {
    return { ok: true };
  }
  if (entries.length > MAX_QUERY_KEYS) {
    return { ok: false, error: `Deep link exceeds maximum of ${MAX_QUERY_KEYS} query parameters.` };
  }
  const clean: Record<string, string> = Object.create(null);
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim();
    const lowerKey = key.toLowerCase();
    if (
      !key ||
      FORBIDDEN_QUERY_KEYS.has(lowerKey) ||
      /^__internal/i.test(key) ||
      !PLUGIN_SEGMENT_RE.test(lowerKey)
    ) {
      return { ok: false, error: `Deep link query parameter "${key}" is forbidden.` };
    }
    const stripped = rawValue.replace(BIDI_AND_CONTROL_GLOBAL_RE, '').trim();
    if (stripped.length > MAX_QUERY_VAL_LEN) {
      return {
        ok: false,
        error: `Deep link query parameter "${key}" exceeds ${MAX_QUERY_VAL_LEN} characters.`,
      };
    }
    const violations = checkTextForSensitiveData(stripped);
    if (violations.length > 0) {
      return {
        ok: false,
        error: `Deep link query parameter "${key}" blocked by sensitive data policy.`,
      };
    }
    clean[key] = stripped;
  }
  return { ok: true, params: clean };
}

function originHost(urlOrHost: string): string {
  try {
    return new URL(urlOrHost).host.toLowerCase();
  } catch {
    return urlOrHost.trim().toLowerCase();
  }
}

/**
 * Origin-first deep-link resolution:
 * 1. Match the link's host/origin against paired non-module cells BEFORE looking at the target ID.
 * 2. Validate that the path is strictly allowlisted (no traversal, no multi-segment injection).
 * 3. Sanitize and bound query parameters (null-prototype, <= 8 keys, DLP-checked).
 */
export function resolveOriginFirstDeepLink(rawUrl: string, pairedCells: CellConfig[]): DeepLinkResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty deep link URL.' };
  }
  const schemeSep = trimmed.indexOf('://');
  if (schemeSep === -1) {
    return { ok: false, error: 'Malformed deep link URL.' };
  }
  const afterScheme = trimmed.slice(schemeSep + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart !== -1) {
    const rawPathPart = afterScheme.slice(pathStart).split(/[?#]/, 1)[0];
    if (
      rawPathPart.includes('..') ||
      /%2e%2e/i.test(rawPathPart) ||
      rawPathPart.includes('\\') ||
      rawPathPart.includes('//')
    ) {
      return { ok: false, error: 'Deep link path contains forbidden traversal or double-slash segment.' };
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Malformed deep link URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Deep links must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Deep link must not contain embedded credentials.' };
  }
  if (parsed.pathname === '/auth/mobile/callback') {
    return { ok: false, error: 'OAuth callback handled by auth session.' };
  }

  const linkHost = parsed.host.toLowerCase();
  const eligibleCells = pairedCells.filter(
    (c) => (c.plane ?? 'converge').trim().toLowerCase() !== 'module',
  );
  const matchedCells = eligibleCells.filter(
    (c) =>
      c.universalLinkHost.toLowerCase() === linkHost ||
      originHost(c.webBaseUrl) === linkHost ||
      originHost(c.apiBaseUrl) === linkHost,
  );
  if (matchedCells.length === 0) {
    return { ok: false, error: `No paired cell matches host "${linkHost}".` };
  }
  let matchedCell = matchedCells[0];
  if (matchedCells.length > 1) {
    const exactOriginMatches = matchedCells.filter(
      (c) => originHost(c.apiBaseUrl) === linkHost || originHost(c.webBaseUrl) === linkHost,
    );
    if (exactOriginMatches.length !== 1) {
      return { ok: false, error: `Ambiguous deep link host "${linkHost}" matches multiple paired cells.` };
    }
    matchedCell = exactOriginMatches[0];
  }

  const targetPath = normalizeTargetPath(parsed.pathname);
  if (!targetPath) {
    return { ok: false, error: `Unsupported deep link path "${parsed.pathname}".` };
  }

  const sanitized = sanitizeQueryParams(parsed.searchParams);
  if (!sanitized.ok) {
    return sanitized;
  }

  if (sanitized.params) {
    return {
      ok: true,
      cell: matchedCell,
      targetPath,
      params: sanitized.params,
    };
  }

  return {
    ok: true,
    cell: matchedCell,
    targetPath,
  };
}
