# Option B1 Distribution — Sovereign vs. Managed Tier-3 Wrappers

Remote supports two enterprise Tier-3 white-label / private-distribution models (both keep `expo-updates` strictly forbidden and retain offline Demo Mode for Apple Business Manager / App Store review):

| Dimension | **B1-Sovereign** *(Default F500)* | **B1-Managed** *(Mid-Market Opt-In)* |
| :--- | :--- | :--- |
| **Signing Key Custody** | **Zero vendor key custody.** Customer CI signs unsigned `.xcarchive` / `.aab` (or builds directly from source) with customer-owned Apple Distribution & Google Play Upload keys. | Isolated per-customer Apple org or per-app **`Developer`-role Individual API key** only. **Never** team-wide `App Manager` / `Admin` keys, **never** `.p12` certs, **never** APNs `.p8` push keys. |
| **Android Play Console** | Customer's own **Verified Organization Play Console** (D-U-N-S, pinning **Google Play App Signing Key SHA-256**) OR Managed Google Play EMM iframe. | Same: **Verified Organization** or EMM iframe only. **Personal Play accounts are forbidden** (12-tester/14-day rule). |
| **iOS Distribution** | ABM Custom App or Enterprise Distribution (TestFlight = beta only, 90-day expiry). | ABM Custom App via scoped `Developer`-role API key (TestFlight = beta only, 90-day expiry). |
| **Workflow Templates** | [`b1-sovereign-sign.yml`](b1-sovereign-sign.yml) (GitHub Actions) · [`b1-sovereign-gitlab.yml`](b1-sovereign-gitlab.yml) (GitLab CI) | Policy manifest: [`b1-managed-policy.json`](b1-managed-policy.json) |
| **Automated Guardrail** | `node scripts/verify-option-b1-guardrails.mjs` | `node scripts/verify-option-b1-guardrails.mjs` |

## SLSA Provenance & Build Floors

- Verify SHA-256 digest + SLSA provenance attestation on every unsigned `.xcarchive` / `.aab` before signing.
- Minimum runtime targets: **iOS `17.4`**, **Android API `31` (12+)**, **`webcredentials:`** Associated Domain alongside `applinks:`.
- Zero `expo-updates` / OTA JS downloads (Apple Guideline 2.5.2, HITRUST, SBOM integrity).
