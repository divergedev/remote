# 01 — SOC 2 Type II Readiness & Evidence Map

*Production Trust Pack — Evidence Index (external auditor-issued SOC 2 Type II report delivered under NDA upon completion of observation window; no fabricated attestation)*

| Trust Services Criteria | Control Objective | Code / Test Evidence |
| :--- | :--- | :--- |
| **CC1–CC2** (Governance & Comms) | Documented architecture, security disclosure, SLA, and privacy notices | `docs/trust-pack-lite/01..06*.md`, `docs/mdm/README.md`, `deploy/option-b1/README.md` |
| **CC5–CC6** (Logical Access) | OIDC PKCE `S256`, RFC 9207 `iss`, RFC 8707 `resource`, hardware-only passkey AMRs (`hwk`/`fido`/`passkey`/`webauthn`), MDM `lockOrgConfig`, fail-closed biometric lock | `packages/core/src/api/auth.native.ts`, `sdk/go/auth.go`, `sdk/python/src/remote_module_sdk/auth.py`, `packages/shell/src/RootLayout.tsx` |
| **CC6.6–CC6.7** (Data Protection & Transport) | Zero Browser Storage, `Cache-Control: no-store`, strict CSP + Trusted Types, TLS 1.2+, Envoy `/ext/*` stripping + `64 KiB` cap, synchronous iOS privacy curtain | `packages/shell/bin/post-export-web.mjs`, `packages/mdm-config/ios/RemotePrivacyCurtainSubscriber.swift`, `remote-modules-examples/deploy/envoy/ext-proxy.yaml` |
| **CC7** (System Operations & Monitoring) | Automated CI gates, `generate-sbom.mjs --check`, `verify-openapi-parity.mjs`, `verify-option-b1-guardrails.mjs`, 13/13 CLI conformance | `.github/workflows/ci.yml`, `packages/module-cli/src/validate.mjs` |
| **CC8** (Change Management) | Signed `remote.org-config.v3` Ed25519 anti-rollback (`serial`), rotatable `ed25519PublicKeys[]`, SLSA provenance on Option B1-Sovereign unsigned artifacts | `packages/core/src/mdm/signed-config.ts`, `deploy/option-b1/b1-sovereign-sign.yml` |
| **CC9 / A1 / C1** (Risk, Availability, Confidentiality) | Non-atomic module catalog (`Promise.allSettled`), fail-open security controls on license expiry, zero-data-custody Mode W, no-BAA Mode A relay default-OFF | `packages/core/src/mdm/catalog.ts`, `diverge-enterprise/internal/license/license.go`, `docs/trust-pack-lite/03-zero-data-custody-and-no-baa-attestation.md` |

## Auditor Report Delivery

- **Current Status:** Readiness package & automated evidence collectors complete; SOC 2 Type II engagement letter available under NDA upon auditor engagement.
- **Delivery:** Final AICPA SOC 2 Type II report issued by independent CPA firm shared via buyer NDA portal upon completion of the observation window.
