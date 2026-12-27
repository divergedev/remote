// SPDX-License-Identifier: Apache-2.0
/**
 * Shared SerialStore interface and in-memory implementation.
 * Kept separate from serial-store(.native).ts so RN/Jest platform resolution
 * never creates a circular re-export.
 */

export interface SerialStore {
  getLastSerial(scopeKey: string): Promise<number>;
  setLastSerial(scopeKey: string, serial: number): Promise<void>;
}

export class MemorySerialStore implements SerialStore {
  private readonly map = new Map<string, number>();

  async getLastSerial(scopeKey: string): Promise<number> {
    return this.map.get(scopeKey) ?? 0;
  }

  async setLastSerial(scopeKey: string, serial: number): Promise<void> {
    this.map.set(scopeKey, serial);
  }
}
