// SPDX-License-Identifier: Apache-2.0
import {
  isValidWebApiPath,
  normalizeOriginUrl,
  validateAuthDiscovery,
  type PairingValidationOptions,
} from '../api/pairing.ts';
import {
  logicalKeyFor,
  type AuthDiscoveryDocument,
  type CellConfig,
  type ModuleContextScope,
  type OrgPolicy,
} from '../types/cell.ts';

export interface ModuleCatalogEntry {
  moduleId: string;
  apiUrl: string;
  webApiPath?: string;
  cellRegion: string;
  boundCellIds?: string[];
  allowedLinkOrigins?: string[];
  contextScopes?: ModuleContextScope[];
  maxDataTier?: number;
  displayName?: string;
  ownerTeam?: string;
  supportUrl?: string;
  sunsetAt?: string;
  migrationMessage?: string;
}

export interface SkippedModuleEntry {
  moduleId: string;
  reason: string;
}

export interface ReconcileCatalogResult {
  resolvedModules: CellConfig[];
  skippedModules: SkippedModuleEntry[];
}

export interface ReconcileCatalogOptions extends PairingValidationOptions {
  orgId: string;
  coreCells: CellConfig[];
  catalogEntries: ModuleCatalogEntry[];
  mdmPolicy?: OrgPolicy;
  sovereignAllowedOrigins?: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Role-filtered, non-atomic module catalog discovery.
 * Clips every entry to MDM ceilings and Sovereign allowlists, tolerates individual
 * unreachable modules, and rejects core-origin/clientId reuse.
 */
export async function reconcileDynamicModuleCatalog(
  opts: ReconcileCatalogOptions,
): Promise<ReconcileCatalogResult> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const orgId = opts.orgId.trim().toLowerCase();

  const coreOrigins = new Set<string>();
  const usedIssuerClients = new Set<string>();
  for (const c of opts.coreCells) {
    coreOrigins.add(new URL(c.apiBaseUrl).origin.toLowerCase());
    if (c.webBaseUrl) {
      try {
        coreOrigins.add(new URL(c.webBaseUrl).origin.toLowerCase());
      } catch {
        // ignore invalid already-validated URL
      }
    }
    usedIssuerClients.add(`${c.issuer}\0${c.mobileClientId}`);
  }

  const mdmOrigins =
    Array.isArray(opts.mdmPolicy?.allowedModuleOrigins) && opts.mdmPolicy!.allowedModuleOrigins!.length > 0
      ? new Set(opts.mdmPolicy!.allowedModuleOrigins!.map((o) => o.toLowerCase()))
      : null;
  const sovereignOrigins =
    Array.isArray(opts.sovereignAllowedOrigins)
      ? new Set(opts.sovereignAllowedOrigins.map((o) => o.trim().toLowerCase()).filter(Boolean))
      : null;
  const mdmScopes = Array.isArray(opts.mdmPolicy?.maxContextScopes)
    ? new Set(opts.mdmPolicy!.maxContextScopes!)
    : null;
  const mdmTier =
    typeof opts.mdmPolicy?.maxDataTier === 'number' && Number.isInteger(opts.mdmPolicy.maxDataTier)
      ? opts.mdmPolicy.maxDataTier
      : undefined;

  const resolvedModules: CellConfig[] = [];
  const skippedModules: SkippedModuleEntry[] = [];
  const seenModuleRegion = new Set<string>();

