---
title: Onboarding redesign critique
date: 2026-01-20T10:00:00Z
tags: [design]
attendees:
  - {name: Sofia Marchetti, email: sofia@fernhill.example, organization: Fernhill}
  - {name: Kenji Watanabe, email: kenji@fernhill.example, organization: Fernhill, role: Product designer}
  - {name: Priya Natarajan, email: priya@fernhill.example, organization: Fernhill}
---
## Notes
Kenji showed the new onboarding flow for workspace admins. It replaces the 9-step wizard with a checklist.
- Priya: customers get stuck on inviting users; the checklist should put SSO setup before invites for larger
  accounts like Calder Logistics.
- Sofia liked the checklist but wants an empty-state sample report so admins see value on day one.
- The growth team will run the A/B test once engineering capacity frees up after the billing migration.

## Decisions
- Ship the checklist behind a feature flag to 10% of new workspaces.

## Action items
- Kenji: add a sample report to the empty state.
- Kenji: reorder the checklist so SSO comes first for accounts over 50 seats.
