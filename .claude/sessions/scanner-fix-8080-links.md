# Session: scanner fix-8080-links (docs #8080)

Two link-checker false positives in the 2026-12-18 nightly report:

- Helm chart repo URL class: bare kubestellar.github.io/console 404s by design
  (serves index.yaml). PR #8084 adds the Domain-Specific Knowledge entry to
  link-checker.md + refreshes the lock's body_hash (frontmatter untouched, so
  frontmatter_hash unchanged; check-aw-lock-drift.mjs verified green locally
  with the repo's own script - it is hash-comparison only, not a build).
- org/manifests placeholder: fixed at the Go source (register.go) in
  kubestellar-mcp#1732, docs/tool-schemas.md regenerated with the repo's own
  generator (byte-stable, --check verified before and after). Mirror sync on
  the docs side MUST wait for that merge - the mirror drift gate compares
  against the upstream default branch.

Follow-up after kubestellar-mcp#1732 merges: sync
docs/content/kubestellar-mcp/tool-schemas.md (the one repo_url row), fold a
changelog fragment, and the next nightly all-clear closes #8080 by its own
rules (no manual close).

Did NOT touch: #7787 (hold label), #7585 (detection-runs tracker, stale since
Nov 14).

## Follow-up (13:07Z)

kubestellar-mcp#1732 merged; mirror sync landed as PR #8085 (the single
repo_url row, verified against upstream raw; only other diff is the mirror's
own 4-line provenance note the gate normalizes away). Both #8080 links now
repaired; the next nightly run should all-clear and close the tracker.
