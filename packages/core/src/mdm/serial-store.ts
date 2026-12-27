// SPDX-License-Identifier: Apache-2.0
/**
 * Web SerialStore — strictly in-memory (Zero Browser Storage invariant).
 */
import { MemorySerialStore, type SerialStore } from './serial-store-types';

export { MemorySerialStore, type SerialStore };
export const defaultSerialStore: SerialStore = new MemorySerialStore();
