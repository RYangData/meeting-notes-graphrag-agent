---
title: Platform team standup
date: 2026-01-06T09:30:00Z
tags: [standup, platform]
attendees:
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill, role: Engineering manager}
  - {name: Tomas Lindqvist, email: tomas@fernhill.example, organization: Fernhill}
  - {name: Ines Duarte, email: ines@fernhill.example, organization: Fernhill}
---
## Updates
- Tomas finished the dry run of the **billing migration** against a copy of production data. 412 invoices
  failed validation, almost all from accounts with mid-cycle plan changes.
- Ines is still on the flaky export job; it times out when a workspace has more than 50k rows.
- Maya confirmed the platform team owns the billing migration end to end this quarter.

## Decisions
- Target date for the billing migration cut-over is **2 March 2026**.

## Action items
- Tomas: write up the mid-cycle plan change failures and propose a fix by Friday.
- Ines: add pagination to the export job.
