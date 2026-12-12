# Meeting input format

The indexer reads a folder (searched recursively) with **one file per meeting**, as JSON or as Markdown with
front matter. Mix both freely. The loader is `meetgraph/loader.py`; `tests/test_loader.py` shows every rule below.

## Fields

| field | required | type | notes |
|---|---|---|---|
| `title` | yes | string | |
| `date` | yes | ISO 8601 date or datetime | `2026-03-04` or `2026-03-04T09:30:00Z`. Used for ordering and temporal edges. |
| `notes` | one of notes / transcript | Markdown string | The meeting summary or notes. In `.md` files this is the body. |
| `transcript` | one of notes / transcript | string, or list of `{speaker, text}` | Stored one turn per line as `Speaker: text`. |
| `attendees` | no | list | Each item is a name string, or an object `{name, email?, organization?, role?}`. |
| `tags` | no | list of strings | Free labels (folder names, meeting series). Used by the meeting-type rules in the schema. |
| `id` | no | string | Defaults to the file name without its extension. Must be unique in the folder. |

Organisations are taken from each attendee's `organization`, or else from their email domain
(`ana@northwind.example` becomes `northwind`; common personal domains such as gmail.com are ignored). An
organisation present in more than half of all meetings (usually your own) is treated as a hub and left out of
the graph, because linking it to everything says nothing.

Any other fields are ignored, so you can keep source metadata alongside (the AMI adapter writes `source`).

## JSON

```json
{
  "title": "Calder Logistics check-in",
  "date": "2026-02-10T15:00:00Z",
  "tags": ["customer"],
  "attendees": [
    {"name": "Priya Natarajan", "email": "priya@fernhill.example", "organization": "Fernhill"},
    "Daniel Brandt"
  ],
  "notes": "## Status\n- SSO is live. 120 of 140 seats active.",
  "transcript": [
    {"speaker": "Daniel", "text": "Drivers rarely log in."},
    {"speaker": "Priya", "text": "Then the active-user tier may suit you."}
  ]
}
```

## Markdown

YAML front matter between `---` lines, then the notes. A heading named `Transcript` (any level) starts the
transcript; everything after it is the transcript, one `Speaker: text` turn per line.

```markdown
---
title: Platform team standup
date: 2026-01-06T09:30:00Z
tags: [standup]
attendees:
  - {name: Maya Okafor, email: maya@fernhill.example, organization: Fernhill}
  - Tomas Lindqvist
---
## Updates
- Tomas finished the billing migration dry run.

## Transcript
Maya: Where are we on the dry run?
Tomas: Done. 412 invoices failed validation.
```

## Errors

A file that breaks a rule stops the build with the file name and the reason, for example
`bad.json: missing required field: date`, `x.md: unterminated front matter`, or `duplicate meeting id 'q1-sync'`.

## Converting other sources

- **AMI Meeting Corpus** (public, CC BY 4.0): `python -m adapters.ami --out data/ami/meetings`. See the README.
- **Your own notes tool:** export to JSON and write a small script that maps its fields to the table above.
  `adapters/ami.py` is a worked example (summaries become notes, word-level transcripts become speaker turns).
