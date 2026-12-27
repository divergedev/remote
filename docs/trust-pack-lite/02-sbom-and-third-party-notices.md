# 02 — Software Bill of Materials (SBOM) & Third-Party Notices

- **Format:** CycloneDX 1.5 JSON (`bomFormat: "CycloneDX"`, `specVersion: "1.5"`).
- **Generation & CI Gate:** Run from repository root (published as CI artifact `trust-pack-sbom`):
  ```bash
  node scripts/generate-sbom.mjs --check --out dist/sbom.cdx.json --notices dist/THIRD_PARTY_NOTICES.md
  ```
- **Multi-Ecosystem Coverage:**
  - **npm (`package-lock.json`):** All non-dev production dependencies.
  - **Go SDK (`sdk/go/go.mod`):** Zero third-party dependencies (100% Go standard library; CI fails closed if an unvetted `require` is added).
  - **Python SDK (`sdk/python/uv.lock`):** Runtime closure including `pydantic`, `fastapi`, `PyJWT[crypto]` (`cryptography`, `cffi`, `pycparser`), and `httpx`.
  - **CLI (`packages/module-cli`):** Zero third-party runtime dependencies (100% Node.js built-ins).
- **Copyleft Policy:** Recursive-descent SPDX evaluator fails closed if any production dependency requires strong copyleft (`GPL`, `AGPL`, `LGPL`, `SSPL`), declares `UNKNOWN`, or fails expression parsing. Disjunctive dual-licensed dependencies (e.g., `node-forge` `BSD-3-Clause OR GPL-2.0`) pass under the elected permissive branch.
- **Weak-Copyleft Disclosure (Unmodified `MPL-2.0`):**
  - `lightningcss@1.33.0` (+ platform binaries) — unmodified CSS tooling pulled non-dev via `@expo/metro-config`.
  - `certifi` — unmodified Mozilla CA root certificate bundle pulled via `httpx` in `sdk/python`.
