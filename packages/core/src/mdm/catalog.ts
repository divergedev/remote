// SPDX-License-Identifier: Apache-2.0
import {
  isValidWebApiPath,
  normalizeOriginUrl,
  validateAuthDiscovery,
  type PairingValidationOptions,
} from '../api/pairing';
import {
  logicalKeyFor,
  type AuthDiscoveryDocument,
  type CellConfig,
  type ModuleContextScope,
  type OrgPolicy,
} from '../types/cell';

const MAX_DISCOVERY_BYTES = 64 * 1024;
const JSON_CT_RE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;

export type SkippedModuleCategory = 'unreachable' | 'policy_blocked' | 'invalid';

class CatalogEntryError extends Error {
  readonly category: SkippedModuleCategory;

  constructor(category: SkippedModuleCategory, message: string) {
    super(message);
    this.name = 'CatalogEntryError';
    this.category = category;
  }
}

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
  category: SkippedModuleCategory;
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

  const mdmOrigins = Array.isArray(opts.mdmPolicy?.allowedModuleOrigins)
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
        throw new CatalogEntryError('invalid', 'Explicit non-"default" cellRegion required.');
      }
      const modRegionKey = `${orgId}\0${modId}\0${region}`;
      if (seenModuleRegion.has(modRegionKey)) {
        throw new CatalogEntryError('invalid', `Duplicate moduleId "${modId}" in region "${region}".`);
      }
      seenModuleRegion.add(modRegionKey);

      const apiOrigin = normalizeOriginUrl(entry.apiUrl, opts);
      const apiLower = apiOrigin.toLowerCase();
      if (coreOrigins.has(apiLower)) {
        throw new CatalogEntryError('invalid', 'Module origin matches a core cell origin.');
      }
      if (mdmOrigins && !mdmOrigins.has(apiLower)) {
        throw new CatalogEntryError('policy_blocked', 'Module origin is outside MDM allowedModuleOrigins ceiling.');
      }
      if (sovereignOrigins && !sovereignOrigins.has(apiLower)) {
        throw new CatalogEntryError('policy_blocked', 'Module origin is not on sovereign server-side allowlist.');
      }
      if (entry.webApiPath !== undefined && !isValidWebApiPath(entry.webApiPath)) {
        throw new CatalogEntryError('invalid', 'Invalid webApiPath.');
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
        if (res.redirected || res.type === 'opaqueredirect') {
          throw new CatalogEntryError('policy_blocked', 'Module discovery redirect blocked by security policy.');
        }
        if (!res.ok) {
          throw new CatalogEntryError('unreachable', `Discovery failed (HTTP ${res.status}).`);
        }
        const ct = res.headers?.get('content-type') ?? '';
        if (!ct || !JSON_CT_RE.test(ct.trim())) {
          throw new CatalogEntryError('invalid', `Unexpected discovery Content-Type "${ct}".`);
        }
        const cl = res.headers?.get('content-length');
        if (cl) {
          const contentLen = Number.parseInt(cl, 10);
          if (Number.isFinite(contentLen) && contentLen > MAX_DISCOVERY_BYTES) {
            throw new CatalogEntryError('invalid', 'Module discovery response exceeds 64 KiB cap.');
          }
        }
        let text: string;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              total += value.byteLength;
              if (total > MAX_DISCOVERY_BYTES) {
                await reader.cancel();
                throw new CatalogEntryError('invalid', 'Module discovery response exceeds 64 KiB cap.');
              }
              chunks.push(value);
            }
          }
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          text = new TextDecoder().decode(merged);
        } else {
          text = await res.text();
          if (new TextEncoder().encode(text).byteLength > MAX_DISCOVERY_BYTES) {
            throw new CatalogEntryError('invalid', 'Module discovery response exceeds 64 KiB cap.');
          }
        }
        try {
          doc = JSON.parse(text) as AuthDiscoveryDocument;
        } catch {
          throw new CatalogEntryError('invalid', 'Module discovery response is not valid JSON.');
        }
      } catch (err) {
        if (err instanceof CatalogEntryError) {
          throw err;
        }
        throw new CatalogEntryError(
          'unreachable',
          err instanceof Error ? err.message : String(err),
        );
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
        throw new CatalogEntryError(
          'invalid',
          `Module region mismatch: expected "${region}", got "${resolved.cellRegion}".`,
        );
      }

      const icKey = `${resolved.issuer}\0${resolved.mobileClientId}`;
      if (usedIssuerClients.has(icKey)) {
        throw new CatalogEntryError('invalid', 'Module reuses an (issuer, mobileClientId) pair.');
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
      const err = result.reason;
      const category: SkippedModuleCategory =
        err instanceof CatalogEntryError ? err.category : 'invalid';
      skippedModules.push({
        moduleId: modId,
        category,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return { resolvedModules, skippedModules };
}
