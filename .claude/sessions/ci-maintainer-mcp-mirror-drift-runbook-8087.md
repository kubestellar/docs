# Session: ci-maintainer mcp-mirror-drift-runbook-8087 (docs #8087)

Delivered the pushable half of #8087 (the third member of the #7738/#7760
no-failure-signal class): `runbooks/mcp-mirror-drift-gate.md` (failure
vocabulary DRIFT/UNLISTED/ERROR with the `--json` arm's drifted/errors
split telling drift from network blindness, manual detection commands,
refresh procedure with both documented per-page rewrites and the PR #8085
MDX code-span precedent, and the alert-on-failure spec citing the
scorecard.yml shape), pinned by
`src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts` (11 assertions,
red-first verified by removing the runbook: 2 fail + ENOENT suite fail),
plus the three catalog copies the existing drift suites force
(runbooks/README.md index row, root README Operational Readiness row,
ROADMAP 28 -> 29 operational runbooks) and the folded changelog fragment.

Verified live before writing: main `0f95034` has zero red runs in the
newest 300 main-branch runs; the gate's only red is the known
setup/homebrew.md binary-sizes drift (v0.9.25 site vs v0.9.27 upstream,
upstream PR kubestellar-mcp#1731 merged 12:43Z Dec 18, AFTER the gate
landed 03:47Z, so the gate found it pre-existing as the runbook records);
the workflow has zero runs (first scheduled Monday Dec 21 04:30 UTC).
MDX compile sweep green on main (235 files, the PR #8085 fix holds).

The workflow half (an `alert-on-failure` job in
`.github/workflows/check-mcp-mirror-drift.yml`) stays on #8087: this
lane's token cannot push workflow files, so the issue stays open as the
tracker for a workflows-capable lane or a human; the exact replacement
text follows scorecard.yml's alert job shape.

Local gates before push: full vitest 2771/2771 (239 files), prettier
ratchet 393/393 pass (the 3 new files formatted; README was existing
debt and stays baselined), markdownlint 0 issues, changelog fold
consumed, jscpd 14/14 pass, assemble-changelog --check exit 0.
