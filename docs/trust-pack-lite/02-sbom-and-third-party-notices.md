# 02 — Software Bill of Materials (SBOM) & Third-Party Notices

- **Format:** CycloneDX 1.5 JSON (`bomFormat: "CycloneDX"`, `specVersion: "1.5"`).
- **Generation & CI Gate:** Run from repository root:
  ```bash
  node scripts/generate-sbom.mjs --check --out dist/sbom.cdx.json --notices dist/THIRD_PARTY_NOTICES.md
  ```
- **Copyleft Policy:** CI fails closed if any **production** dependency declares `GPL`, `AGPL`, `LGPL`, or `SSPL`.
- **Go SDK (`sdk/go`):** Zero third-party dependencies (100% Go standard library).
- **Python SDK (`sdk/python`):** Permissive runtime dependencies only (`pydantic`, `fastapi`, `PyJWT[crypto]`, `httpx`).
- **CLI (`packages/module-cli`):** Zero third-party runtime dependencies (100% Node.js built-ins).
