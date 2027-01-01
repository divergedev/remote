import { Code, ConnectError } from '@connectrpc/connect';
import { ClientDlpBlockedError } from '../utils/dlp-guard';

export type ConvergeErrorKind =
  | 'NETBIRD_OR_CELL_UNREACHABLE'
  | 'REDIRECT_BLOCKED'
  | 'UNAUTHENTICATED'
  | 'HUMAN_CONFIRMATION_REQUIRED'
  | 'PASSKEY_REQUIRED'
  | 'FRESH_AUTH_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'DLP_BLOCKED'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface ParsedConvergeError {
  kind: ConvergeErrorKind;
  code: string;
  message: string;
  confirmationUrl?: string;
  cellUrl?: string;
  logicalKey?: string;
  plane?: string;
  retryable: boolean;
  requiresStepUp: boolean;
  requiresPasskey: boolean;
}

export interface ConfirmationUrlOptions {
  allowedOrigin?: string;
  plane?: string;
  allowInsecureLoopback?: boolean;
}

const CONFIRM_URL_RE = /\(confirm at:\s*([^)]+)\)/i;
const LOOPBACK_CONFIRM_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function isTrustedConfirmationUrl(
  raw: string,
  opts?: ConfirmationUrlOptions,
): boolean {
  if (opts?.plane?.trim().toLowerCase() === 'module') {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'http:') {
    if (!opts?.allowInsecureLoopback || !LOOPBACK_CONFIRM_HOSTS.has(parsed.hostname.toLowerCase())) {
      return false;
    }
  } else if (protocol !== 'https:') {
    return false;
  }
  if (!opts?.allowedOrigin || !opts.allowedOrigin.trim()) {
    return false;
  }
  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(opts.allowedOrigin).origin;
  } catch {
    return false;
  }
  if (parsed.origin !== expectedOrigin) {
    return false;
  }
  return true;
}

export function extractConfirmationUrl(
  rawMessage: string,
  opts?: ConfirmationUrlOptions,
): string | undefined {
  if (opts?.plane?.trim().toLowerCase() === 'module') {
    return undefined;
  }
  const match = CONFIRM_URL_RE.exec(rawMessage);
  const candidate = match?.[1]?.trim();
  if (!candidate || !isTrustedConfirmationUrl(candidate, opts)) {
    return undefined;
  }
  return candidate;
}

