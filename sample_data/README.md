# Sample data (synthetic)

Every meeting in `meetings/` is **invented** for this repository. The organisations (Fernhill, Calder Logistics,
Ostrava Health, Pinewood Schools), the people, the email addresses (all on the reserved `.example` domain) and
everything said are fictional. Any resemblance to real people or companies is coincidental.

The set is small on purpose (15 meetings, January to March 2026) so the app, the indexer and the tests run
offline in seconds. It exercises both input formats (`.md` with front matter, `.json`), meetings with and
without transcripts, a customer relationship that develops over several calls, and a decision that is later
reversed, so the graph's FOLLOWS_UP and SUPERSEDES edges have something to find.

`eval/datasets/sample_evalset.json` holds hand-written questions over these meetings with the meetings that
answer them. Numbers measured on this set only show the harness works end to end; they say nothing about
retrieval quality on real meetings.
