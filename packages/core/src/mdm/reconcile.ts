// SPDX-License-Identifier: Apache-2.0
import type { QueryClient } from '@tanstack/react-query';
import { authAdapter } from '../api/auth.ts';
import { discoverV3OrgBundle, type PairingValidationOptions } from '../api/pairing.ts';
import { useSessionStore } from '../stores/session-store.ts';
import type { CellConfig, OrgPolicy } from '../types/cell.ts';
import { reconcileDynamicModuleCatalog, type SkippedModuleEntry } from './catalog.ts';
import type { SignedOrgConfigEnvelope } from './signed-config.ts';

export interface ApplyManagedOrgConfigResult {
  orgId: string;
  cells: CellConfig[];
  modules: CellConfig[];
  skippedModules: SkippedModuleEntry[];
  removedCells: CellConfig[];
  rotatedCells: CellConfig[];
}

/**
 * Reconciles a verified signed v3 org config into useSessionStore:
 *  - Discovers core cells atomically via discoverV3OrgBundle
 *  - Discovers modules non-atomically clipped to MDM ceilings + optional sovereign allowlist
 *  - Silently removes revoked cells/modules & wipes orphaned Keychain tokenKeys
 *  - Updates monotonic signed policy for orgId
 */
export async function applyManagedOrgConfig(opts: {
  source: 'mdm' | 'signed';
  verified: {
    envelope: SignedOrgConfigEnvelope;
    bundle: SignedOrgConfigEnvelope['payload'];
    policy?: Omit<OrgPolicy, 'lockOrgConfig'>;
  };
  queryClient: QueryClient;
  mdmPolicy?: OrgPolicy;
  sovereignAllowedOrigins?: string[];
  fetchImpl?: typeof fetch;
  validationOpts?: PairingValidationOptions;
  onSignOutCell?: (cell: CellConfig) => Promise<void>;
}): Promise<ApplyManagedOrgConfigResult> {
  const { bundle, policy } = opts.verified;
  const orgId = bundle.orgId.trim().toLowerCase();
  const baseBundle = { v: 3 as const, orgId: bundle.orgId, orgLabel: bundle.orgLabel, cells: bundle.cells };
  const discovered = await discoverV3OrgBundle(baseBundle, opts.fetchImpl, opts.validationOpts);

  const catalogRes = await reconcileDynamicModuleCatalog({
    orgId,
    coreCells: discovered.cells,
    catalogEntries: bundle.modules ?? [],
    mdmPolicy: opts.mdmPolicy,
    sovereignAllowedOrigins: opts.sovereignAllowedOrigins,
    fetchImpl: opts.fetchImpl,
    isDev: opts.validationOpts?.isDev,
  });

  const nextCellsForOrg = [...discovered.cells, ...catalogRes.resolvedModules];
  const convergeCell = discovered.cells.find((c) => (c.plane ?? 'converge').trim().toLowerCase() === 'converge');
  const activateCellUrl = convergeCell?.apiBaseUrl ?? discovered.cells[0]?.apiBaseUrl ?? null;

  const store = useSessionStore.getState();
  if (policy) {
    store.setSignedOrgPolicy(orgId, policy);
  }
  const { removedCells, rotatedCells } = store.applyManagedOrgCells(
    orgId,
    opts.source,
    nextCellsForOrg,
    opts.queryClient,
    activateCellUrl,
  );

  // Day-2 silent revocation & token-key rotation wipe (no confirmation prompt).
  const wipe = opts.onSignOutCell ?? ((cell: CellConfig) => authAdapter.signOut(cell));
  const toWipe = [...removedCells, ...rotatedCells];
  if (toWipe.length > 0) {
    await Promise.allSettled(toWipe.map((cell) => wipe(cell)));
  }

  return {
    orgId,
    cells: discovered.cells,
    modules: catalogRes.resolvedModules,
    skippedModules: catalogRes.skippedModules,
    removedCells,
    rotatedCells,
  };
}