export function parseConvergeError(
  err: unknown,
  opts?: ConfirmationUrlOptions,
): ParsedConvergeError {
  if (err instanceof ClientDlpBlockedError) {
    return {
      kind: 'DLP_BLOCKED',
      code: err.code,
      message: err.message,
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  const rawMessage =
    err instanceof ConnectError
      ? err.rawMessage || err.message
      : err instanceof Error
        ? err.message
        : String(err);

  const upper = rawMessage.toUpperCase();
  const connectCode = err instanceof ConnectError ? err.code : undefined;
  const codeLabel = connectCode !== undefined ? (Code[connectCode] ?? String(connectCode)) : 'UNKNOWN';
  const confirmationUrl = extractConfirmationUrl(rawMessage, opts);

  // Client or server DLP/PHI boundary rejection (never echo raw user text).
  if (
    upper.includes('CLIENT_DLP_BLOCKED') ||
    upper.includes('DLP_VIOLATION') ||
    upper.includes('REJECTED BY DLP') ||
    upper.includes('BLOCKED BY DLP') ||
    upper.includes('ERR_DLP') ||
    upper.includes('TIER_3_RAW_PHI')
  ) {
    return {
      kind: 'DLP_BLOCKED',
      code: 'DLP_BLOCKED',
      message: 'Blocked by sensitive data policy. Remove secrets, PII, or clinical data before retrying.',
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  // Explicit redirect blocking (`redirect: 'error'` on native when hitting an unexpected SSO 302).
  if (
    upper.includes('REDIRECT_BLOCKED') ||
    upper.includes('REDIRECT') && (upper.includes('ERROR') || upper.includes('NOT ALLOWED') || upper.includes('MODE'))
  ) {
    return {
      kind: 'REDIRECT_BLOCKED',
      code: 'REDIRECT_BLOCKED',
      message: 'Server returned an unexpected redirect instead of a Converge API response. Verify your cell API URL and VPN connection.',
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  // Distinct passkey / phishing-resistant MFA step-up requirement.
  if (upper.includes('PASSKEY_REQUIRED')) {
    return {
      kind: 'PASSKEY_REQUIRED',
      code: 'PASSKEY_REQUIRED',
      message: rawMessage,
      confirmationUrl,
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: true,
    };
  }

  // Fresh authentication window expired (auth_time older than policy threshold).
  if (upper.includes('FRESH_AUTH_REQUIRED')) {
    return {
      kind: 'FRESH_AUTH_REQUIRED',
      code: 'FRESH_AUTH_REQUIRED',
      message: rawMessage,
      confirmationUrl,
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: false,
    };
  }

  // Interactive session / human confirmation gate.
  if (upper.includes('HUMAN_CONFIRMATION_REQUIRED')) {
    return {
      kind: 'HUMAN_CONFIRMATION_REQUIRED',
      code: 'HUMAN_CONFIRMATION_REQUIRED',
      message: rawMessage,
      confirmationUrl,
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  // Unauthenticated / expired session.
  if (
    connectCode === Code.Unauthenticated ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('SESSION_EXPIRED') ||
    upper.includes('INVALID_GRANT')
  ) {
    return {
      kind: 'UNAUTHENTICATED',
      code: codeLabel === 'UNKNOWN' ? 'UNAUTHENTICATED' : codeLabel,
      message: rawMessage || 'Your session has expired. Sign in again to continue.',
      retryable: false,
      requiresStepUp: true,
      requiresPasskey: false,
    };
  }

  // Rate limited.
  if (connectCode === Code.ResourceExhausted || upper.includes('RATE_LIMIT') || upper.includes('TOO MANY REQUESTS')) {
    return {
      kind: 'RATE_LIMITED',
      code: codeLabel === 'UNKNOWN' ? 'RESOURCE_EXHAUSTED' : codeLabel,
      message: rawMessage || 'Too many requests. Wait briefly and try again.',
      retryable: true,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  // Authorization denied.
  if (connectCode === Code.PermissionDenied || upper.includes('FORBIDDEN') || upper.includes('PERMISSION_DENIED')) {
    return {
      kind: 'PERMISSION_DENIED',
      code: codeLabel === 'UNKNOWN' ? 'PERMISSION_DENIED' : codeLabel,
      message: rawMessage || 'You do not have permission for this action.',
      confirmationUrl,
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  // Network / VPN / DNS / TLS / cell unreachable.
  if (
    connectCode === Code.Unavailable ||
    upper.includes('NETWORK REQUEST FAILED') ||
    upper.includes('FAILED TO FETCH') ||
    upper.includes('ECONNREFUSED') ||
    upper.includes('ENOTFOUND') ||
    upper.includes('TIMED OUT') ||
    upper.includes('TIMEOUT') ||
    upper.includes('OFFLINE') ||
    upper.includes('UNREACHABLE') ||
    (err instanceof TypeError && !upper.includes('REDIRECT'))
  ) {
    return {
      kind: 'NETBIRD_OR_CELL_UNREACHABLE',
      code: codeLabel === 'UNKNOWN' ? 'UNAVAILABLE' : codeLabel,
      message: 'Cell unreachable. Check your VPN connection and network access, then retry.',
      retryable: true,
      requiresStepUp: false,
      requiresPasskey: false,
    };
  }

  return {
    kind: 'INTERNAL',
    code: codeLabel,
    message: rawMessage || 'Unexpected error.',
    confirmationUrl,
    retryable: connectCode === Code.DeadlineExceeded || connectCode === Code.Internal,
    requiresStepUp: false,
    requiresPasskey: false,
  };
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_CHUNK_BYTES = 32 * 1024; // 32 KiB chunks avoid argument-count/stack limits on Web

function bytesToBase64PureJs(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      BASE64_ALPHABET[(triple >> 18) & 0x3f],
      BASE64_ALPHABET[(triple >> 12) & 0x3f],
      hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=',
      hasB2 ? BASE64_ALPHABET[triple & 0x3f] : '=',
    );
  }
  return chunks.join('');
}

/**
 * Encodes bytes to base64 without Node Buffer dependency.
 * Uses 32 KiB-chunked String.fromCharCode -> btoa() on Web to avoid large per-byte
 * string-array allocations, keeping the pure-JS fallback on native runtimes.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return '';
  }
  if (typeof globalThis.btoa === 'function') {
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
      const chunk = bytes.subarray(i, Math.min(i + BASE64_CHUNK_BYTES, bytes.length));
      parts.push(String.fromCharCode(...chunk));
    }
    return globalThis.btoa(parts.join(''));
  }
  return bytesToBase64PureJs(bytes);
}
