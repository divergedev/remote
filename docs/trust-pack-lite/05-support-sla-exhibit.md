# 05 — Support SLA Exhibit (Commercial POC & Enterprise)

| Severity | Definition | Initial Response | Target Workaround / Fix |
| :--- | :--- | :--- | :--- |
| **Sev 1 (Critical)** | Production Remote UI or emergency-stop module action completely unavailable across all users | **1 hour** (24×7) | **4 hours** |
| **Sev 2 (High)** | Degraded module rendering, step-up loop, or single-region outage with workaround | **4 business hours** | **1 business day** |
| **Sev 3 (Normal)** | Non-blocking SDK/CLI issue, cosmetic layout defect, or configuration guidance | **1 business day** | Next patch release |
| **Sev 4 (Low)** | Feature request or documentation clarification | **2 business days** | Backlog |

- **Supported Channels:** Dedicated customer Slack Connect (Enterprise), private support portal, and security disclosure email.
- **Scope:** Covers Remote shell, core packages, Go/Python SDKs, CLI conformance harness, and reference connectors. Does not cover customer-owned IdP availability or internal network proxies.
