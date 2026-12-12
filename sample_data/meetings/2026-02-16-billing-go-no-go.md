---
title: Billing migration go/no-go review
date: 2026-02-16T11:00:00Z
tags: [planning]
attendees:
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill}
  - {name: Tomas Lindqvist, email: tomas@fernhill.example, organization: Fernhill}
  - {name: Sofia Marchetti, email: sofia@fernhill.example, organization: Fernhill}
  - {name: Grace Achebe, email: grace@fernhill.example, organization: Fernhill}
---
## Notes
Tomas presented the credit-note fix. It needs a schema change in the ledger and two more weeks of testing.
Grace asked for a support runbook before any cut-over. Sofia noted that active-user pricing cannot launch until
the migration is done, and Pinewood Schools and Calder Logistics are both waiting for it.

## Decisions
- **Move the billing migration cut-over from 2 March to 6 April 2026.** The 2 March date is cancelled.
- Active-user pricing launches two weeks after the cut-over, on 20 April.

## Action items
- Tomas: ship the ledger schema change and run a third dry run by 20 March.
- Grace: write the billing support runbook.
- Sofia: tell customer success the new pricing launch date.

## Transcript
Maya: I would rather move the date once, properly, than slip it every week.
Tomas: Two weeks of testing after the ledger change. Then I am comfortable.
Sofia: Then pricing goes out on the twentieth of April. I will tell Priya.
