// SPDX-License-Identifier: Apache-2.0
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { NativeMdmConfigModule } from './bridge';

let cached: NativeMdmConfigModule | null | undefined;

export function getNativeMdmModule(): NativeMdmConfigModule | null {
  if (cached !== undefined) {
    return cached;
  }
  try {
    cached = requireOptionalNativeModule<NativeMdmConfigModule>('RemoteMdmConfig');
  } catch {
    cached = null;
  }
  return cached;
}
