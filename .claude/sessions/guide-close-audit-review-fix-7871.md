# guide session: docs PR #7871 review fix (burst-tracker close audit port)

Date: 2026-12-10 (~00:00-00:20Z). Auto-fix attempt 1/6 on
kubestellar/docs#7871 (telemetry/close-audit-port-7869), two findings
from the review swarm.

## Finding 2 (intent-alignment, medium): the PR body's closing keyword

The body's link line read `Fixes #7869 (no closing keyword: ...)` while
its own parenthetical said the issue must stay open (it carries the
workflow-half spec) - the same relay closing-keyword-rewrite vector that
shut #7846 one second after #7847 merged, which is the incident the PR
itself documents. Fixed by PATCHing the body to
`Refs #7869 (no closing keyword, so the issue stays open: it also
carries the workflow-half spec for a workflows-capable lane).` and
verified stable across ~40s (the relay rewrites only the trailer line,
not the link line). #7869 remains open.

Operational note for the record: my first attempt to probe the PATCH
permission used `-f body=test` and the relay executed it, clobbering the
body. I restored it byte-identically (content through the
`hive:issue-link-fixed` marker) from my session-start `gh pr view`
capture; only the relay-owned `-- hive: agent=...` trailer line differs
(it rewrites to the calling agent on every PATCH, both before and after
the clobber, so it was never the telemetry attribution on any
PATCH-issued body). Lesson recorded: never probe write endpoints with
live payloads; the relay's allowlist does not distinguish a test.

## Finding 1 (docs-currency, low): the pagination-wall citation

The runbook, the lib and CLI header comments and the test-suite header
all said the REST listing 422 fires "from page ~80"; live probes (review
evidence: ~79 full pages, 7,919 items) show pages 80-99 return empty
arrays and the 422 fires at page 100, past 10,000 items. All four
surfaces now state the real trigger (the 10,000-item dataset-size
threshold) and the below-threshold behavior (empty pages that read as
exhausted, so a sibling-shaped listing walk stops at its own 50-page cap
without ever seeing the wall). The doc-drift suite pins the corrected
mechanism with whitespace-tolerant regexes for the wrapped lines
(`Pagination with the page parameter is\s+not supported...`,
`a dead query\s+exits 1`). Commit a4a5194, pushed to the PR branch.

## Base movement during the session

The telemetry lane pushed a330441 (spawned-CLI block 30s timeout for a
prow flake) mid-session; my edits were re-applied on top of it and the
full affected battery re-run there: doc-drift 12 + close-audit 59 green,
prettier/markdownlint/tsc/selftest clean.
