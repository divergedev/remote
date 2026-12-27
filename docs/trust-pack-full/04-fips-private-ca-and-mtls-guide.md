# 04 — FIPS 140-3, Private CA & mTLS Deployment Guide

## Ed25519 Verification Modes (Honest Cryptographic Disclosure)

| Mode | Implementation | FIPS 140-3 Status | Behavior When Native Unavailable |
| :--- | :--- | :--- | :--- |
| **`requireFipsNativeCrypto: true`** *(OS MDM)* | iOS `CryptoKit.Curve25519.Signing` (iOS 17.4+) · Android JCA `Signature.getInstance("Ed25519")` (**Android 13 / API 33+**; returns unavailable/`null` on API 31–32 without an Ed25519 JCA provider) | Platform-backed native cryptography *(verify CMVP boundary below)* | **Fails closed** (`FIPS_NATIVE_CRYPTO_REQUIRED`) |
| **`requireFipsNativeCrypto: false`** *(default / Web)* | Pure-TS RFC 8032 Ed25519 (`packages/core/src/utils/ed25519.ts`) | **Non-FIPS 140-3 validated** | Uses pure-TS verifier (zero external JS deps) |

> **Honest FIPS & CMVP Disclosure:** Pure-JS/TS cryptography (including `packages/core/src/utils/ed25519.ts` and `packages/core/src/utils/sha256.ts`) is **not** FIPS 140-3 validated. In addition, **neither** standard iOS `CryptoKit.Curve25519.Signing` **nor** default Android JCA `Signature.getInstance("Ed25519")` is automatically guaranteed to execute inside a **CMVP-validated FIPS 140-3 module boundary** (Apple CMVP certificates cover specific validated `corecrypto` OS versions/modes, and Android requires confirming a FIPS-validated JCA provider on Android 13 / API 33+ hardware prior to fleet rollout). FIPS-strict regulated buyers must either:
> 1. Deploy **Mode W** (browser-only behind corporate mTLS / PIV-CAC gateway), or
> 2. Enable **`requireFipsNativeCrypto: true`** via OS MDM on pre-validated iOS 17.4+ / Android API 33+ devices (API 31–32 devices without an Ed25519 JCA provider fail closed with `FIPS_NATIVE_CRYPTO_REQUIRED`).

## Private CA Trust Stores

- **iOS:** Push customer root CA `.cer`/`.pem` via Jamf/Intune **Certificate Payload** with full SSL trust enabled.
- **Android Enterprise:** Push customer root CA via Managed Google Play / Intune **Trusted Certificate** profile into the Work Profile CA store.
- **Mode W (Web):** Browser inherits OS/enterprise CA trust store automatically; corporate proxies must still exempt `https://callback.divergedev.io/.well-known/*` if Mode A is used alongside Web.

## Mutual TLS (mTLS) & PIV-CAC

- **Mode W:** Native browser client certificate selection / PIV-CAC terminates cleanly at the enterprise ingress / Envoy TLS listener ahead of the `__Host-` Valkey OIDC BFF.
- **Service-to-Service (`/ext/*` → Module):** Configure Envoy upstream `UpstreamTlsContext` with client certificates and `ValidationContext` pinned to the internal CA.
