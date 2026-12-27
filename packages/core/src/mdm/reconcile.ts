// SPDX-License-Identifier: Apache-2.0
import type { QueryClient } from '@tanstack/react-query';
import { authAdapter } from '../api/auth';
import { discoverV3OrgBundle, type PairingValidationOptions } from '../api/pairing';
import { useSessionStore } from '../stores/session-store';
import type { CellConfig, OrgPolicy } from '../types/cell';
import { reconcileDynamicModuleCatalog, type SkippedModuleEntry } from './catalog';
import { computeEffectiveOrgPolicy } from './policy';
import type { SignedOrgConfigEnvelope } from './signed-config';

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
 *  - Discovers modules non-atomically clipped to effective MDM + signed-org ceilings
 *  - Silently removes revoked cells/modules, notifies plugins, & wipes orphaned Keychain tokenKeys
 *  - Persists skippedModules and emits a polite notice on changes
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
  onUnpairCell?: (cell: CellConfig) => Promise<void>;
  announceUpdate?: boolean;
}): Promise<ApplyManagedOrgConfigResult> {
  const { bundle, policy } = opts.verified;
  const orgId = bundle.orgId.trim().toLowerCase();
  const baseBundle = { v: 3 as const, orgId: bundle.orgId, orgLabel: bundle.orgLabel, cells: bundle.cells };
  const discovered = await discoverV3OrgBundle(baseBundle, opts.fetchImpl, opts.validationOpts);

  const effectiveCeiling = computeEffectiveOrgPolicy({
    mdm: opts.mdmPolicy ?? {},
    signedOrgs: policy ? [policy] : [],
    identity: {},
  });

  const catalogRes = await reconcileDynamicModuleCatalog({
    orgId,
    coreCells: discovered.cells,
    catalogEntries: bundle.modules ?? [],
    mdmPolicy: effectiveCeiling,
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
  store.setSkippedModules(catalogRes.skippedModules);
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
    const tasks: Promise<unknown>[] = toWipe.map((cell) => wipe(cell));
    if (opts.onUnpairCell) {
      tasks.push(...toWipe.map((cell) => opts.onUnpairCell!(cell)));
    }
    await Promise.allSettled(tasks);
    const parts: string[] = [];
    if (removedCells.length > 0) {
      parts.push(`${removedCells.length} item${removedCells.length === 1 ? '' : 's'} removed`);
    }
    if (rotatedCells.length > 0) {
      parts.push(
        `${rotatedCells.length} item${rotatedCells.length === 1 ? '' : 's'} require${rotatedCells.length === 1 ? 's' : ''} sign-in again`,
      );
    }
    store.setContextNotice(`Your organization updated access settings: ${parts.join(' and ')}.`);
  } else if (opts.announceUpdate) {
    store.setContextNotice('Organization configuration updated.');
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
