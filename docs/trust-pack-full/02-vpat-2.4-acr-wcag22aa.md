# 02 — VPAT 2.4Rev ACR — Preliminary Partial Self-Assessment Draft (WCAG 2.2 AA / Section 508 / EN 301 549)

- **Product:** Diverge Remote (`@divergedev/remote-*` v0.1.0, Web & Native iOS 17.4+ / Android API 31+)
- **Document Status:** **Preliminary Partial Self-Assessment Draft** (not a full IAAP-certified ACR; only sampled criteria are assessed below pending formal third-party audit pre-GA).
- **Evaluation Methods:** Automated Axe-core Playwright audits (**Web only**: Chromium & WebKit in `verify-web-e2e.mjs`), React Native Testing Library role/accessibility assertions, manual keyboard walkthrough (`390×844` and desktop). Native VoiceOver and TalkBack end-to-end audits on physical devices remain scheduled pre-GA.
- **Status Definitions:** `Supports` · `Partially Supports` · `Does Not Support` · `Not Evaluated` · `Not Applicable`

| Criterion | Level | Conformance | Evidence & Remarks (Web vs. Native) |
| :--- | :---: | :--- | :--- |
| **1.1.1 Non-text Content** | A | Partially Supports | `ChartBlock` provides grouped `accessibilityLabel` summary + tap-to-inspect readout; icons paired with text labels. Native VoiceOver/TalkBack audit pending. |
| **1.3.1 Info & Relationships** | A | Partially Supports | Semantic `accessibilityRole` (`header`, `tablist`, `tab`, `button`, `alert`) applied to `PairScreen`, `TabsLayout`, `ModuleHubScreen`, `PrivacyVeil`, and MDM gate; full screen-by-screen native heading hierarchy audit pending. |
| **1.3.4 Orientation** | AA | Not Evaluated | Layout supports portrait/landscape (`orientation: "default"`), pending formal device rotation audit. |
| **1.4.3 Contrast (Minimum)** | AA | Partially Supports | Web theme token palette verified by Axe-core across Chromium & WebKit (`0` violations in CI `verify-web-e2e.mjs`); disabled `PairScreen` CTA updated to muted-on-surfaceAlt contrast. Native spot-check pending pre-GA. |
| **1.4.4 Resize Text** | AA | Not Evaluated | Web zoom and native Dynamic Type / Android font-scale testing scheduled pre-GA. |
| **1.4.10 Reflow** | AA | Not Evaluated | Responsive layouts exist for `390×844` and desktop; formal 320 CSS px reflow test pending. |
| **1.4.11 Non-text Contrast** | AA | Partially Supports | `ChartBlock` uses solid `>= 3:1` fills and non-color peak/danger cap cues on Web; native spot-check pending pre-GA. |
| **2.1.1 Keyboard** | A | Partially Supports | `SlideToConfirm` supports keyboard/two-step confirm on Web and RN `accessibilityActions` on Native; desktop `Cmd+K` palette. Native screen-reader audit pending pre-GA. |
| **2.1.2 No Keyboard Trap** | A | Not Evaluated | Full modal/drawer/overlay keyboard trap audit scheduled pre-GA. |
| **2.4.7 Focus Visible** | AA | Partially Supports | Relies on browser/RNW default focus rings on Web; explicit high-contrast `:focus-visible` outlines are not yet standardized across custom components. |
| **2.4.11 Focus Not Obscured** | AA | Not Evaluated | Sticky header/bottom tab bar interaction audit pending. |
| **2.5.7 Dragging Movements** | AA | Supports | `SlideToConfirm` provides a single-pointer / keyboard two-step confirmation alternative on Web and `activate` accessibility action on Native. |
| **2.5.8 Target Size (Minimum)** | AA | Partially Supports | Primary actions (`PrivacyVeil`, MDM gate, toast dismiss, mobile tab bar) enforce `>= 44pt` height; some compact secondary header/rail controls (`36–40px`) exceed WCAG 24×24px minimum but are below 44pt/48dp pocket guidance. |
| **3.3.1 Error Identification** | A | Partially Supports | `PairScreen`, MDM gate, `PrivacyVeil` biometric error, and deep-link banners surface text error descriptions; full form-level audit pending. |
| **3.3.3 Error Suggestion** | AA | Partially Supports | `PrivacyVeil` biometric lock and MDM gate include remediation steps (Device Settings / Retry / IT contact); other flows pending full review. |
| **4.1.2 Name, Role, Value** | A | Partially Supports | Disabled Stage 3 controls in `PairScreen` carry `accessibilityState={{ disabled }}`; error banners use `accessibilityRole="alert"` with `polite`/`assertive` live regions; complete audit across all plugin views pending. |
| **4.1.3 Status Messages** | AA | Partially Supports | Context-switch notices, Day-2 revocation notices, `skippedModules`, deep-link errors (`assertive`), and MDM sync/gate states announce via live regions; native VoiceOver/TalkBack verification pending. |

*Note: Formal third-party IAAP-certified VPAT 2.4 attestation covering all ~50+ WCAG 2.2 AA / Section 508 / EN 301 549 criteria is scheduled alongside external gray-box penetration testing prior to public GA.*
