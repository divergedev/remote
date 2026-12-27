# Option B1 Distribution — Sovereign vs. Managed Tier-3 Wrappers

Remote supports two enterprise Tier-3 white-label / private-distribution models (both keep `expo-updates` strictly forbidden and retain offline Demo Mode for Apple Business Manager / App Store review):

| Dimension | **B1-Sovereign** *(Default F500)* | **B1-Managed** *(Mid-Market Opt-In)* |
| :--- | :--- | :--- |
| **Signing Key Custody** | **Zero vendor key custody.** Customer CI signs unsigned `.xcarchive` / `.aab` (or builds directly from source) with customer-owned Apple Distribution & Google Play Upload keys. | Isolated per-customer Apple org or per-app **`Developer`-role Individual API key** only. **Never** team-wide `App Manager` / `Admin` / `Account Holder` keys, **never** `.p12` certs, **never** APNs `.p8` push keys. |
| **Android Play Console** | Customer's own **Verified Organization Play Console** (D-U-N-S, pinning **Google Play App Signing Key SHA-256**) OR Managed Google Play EMM iframe. | Same: **Verified Organization** or EMM iframe only. **Personal Play accounts are forbidden** (12-tester/14-day rule). |
| **iOS Distribution** | ABM Custom App or Enterprise Distribution (TestFlight = beta only, 90-day expiry). | ABM Custom App via scoped `Developer`-role API key (TestFlight = beta only, 90-day expiry). |
| **Workflow Templates** | [`b1-sovereign-sign.yml`](b1-sovereign-sign.yml) (GitHub Actions) · [`b1-sovereign-gitlab.yml`](b1-sovereign-gitlab.yml) (GitLab CI) | Policy manifest: [`b1-managed-policy.json`](b1-managed-policy.json) |
| **Automated Guardrail** | `node scripts/verify-option-b1-guardrails.mjs` | `node scripts/verify-option-b1-guardrails.mjs` |

## SLSA Provenance & Build Floors

- Verify SHA-256 digest + SLSA provenance attestation on every unsigned `.xcarchive` / `.aab` before signing.
- Minimum runtime targets: **iOS `17.4`**, **Android API `31` (12+)** (note: native JCA `Ed25519` requires **Android 13 / API 33+**; see FIPS guide), **`webcredentials:`** Associated Domain alongside `applinks:`.
- Zero `expo-updates` / OTA JS downloads (Apple Guideline 2.5.2, HITRUST, SBOM integrity).

## Procurement Lead Times & Store Review Notes

- **D-U-N-S Organization Verification (5–14+ business days):** Both Apple Developer Organization enrollment and Verified Organization Google Play Console accounts require D-U-N-S verification. Initiate enrollment early during procurement to avoid launch delays.
- **ABM Custom App vs. Apple Developer Enterprise Program:** Prefer **Apple Business Manager (ABM) Custom Apps** for private distribution. Apple restricts the Enterprise Program strictly to internal employee use (external contractors/partners can violate program terms). TestFlight is beta-only with a mandatory **90-day** expiry.
- **App Store / ABM Review & Demo Mode (Guideline 2.1):** Because `lockOrgConfig: true` hides offline Demo Mode, submit an unlocked review build (or provide Apple/Google reviewers dedicated test credentials/MDM test profile) during store review.

## Custody, Liability & IP Ownership Boundaries

- **B1-Sovereign (default):** Customer retains sole ownership and custody of bundle IDs, store listings, signing keys, APNs `.p8` / FCM credentials, and bears responsibility for store account compliance and key-loss recovery.
- **B1-Managed (opt-in):** Vendor operates strictly under scoped `Developer`-role individual API keys (never `App Manager`/`Admin`/`Account Holder`, `.p12`, or APNs `.p8`) with custody and liability allocated per the executed MSA and [`docs/trust-pack-lite/01-ip-indemnity-rider.md`](../../docs/trust-pack-lite/01-ip-indemnity-rider.md).