  const settled = await Promise.allSettled(
    opts.catalogEntries.map(async (entry): Promise<CellConfig> => {
      const modId = entry.moduleId.trim().toLowerCase();
      const region = entry.cellRegion.trim().toLowerCase();
      if (!region || region === 'default') {
        throw new Error('Explicit non-"default" cellRegion required.');
      }
      const modRegionKey = `${orgId}\0${modId}\0${region}`;
      if (seenModuleRegion.has(modRegionKey)) {
        throw new Error(`Duplicate moduleId "${modId}" in region "${region}".`);
      }
      seenModuleRegion.add(modRegionKey);

      const apiOrigin = normalizeOriginUrl(entry.apiUrl, opts);
      const apiLower = apiOrigin.toLowerCase();
      if (coreOrigins.has(apiLower)) {
        throw new Error('Module origin matches a core cell origin.');
      }
      if (mdmOrigins && !mdmOrigins.has(apiLower)) {
        throw new Error('Module origin is outside MDM allowedModuleOrigins ceiling.');
      }
      if (sovereignOrigins && !sovereignOrigins.has(apiLower)) {
        throw new Error('Module origin is not on sovereign server-side allowlist.');
      }
      if (entry.webApiPath !== undefined && !isValidWebApiPath(entry.webApiPath)) {
        throw new Error('Invalid webApiPath.');
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let doc: AuthDiscoveryDocument;
      try {
        const res = await fetchImpl(`${apiOrigin}/auth/config`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
        if (res.redirected || res.type === 'opaqueredirect' || !res.ok) {
          throw new Error(`Discovery failed (HTTP ${res.status}).`);
        }
        doc = (await res.json()) as AuthDiscoveryDocument;
      } finally {
        clearTimeout(timer);
      }

      const resolved = validateAuthDiscovery(
        {
          ...doc,
          plane: 'module',
          moduleId: modId,
          apiBaseUrl: doc.apiBaseUrl?.trim() ? doc.apiBaseUrl : apiOrigin,
          cellRegion: doc.cellRegion?.trim() ? doc.cellRegion : region,
          displayName: doc.displayName?.trim() ? doc.displayName : entry.displayName,
          ownerTeam: doc.ownerTeam?.trim() ? doc.ownerTeam : entry.ownerTeam,
          supportUrl: doc.supportUrl?.trim() ? doc.supportUrl : entry.supportUrl,
        },
        apiOrigin,
        opts,
      );
      if (resolved.cellRegion !== region) {
        throw new Error(`Module region mismatch: expected "${region}", got "${resolved.cellRegion}".`);
      }

      const icKey = `${resolved.issuer}\0${resolved.mobileClientId}`;
      if (usedIssuerClients.has(icKey)) {
        throw new Error('Module reuses an (issuer, mobileClientId) pair.');
      }
      usedIssuerClients.add(icKey);

      resolved.orgId = orgId;
      resolved.moduleId = modId;
      resolved.plane = 'module';
      if (entry.webApiPath) resolved.webApiPath = entry.webApiPath.trim();
      if (entry.boundCellIds) resolved.boundCellIds = [...entry.boundCellIds];
      if (entry.sunsetAt) resolved.sunsetAt = entry.sunsetAt;
      if (entry.migrationMessage) resolved.migrationMessage = entry.migrationMessage;

      // Clip allowedLinkOrigins: forbid core origins; default deny-all when omitted.
      const allowedLinks: string[] = [];
      for (const rawLink of entry.allowedLinkOrigins ?? []) {
        try {
          const orig = normalizeOriginUrl(rawLink, opts);
          if (!coreOrigins.has(orig.toLowerCase())) {
            allowedLinks.push(orig);
          }
        } catch {
          // Drop invalid link origin entry.
        }
      }
      resolved.allowedLinkOrigins = allowedLinks;

      // Clip contextScopes to MDM ceiling (monotonic intersection).
      const reqScopes = entry.contextScopes ?? [];
      resolved.contextScopes = mdmScopes ? reqScopes.filter((s) => mdmScopes.has(s)) : [...reqScopes];

      // Clamp maxDataTier to MDM ceiling.
      if (entry.maxDataTier !== undefined && mdmTier !== undefined) {
        resolved.maxDataTier = Math.min(entry.maxDataTier, mdmTier);
      } else if (mdmTier !== undefined) {
        resolved.maxDataTier = mdmTier;
      } else if (entry.maxDataTier !== undefined) {
        resolved.maxDataTier = entry.maxDataTier;
      }

      resolved.logicalKey = logicalKeyFor(resolved);
      return resolved;
    }),
  );

  settled.forEach((result, idx) => {
    const modId = opts.catalogEntries[idx].moduleId;
    if (result.status === 'fulfilled') {
      resolvedModules.push(result.value);
    } else {
      skippedModules.push({
        moduleId: modId,
        reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    }
  });

  return { resolvedModules, skippedModules };
}
