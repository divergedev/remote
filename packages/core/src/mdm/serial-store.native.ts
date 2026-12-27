// SPDX-License-Identifier: Apache-2.0
import * as SecureStore from 'expo-secure-store';
import { MemorySerialStore, type SerialStore } from './serial-store-types';

export { MemorySerialStore, type SerialStore };

const SERIAL_PREFIX = 'remote.cfg-serial.v3.';
const KEYCHAIN_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function keyFor(scopeKey: string): string {
  return `${SERIAL_PREFIX}${scopeKey.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

export class SecureStoreSerialStore implements SerialStore {
  async getLastSerial(scopeKey: string): Promise<number> {
    const raw = await SecureStore.getItemAsync(keyFor(scopeKey), KEYCHAIN_OPTS);
    if (!raw) {
      return 0;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
  }

  async setLastSerial(scopeKey: string, serial: number): Promise<void> {
    await SecureStore.setItemAsync(keyFor(scopeKey), String(serial), KEYCHAIN_OPTS);
  }
}

export const defaultSerialStore: SerialStore = new SecureStoreSerialStore();
