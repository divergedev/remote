// SPDX-License-Identifier: Apache-2.0
import { getNativeMdmModule } from './bridge';

export interface RawManagedAppConfig {
  configUrl?: string;
  ed25519PublicKeysJson?: string;
  lockOrgConfig?: boolean;
  requireFipsNativeCrypto?: boolean;
  requireBiometricUnlock?: boolean;
  disableClipboard?: boolean;
  disableExternalLinks?: boolean;
  allowedModuleOriginsJson?: string;
  maxContextScopesJson?: string;
  maxDataTier?: number;
  [key: string]: unknown;
}

export interface MdmConfigProvider {
  getManagedConfig(): RawManagedAppConfig | null;
  subscribe?(listener: (config: RawManagedAppConfig | null) => void): () => void;
  verifyEd25519Native?(
    pubKeyBase64Url: string,
    messageBase64: string,
    signatureBase64Url: string,
  ): boolean | null;
}

let testProvider: MdmConfigProvider | null = null;

export function setManagedAppConfigProviderForTests(provider: MdmConfigProvider | null): void {
  testProvider = provider;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }
  const buf = (globalThis as { Buffer?: { from: (u: Uint8Array) => { toString: (enc: string) => string } } }).Buffer;
  if (buf) {
    return buf.from(bytes).toString('base64');
  }
  throw new Error('Base64 encoding unavailable in this runtime.');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getManagedAppConfig(): RawManagedAppConfig | null {
  if (testProvider) {
    return testProvider.getManagedConfig();
  }
  const mod = getNativeMdmModule();
  if (!mod || typeof mod.getManagedConfig !== 'function') {
    return null;
  }
  const raw = mod.getManagedConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  return raw as RawManagedAppConfig;
}

export function subscribeManagedAppConfig(
  listener: (config: RawManagedAppConfig | null) => void,
): () => void {
  if (testProvider) {
    return testProvider.subscribe ? testProvider.subscribe(listener) : () => {};
  }
  const mod = getNativeMdmModule();
  if (!mod || typeof mod.addListener !== 'function') {
    return () => {};
  }
  const sub = mod.addListener('onManagedConfigChanged', (event) => {
    const raw = event?.config;
    listener(raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as RawManagedAppConfig) : null);
  });
  return () => {
    sub.remove();
  };
}

/**
 * Invokes platform-native Ed25519 verification (iOS CryptoKit / Android JCA).
 * Returns null when no native module is available (e.g., Web or Node tests).
 */
export function verifyEd25519Native(
  pubKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean | null {
  const fn = testProvider?.verifyEd25519Native ?? getNativeMdmModule()?.verifyEd25519Native;
  if (typeof fn !== 'function') {
    return null;
  }
  try {
    const res = fn(bytesToBase64Url(pubKey), bytesToBase64(message), bytesToBase64Url(signature));
    if (res === null || res === undefined) {
      return null;
    }
    return Boolean(res);
  } catch {
    return false;
  }
}
