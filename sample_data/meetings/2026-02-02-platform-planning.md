---
title: Platform sprint planning
date: 2026-02-02T09:00:00Z
tags: [planning, sprint]
attendees:
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill}
  - {name: Tomas Lindqvist, email: tomas@fernhill.example, organization: Fernhill}
  - {name: Ines Duarte, email: ines@fernhill.example, organization: Fernhill}
  - {name: Arjun Mehta, email: arjun@fernhill.example, organization: Fernhill}
---
## Sprint goals
1. Billing migration: fix the mid-cycle plan change bug Tomas found, then a second dry run.
2. Paginated exports are live; monitor for a week.
3. Arjun joins the platform team from support engineering and takes over audit logs.

## Discussion
The second dry run still showed 37 failing invoices, all from accounts with credit notes. Tomas thinks the
2 March cut-over is at risk. Maya wants a decision at the next review rather than slipping quietly.

## Action items
- Tomas: list every credit-note case and estimate the fix.
- Arjun: write a design note for 2-year audit log retention (request from Ostrava Health).
