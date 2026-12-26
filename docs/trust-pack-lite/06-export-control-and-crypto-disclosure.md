# 06 — Export Control & Cryptographic Disclosure

- **EAR Classification Guidance:** Subject to confirmation by buyer export counsel:
  - **Publicly available Apache-2.0 source code** (core Remote, SDKs, CLI, reference connectors) relies on **EAR §742.15(b) TSU notification** (publicly available encryption source code), rather than commercial `ENC` licensing.
  - **Compiled commercial binaries / mass-market distributions** utilizing standard cryptographic algorithms are evaluated under **`5D992.c` (mass-market)** or **`5D002` / License Exception `ENC` (§740.17)** as applicable.
- **Cryptographic Algorithms Used:**
  - **Transport:** Platform-provided TLS 1.2+ (OS `NSURLSession` / Android Conscrypt / browser TLS stack).
  - **Hashing & MAC:** SHA-256 and HMAC-SHA256 (WebCrypto / Go `crypto/sha256` / Python `hashlib` / FIPS 180-4 synchronous fallback for `displayedConfirmHash`).
  - **JWT Verification:** RS256 and ES256 (P-256) in Go stdlib (`crypto/rsa`, `crypto/ecdsa`) and Python (`PyJWT[crypto]` / `cryptography`).
- **FIPS Disclosure (Non-FIPS JS Module):** Stage 3 signed configuration envelopes use **`@noble/ed25519`** (pure JavaScript, **non-FIPS 140-3 validated**). FIPS-strict buyers may restrict deployments to **Mode W** or opt into native CryptoKit/Keystore verification in Stage 3.
