# 06 — Export Control & Cryptographic Disclosure

- **EAR Classification Guidance:** Subject to confirmation by buyer export counsel:
  - **Publicly available Apache-2.0 source code** (core Remote, SDKs, CLI, reference connectors) relies on **EAR §742.15(b) TSU notification** (publicly available encryption source code), rather than commercial `ENC` licensing.
  - **Compiled commercial binaries / mass-market distributions** utilizing standard cryptographic algorithms are evaluated under **`5D992.c` (mass-market)** or **`5D002` / License Exception `ENC` (§740.17)** as applicable. Counsel should verify annual self-classification reporting / CCATS filing obligations prior to distributing commercial or white-label compiled binaries.
- **Cryptographic Algorithms Used:**
  - **Transport:** Platform-provided TLS 1.2+ (OS `NSURLSession` / Android Conscrypt / browser TLS stack).
  - **Hashing & MAC:** SHA-256 and HMAC-SHA256 (WebCrypto / Go `crypto/sha256` / Python `hashlib` / FIPS 180-4 synchronous fallback for `displayedConfirmHash`).
  - **Signatures & Config Integrity:** Ed25519 (RFC 8032) + SHA-512 (pure-TS zero-dependency verifier, iOS `CryptoKit.Curve25519.Signing`, Android JCA `Ed25519` on API 33+).
  - **JWT Verification:** RS256 and ES256 (P-256) in Go stdlib (`crypto/rsa`, `crypto/ecdsa`) and Python (`PyJWT[crypto]` / `cryptography`).
- **FIPS Disclosure (Non-FIPS JS Module):** Default/Web signed configuration envelopes use a zero-dependency pure-TypeScript RFC 8032 Ed25519 verifier (`packages/core/src/utils/ed25519.ts`, **non-FIPS 140-3 validated**). FIPS-strict buyers may restrict deployments to **Mode W** or enable **`requireFipsNativeCrypto: true`** via OS MDM to enforce native iOS `CryptoKit` / Android JCA Ed25519 (API 33+) verification (fails closed if unavailable; see [`docs/trust-pack-full/04-fips-private-ca-and-mtls-guide.md`](../trust-pack-full/04-fips-private-ca-and-mtls-guide.md)).
