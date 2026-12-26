# 06 — Export Control & Cryptographic Disclosure

- **ECCN Classification:** `5D002` (mass-market / publicly available Apache-2.0 software utilizing standard cryptographic algorithms for authentication, integrity, and transport protection); eligible for **ENC** / publicly available source-code exemption review by buyer export counsel.
- **Cryptographic Algorithms Used:**
  - **Transport:** Platform-provided TLS 1.2+ (OS `NSURLSession` / Android Conscrypt / browser TLS stack).
  - **Hashing & MAC:** SHA-256 and HMAC-SHA256 (WebCrypto / Go `crypto/sha256` / Python `hashlib` / FIPS 180-4 synchronous fallback for `displayedConfirmHash`).
  - **JWT Verification:** RS256 and ES256 (P-256) in Go stdlib (`crypto/rsa`, `crypto/ecdsa`) and Python (`PyJWT[crypto]` / `cryptography`).
- **FIPS Disclosure (Non-FIPS JS Module):** Stage 3 signed configuration envelopes use **`@noble/ed25519`** (pure JavaScript, **non-FIPS 140-3 validated**). FIPS-strict buyers may restrict deployments to **Mode W** or opt into native CryptoKit/Keystore verification in Stage 3.
