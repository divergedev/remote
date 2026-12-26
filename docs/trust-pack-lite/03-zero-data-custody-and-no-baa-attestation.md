# 03 — Zero-Data-Custody & No-BAA Attestation

- **Zero Data Custody:** Remote runs strictly in-browser (**Mode W**) or on customer-managed/BYO-IdP devices (**Mode A / Mode B**). Browser builds enforce **Zero Browser Storage** (no `localStorage`/`sessionStorage`/`IndexedDB`) and `Cache-Control: no-store` on all module responses.
- **Customer Backend Isolation:** Customer-hosted `remote.module.v1alpha1` backends hold all domain data, secrets, and audit logs. Web `/ext/*` proxies strip `Cookie` and `Authorization` headers and enforce strict `64 KiB` request/response caps.
- **No-BAA / GDPR Subprocessor Policy (Mode A Shared Push Relay):**
  - The optional Mode A shared push relay is **default-OFF** and transmits zero-PII notification triggers only.
  - **No Business Associate Agreement (BAA)** is offered for the shared Mode A relay, and it is **not listed as a GDPR subprocessor** for customer PHI/PII payloads. Regulated/HIPAA or strict GDPR buyers **must** keep the shared relay disabled and use **Mode W** (web notifications via Slack/Teams/PagerDuty links) or **Mode B** (customer-owned APNs `.p8` / FCM keys).
- **OAuth Callback Scrubbing:** Mode A `callback.divergedev.io` scrubs query strings on HTTP fallback (zero logs of `?code=`, `400`, `no-store`, `no-referrer`, `default-src 'none'`).

---

*Effective Date:* `____________________` &nbsp;&nbsp;|&nbsp;&nbsp; *Authorized Officer Signature:* `____________________`
