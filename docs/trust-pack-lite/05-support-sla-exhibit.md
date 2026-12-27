# 05 — Support SLA Exhibit (Commercial POC & Enterprise)

| Severity | Definition | Initial Response | Target Workaround / Fix |
| :--- | :--- | :--- | :--- |
| **Sev 1 (Critical)** | Production Remote UI or emergency-stop module action completely unavailable across all users | **1 hour** (24×7) | **4 hours** |
| **Sev 2 (High)** | Degraded module rendering, step-up loop, or single-region outage with workaround | **4 business hours** | **1 business day** |
| **Sev 3 (Normal)** | Non-blocking SDK/CLI issue, cosmetic layout defect, or configuration guidance | **1 business day** | Next patch release |
| **Sev 4 (Low)** | Feature request or documentation clarification | **2 business days** | Backlog |

- **Business Hours:** `08:00–18:00 US Pacific (PT)`, Monday–Friday, excluding US federal holidays.
- **Uptime Target & Scope:** `99.9%` monthly availability applies solely to the optional hosted Mode A edge (`callback.divergedev.io`). Self-hosted Mode W / Mode B deployments, customer-owned IdPs, and internal network proxies operate under customer availability SLAs.
- **Service Credits / Remedy (Placeholder):** Verified missed uptime targets for hosted Mode A edge accrue pro-rata service credits (e.g., 5% per 0.1% below target, capped at 25% of affected monthly fee) as sole and exclusive remedy, claimed within 30 days of month-end.
- **Supported Channels:** Dedicated customer Slack Connect (Enterprise), private support portal, and security disclosure email.
