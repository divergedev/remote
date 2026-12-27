# 04 — FIPS 140-3, Private CA & mTLS Deployment Guide

## Ed25519 Verification Modes (Honest Cryptographic Disclosure)

| Mode | Implementation | FIPS 140-3 Status | Behavior When Native Unavailable |
| :--- | :--- | :--- | :--- |
| **`requireFipsNativeCrypto: true`** *(OS MDM)* | iOS `CryptoKit.Curve25519.Signing` (iOS 17.4+) · Android JCA `Signature.getInstance("Ed25519")` (API 31+) | Platform-backed native cryptography | **Fails closed** (`FIPS_NATIVE_CRYPTO_REQUIRED`) |
| **`requireFipsNativeCrypto: false`** *(default / Web)* | Pure-TS RFC 8032 Ed25519 (`packages/core/src/utils/ed25519.ts`) | **Non-FIPS 140-3 validated** | Uses pure-TS verifier (zero external JS deps) |

> **Honest FIPS Disclosure:** Pure-JS/TS cryptography (including `packages/core/src/utils/ed25519.ts` and `packages/core/src/utils/sha256.ts`) is **not** FIPS 140-3 validated. FIPS-strict regulated buyers must either:
> 1. Deploy **Mode W** (browser-only behind corporate mTLS / PIV-CAC gateway), or
> 2. Enable **`requireFipsNativeCrypto: true`** via OS MDM on iOS 17.4+ / Android API 31+ (verify host JCA FIPS provider support before rollout).

## Private CA Trust Stores

- **iOS:** Push customer root CA `.cer`/`.pem` via Jamf/Intune **Certificate Payload** with full SSL trust enabled.
- **Android Enterprise:** Push customer root CA via Managed Google Play / Intune **Trusted Certificate** profile into the Work Profile CA store.
- **Mode W (Web):** Browser inherits OS/enterprise CA trust store automatically; corporate proxies must still exempt `https://callback.divergedev.io/.well-known/*` if Mode A is used alongside Web.

## Mutual TLS (mTLS) & PIV-CAC

- **Mode W:** Native browser client certificate selection / PIV-CAC terminates cleanly at the enterprise ingress / Envoy TLS listener ahead of the `__Host-` Valkey OIDC BFF.
- **Service-to-Service (`/ext/*` → Module):** Configure Envoy upstream `UpstreamTlsContext` with client certificates and `ValidationContext` pinned to the internal CA.
