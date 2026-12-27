# Mode A Universal Link Callback Edge (`callback.divergedev.io`)

Hosts the single shared callback origin for **Mode A** (Diverge-signed public App Store / Google Play / ABM VPP binary):

- `/.well-known/apple-app-site-association` (`applinks:` + `webcredentials:`, iOS >= 17.4)
- `/.well-known/assetlinks.json` (Android >= 31 `DomainVerificationManager`; pin **Google Play App Signing Key SHA-256**, not the upload key)
- `/auth/mobile/callback`: if a corporate proxy or Work Profile falls back to HTTP GET, PKCE `S256` makes `?code=` unusable, and the edge handler scrubs query strings (zero logs, HTTP `400`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'`).

## Corporate Proxy / Zscaler Bypass Rule

Allow direct unauthenticated HTTPS GET access (bypass SSL inspection and auth redirect) for:

```text
https://callback.divergedev.io/.well-known/assetlinks.json
https://callback.divergedev.io/.well-known/apple-app-site-association
```

## Verification

```bash
node --test deploy/mode-a-callback/edge-worker.test.mjs
```
