// SPDX-License-Identifier: Apache-2.0
export interface NativeMdmConfigModule {
  getManagedConfig(): Record<string, unknown> | null;
  verifyEd25519Native(
    pubKeyBase64Url: string,
    messageBase64: string,
    signatureBase64Url: string,
  ): boolean | null;
  addListener?(
    eventName: 'onManagedConfigChanged',
    listener: (payload: { config?: Record<string, unknown> | null }) => void,
  ): { remove: () => void };
}

export function getNativeMdmModule(): NativeMdmConfigModule | null {
  return null;
}
