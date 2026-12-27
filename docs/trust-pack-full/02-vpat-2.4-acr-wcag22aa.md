# 02 — VPAT 2.4Rev ACR (WCAG 2.2 AA / Section 508 / EN 301 549)

- **Product:** Diverge Remote (`@divergedev/remote-*` v0.1.0, Web & Native iOS 17.4+ / Android API 31+)
- **Evaluation Methods:** Automated Axe-core Playwright audits (Chromium & WebKit), React Native Testing Library role/accessibility assertions, manual keyboard & screen-reader walkthrough (`390×844` and desktop).
- **Status Definitions:** `Supports` · `Partially Supports` · `Does Not Support` · `Not Applicable`

| Criterion | Level | Conformance | Evidence & Remarks |
| :--- | :---: | :--- | :--- |
| **1.1.1 Non-text Content** | A | Supports | `ChartBlock` provides grouped `accessibilityLabel` summary + tap-to-inspect readout; icons paired with text labels. |
| **1.3.1 Info & Relationships** | A | Supports | Semantic `accessibilityRole` (`header`, `tablist`, `tab`, `button`, `alert`) across shell, inbox, and module screens. |
| **1.4.3 Contrast (Minimum)** | AA | Supports | Theme token palette verified by Axe-core across Chromium & WebKit (`0` violations in CI `verify-web-e2e.mjs`). |
| **1.4.11 Non-text Contrast** | AA | Supports | `ChartBlock` uses solid `>= 3:1` fills and non-color peak/danger cap cues. |
| **2.1.1 Keyboard** | A | Supports | `SlideToConfirm` supports keyboard/two-step confirm on Web and RN `accessibilityActions` on Native; desktop `Cmd+K` palette. |
| **2.4.7 Focus Visible** | AA | Supports | Focusable controls retain clear outline/surface contrast states on Web. |
| **2.5.8 Target Size (Minimum)** | AA | Supports | Adaptive 5-tab bar, header actions, and mobile controls meet pocket-grade tap sizing. |
| **4.1.2 Name, Role, Value** | A | Supports | Error banners carry `accessibilityRole="alert"` + `accessibilityLiveRegion="polite"`. |
| **4.1.3 Status Messages** | AA | Supports | Deep-link context-switch toasts and `ModuleScreen` step-up errors announce via `polite` live region. |

*Note: Formal third-party IAAP-certified VPAT 2.4 attestation update is scheduled alongside external gray-box penetration testing prior to public GA.*
