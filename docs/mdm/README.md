# Enterprise Fleet MDM Deployment Guide (`@divergedev/remote-mdm-config`)

Remote consumes **OS MDM Managed App Config** as a compact signed `configUrl` + rotatable Ed25519 public keyset (avoiding Managed Play / Intune 4–8 KiB raw JSON truncation limits).

## Platform Templates

- **iOS (`com.apple.configuration.managed`):** [`packages/mdm-config/templates/ios-appconfig.xml`](../../packages/mdm-config/templates/ios-appconfig.xml) (AppConfig.org schema)
- **Android (`RestrictionsManager`):** [`packages/mdm-config/templates/android-app-restrictions.xml`](../../packages/mdm-config/templates/android-app-restrictions.xml) (auto-installed into `res/xml/app_restrictions.xml` by the Expo config plugin)

## Jamf Pro (iOS / iPadOS)

1. Deploy Remote via Apple Business Manager (ABM) VPP / Custom App.
2. Under **App Configuration**, upload `ios-appconfig.xml` (or paste the equivalent plist dictionary).
3. Set `configUrl`, `ed25519PublicKeysJson`, and `lockOrgConfig = true`.
4. To prevent app-switcher or AirPlay/screenshot capture of regulated screens, pair the app's synchronous `applicationWillResignActive` privacy curtain with an iOS **Restrictions** profile setting `allowScreenShot = false` (supervised devices).

## Microsoft Intune (iOS & Android Enterprise)

> **Important (Intune MAM BYOD):** Intune App Protection Policies (**MAM without enrollment**) do **not** populate `NSUserDefaults` (`com.apple.configuration.managed`). Use MDM-enrolled iOS/Android Enterprise **App Configuration Policies** for managed configuration and `lockOrgConfig`.

- **iOS:** Create an **App Configuration Policy** targeting *Managed devices*, format *Use configuration designer* or *Enter XML data* with `ios-appconfig.xml` keys.
- **Android Enterprise:** Create an **App Configuration Policy** targeting *Managed devices* (Fully Managed or Work Profile). Configure **Work Profile Custom Tabs / Managed Browser** so OAuth `response_mode=query` redirects complete inside the work profile without crossing to the personal browser.

## Zero-Downtime 2-`kid` Ed25519 Key Rotation

1. Add the **new** `{ "kid": "org-2027-q1", "pub": "<b64url>", "notAfter": "..." }` entry alongside the active key in `ed25519PublicKeysJson` and push via MDM.
2. Once devices receive the updated keyset, sign the next `configUrl` envelope with a higher monotonic `serial` using `kid: "org-2027-q1"`.
3. After all active devices have rotated, retire the old `kid` (or set its `notAfter` in the past).

## Policy Precedence & FIPS Mode

- **Precedence:** `OS MDM > MDM-pinned Ed25519 configUrl > Converge GetCallerIdentity > defaults`.
- **`lockOrgConfig`:** Honored strictly from OS MDM (rejected in both unsigned QR/paste and signed `configUrl` payloads).
- **Allowlist empty-value semantics:** For `allowedModuleOriginsJson` and `maxContextScopesJson`, **empty string (`""`) = unset** (no additional ceiling), whereas **`"[]"` = explicit deny-all**.
- **`requireFipsNativeCrypto: true`:** Fails closed unless native platform Ed25519 verification (`CryptoKit.Curve25519.Signing` on iOS 17.4+, JCA `Ed25519` on **Android 13 / API 33+**) is available and succeeds. Android API 31–32 devices without an Ed25519 JCA provider return unavailable (`null`), falling back to pure-TS only when `requireFipsNativeCrypto: false` and failing closed (`FIPS_NATIVE_CRYPTO_REQUIRED`) when `true`.

## Troubleshooting

| Error / Code | Cause | Remediation |
| :--- | :--- | :--- |
| `MDM configUrl requires at least one pinned Ed25519 public key.` | `configUrl` is set while `ed25519PublicKeysJson` is empty (`""` or `"[]"`). | Populate at least one `{ "kid", "pub" }` entry in `ed25519PublicKeysJson`, or clear `configUrl` in template defaults. |
| `MDM_LOCKED` | User/code attempted manual pairing, Demo Mode, or cell removal while `lockOrgConfig: true`. | Expected under managed lock; update cells via signed `configUrl` or temporarily unlock via OS MDM for review/lab testing. |
| `MANAGED_ORG_IMMUTABLE` | Interactive QR/manual pairing attempted to overwrite or remove a cell managed by MDM/signed config. | Manage that `orgId` exclusively through the signed `configUrl` envelope. |
| `FIPS_NATIVE_CRYPTO_REQUIRED` | `requireFipsNativeCrypto: true` on a device lacking native Ed25519 JCA/CryptoKit support (e.g., Android API 31–32). | Upgrade device to Android 13 (API 33+) / iOS 17.4+ or deploy Mode W behind corporate mTLS. |
| `ROLLBACK_REJECTED` | Signed envelope `serial` is `<=` the last committed serial stored in Keychain/Keystore for that `configUrl`. | Increment `serial` strictly monotonically when republishing the signed envelope. |
| `KEY_EXPIRED` | Signing key's `notAfter` timestamp has elapsed. | Rotate to the new `kid` following the 2-`kid` rotation runbook above. |
