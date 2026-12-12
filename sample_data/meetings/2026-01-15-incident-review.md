---
title: Incident review - export outage
date: 2026-01-15T14:00:00Z
tags: [incident review]
attendees:
  - {name: Ines Duarte, email: ines@fernhill.example, organization: Fernhill}
  - {name: Tomas Lindqvist, email: tomas@fernhill.example, organization: Fernhill}
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill}
  - {name: Grace Achebe, email: grace@fernhill.example, organization: Fernhill, role: Support lead}
---
## What happened
On 14 January the CSV export job failed for 3 hours. A large workspace (Calder Logistics) started an export of
68k rows, the job held a database lock and every other export queued behind it.

## Impact
- 31 customers saw failed exports. Grace's support team handled 19 tickets.
- No data was lost.

## Root cause
The export job loads the whole result set in one query. The pagination work Ines started was not deployed yet.

## Decisions
- Exports over 10k rows run as background jobs and email a download link.

## Action items
- Ines: ship paginated exports this week.
- Grace: write a status-page template for export incidents.
- Maya: add export latency to the on-call dashboard.
