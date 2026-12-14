# Runbook: The actionlint Bootstrap's Digest Pin

## Scope

Applies to the `Download actionlint` step of
`.github/workflows/actionlint.yml`, the step that fetches the actionlint
binary the weekly lint executes. The pin landed 2026-12-14 in
[#7968](https://github.com/kubestellar/docs/pull/7968) (issue
[#7966](https://github.com/kubestellar/docs/issues/7966), the docs site
of the [kubestellar/homebrew-tap#1009](https://github.com/kubestellar/homebrew-tap/issues/1009)
option-A ruling; the sibling pins are
[kubestellar/homebrew-tap#1027](https://github.com/kubestellar/homebrew-tap/pull/1027)
and
[kubestellar/kubestellar-mcp#1630](https://github.com/kubestellar/kubestellar-mcp/pull/1630)).

## The landed state

The step no longer runs the upstream installer's tarball path. It
fetches the release tarball directly and verifies it before extracting:

```yaml
          ACTIONLINT_REF: '03d0035246f3e81f36aed592ffb4bebf33a03106' # v1.7.7
          ACTIONLINT_VERSION: '1.7.7'
          ACTIONLINT_SHA256: '023070a287cd8cccd71515fedc843f1985bf96c436b7effaecce67290e7e0757'
```

```bash
          curl -fsSL -o actionlint.tar.gz \
            "https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz"
          echo "${ACTIONLINT_SHA256}  actionlint.tar.gz" | sha256sum -c -
          tar xzf actionlint.tar.gz -C . actionlint
```

Why the installer path was dropped: the upstream
`download-actionlint.bash` pipes the release tarball straight into
`tar` with no digest check anywhere on the path, so anyone who can swap
a release asset on `rhysd/actionlint`, or substitute bytes on the fetch
path, gets code executed in this repository's CI with the job's ambient
`GITHUB_TOKEN` (`contents: read`). The installer script's own URL stays
pinned to `ACTIONLINT_REF`, but the script is fetched and deleted
without ever being executed; the tarball it used to fetch is now
fetched and verified directly instead.

## Bumping the pin (a version bump is a digest re-derivation)

When `ACTIONLINT_VERSION` moves, the digest must be re-derived from the
new release's own checksums file, in the same change:

```bash
curl -fsSL -o /tmp/checksums.txt \
  "https://github.com/rhysd/actionlint/releases/download/v<VERSION>/actionlint_<VERSION>_checksums.txt"
grep linux_amd64 /tmp/checksums.txt
```

Paste the printed sha256 into `ACTIONLINT_SHA256` and update the
`ACTIONLINT_REF` commit comment to the new tag. A bump that changes the
version without re-deriving the digest fails the step on the next run
(`sha256sum -c` exits non-zero under `set -euo pipefail`), so a stale
digest cannot pass silently - but it does red the weekly catch-all,
which has no failure alert of its own (see
[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md)),
so a red digest mismatch can sit unnoticed until the next Monday.

## The other digest-verified download

The repository's other release-asset download,
`cluster-objects-lint.yml`'s kubeconform install, already carried the
same shape (`KUBECONFORM_SHA256` + `sha256sum --check`) before this pin
landed; the actionlint step was the one site that had missed it. The
standing check that scans every workflow run block for unverified
release-asset fetches lives in the tap
(`scripts/check_workflow_download_digests.py`,
[kubestellar/homebrew-tap#1027](https://github.com/kubestellar/homebrew-tap/pull/1027));
docs has no equivalent yet, so a new unverified fetch here is caught
only by review.

## Verification and drift guard

A drift test
(`src/__tests__/actionlint-digest-doc-drift.test.ts`) pins the coupling
in both directions: the workflow really carries the digest-verified
fetch this runbook documents (the `ACTIONLINT_SHA256` env, the
`sha256sum -c` before `tar`, the installer never executed), and this
runbook and the `runbooks/README.md` index row must flip in the same
change as any edit to that step. If the digest step is ever reverted to
the upstream installer, the test forces this runbook to record the gap
again rather than advertising a pin the workflow no longer carries.
