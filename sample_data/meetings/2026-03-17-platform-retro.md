---
title: Platform team retro
date: 2026-03-17T15:00:00Z
tags: [retro]
attendees:
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill}
  - {name: Tomas Lindqvist, email: tomas@fernhill.example, organization: Fernhill}
  - {name: Ines Duarte, email: ines@fernhill.example, organization: Fernhill}
  - {name: Arjun Mehta, email: arjun@fernhill.example, organization: Fernhill}
---
## Went well
- Paginated and background exports: no export incidents since January.
- The third billing dry run passed with zero failing invoices.

## Didn't go well
- We found the credit-note problem late; a dry run on real data in December would have caught it.
- Audit log work and the billing migration competed for the same reviewers.

## Decisions
- Every data migration gets a dry run on a production copy at least six weeks before cut-over.

## Action items
- Tomas: prepare the 6 April cut-over checklist.
- Ines: document the background job framework for other teams.
