# Runbook: The Typo Checker's Sandbox Cannot Reach Any Package Registry

## Scope

Applies to `.github/workflows/typo-checker.lock.yml` (compiled from
`.github/workflows/typo-checker.md`), the nightly gh-aw workflow
(`cron: "0 6 * * *"`) that scans every documentation file for typos and
maintains the `typos`-labeled issue. This runbook covers the workflow's
**degraded-coverage** surface: runs that end green while the agent
scanned with a weaker method than the prompt intends, because its
sandbox cannot reach any package registry. It is a different surface
from the ones covered by
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)
(red runs and `report-failure-as-issue: false`, which applies to this
workflow too) and
[`gh-aw-uncompiled-source-monitoring.md`](gh-aw-uncompiled-source-monitoring.md)
(no compiled lock at all): here the runs stay green, and the degradation
is visible only inside the run log and the tracker bodies.

## The declared policy (widened to the python ecosystem 2026-12-14)

`typo-checker.md`'s frontmatter now declares:

```yaml
network:
  allowed:
    - defaults
    - python # codespell (pypi.org, files.pythonhosted.org)
```

The workflow half of [#7964](https://github.com/kubestellar/docs/issues/7964)
landed 2026-12-14: the policy above is the historical state this runbook
recorded, and the widening adds the python ecosystem (pypi.org,
files.pythonhosted.org, and pip's bootstrap/conda mirrors) on top of the
defaults baseline (the certificate-validation hosts, the JSON-schema
hosts, and the Ubuntu archive/keyserver hosts). The node
(`registry.npmjs.org`) and rust (`index.crates.io`) registries stay
absent: the least-privilege reading favors one ecosystem over two - the
workflow needs one spell-checker, not a choice of three - and codespell
(a pure-python package, the smallest install) is the one every failing
run reached for first. The compiled lock bakes the widened allowlist
into its AWF firewall config (the `allowDomains` list the lock's
`awf-config.json` generation step writes) and into
`GH_AW_ALLOWED_DOMAINS`.

## The measured evidence (four consecutive nightly rediscoveries)

Nothing tells the agent about the policy, so each night's agent starts
from the prompt, reaches for the standard spell-checkers, and only
learns the wall exists by hitting it:

- **2026-12-10 (run 48484653328) and 2026-12-11 (run 48725640623)**:
  pip (`codespell`) and npm (`cspell`) both fail; the agent logs "Both
  pip and npm registries look unreachable for codespell and cspell" and
  falls back to a hand-rolled pass. Dec-11's tracker
  ([#7899](https://github.com/kubestellar/docs/issues/7899)) carried
  the scan note "package registries are blocked by TLS interception" -
  **a misdiagnosis**: the firewall's own log shows `TCP_DENIED` on
  every registry CONNECT, and the TLS error the agent saw is how the
  proxy layer surfaces the denial. The fallback still found 4 real
  typos that night (all fixed the same day).
- **2026-12-12 (run 48939705659)**: cargo (`typos-cli`) hits the SNI
  guard head-on - `SSL: certificate subject name 'awf-sni-guard.invalid'
does not match target hostname 'index.crates.io'` - then npm times
  out; the agent falls back again (that night it filed the 23-typo
  report of [#7924](https://github.com/kubestellar/docs/issues/7924)).
- **2026-12-14 (run 49224660787, the first run after #7944's
  `target: "*"` fix)**: two pip attempts and two npm attempts; the
  firewall log records **25 of 25 registry CONNECTs denied** (18 to
  `pypi.org`, 7 to `registry.npmjs.org`, zero allowed); the noop
  message self-reports "codespell and cspell could not be installed
  (pip failed TLS verification and npm timed out)" and advises "A rerun
  with codespell is advisable once package access is available" -
  advice that will never apply, because package access is configurally
  absent, not transiently broken.

The runner image itself offers no escape hatch: the bundled
`/usr/share/hunspell/en_US.dic` exists but no spell-checker binary does
(no `hunspell`, no `codespell`, no `cspell`, no `/usr/share/dict`), and
the Dec-14 agent measured the dictionary as incomplete for validation
purposes (the word "only" is absent from it). So even the
dictionary-only fallback the agent improvises each night is knowingly
weaker than a real spell-checker, and the agent says so in its output.

## The cost

- **Runtime**: on the Dec-14 run, the agent window was roughly 06:09 to
  06:17 (about 9 minutes), of which the four doomed
  install/registry-inspection steps (install codespell and backoff,
  retry via pip and check npm, inspect package registries, check local
  dictionaries and npm access) consumed about 5 minutes - over half the
  run - before any spelling analysis began. The same shape recurs every
  night.
- **Signal quality**: the fallback (a curated misspelling list, a
  doubled-word check, and a corpus-frequency edit-distance pass) is
  high-precision but low-recall by the agent's own assessment. Dec-11
  found 4 real typos on it; Dec-14 found zero. Neither equals what
  `codespell` or `typos` would cover.
- **Documentation debt**: the limitation lives only in ephemeral run
  output (a closed tracker's scan note, a run-log noop message), so no
  responder reading the Actions tab or the open `typos` issue learns
  why the scan is weaker than the prompt implies. The prompt's own
  issue-body template points responders at `_typos.toml` as "the domain
  dictionary" - a file no sandbox-side tool reads (it is configuration
  for the `typos` CLI, which is never installed; it dates from the
  workflow's birth in #1252).

## Detecting the state by hand

The current state's check is simple: open the most recent scheduled
run's `agent` job log and confirm the codespell install succeeded (the
log shows pip resolving and installing codespell, not `No matching
distribution found`). The steps below record how the pre-widening
blackout state was detected; the runs named in the evidence section
above all predate the 2026-12-14 widening.

1. Open the [Typo Checker run
   history](https://github.com/kubestellar/docs/actions/workflows/typo-checker.lock.yml)
   and open the most recent scheduled run's `agent` job log.
2. In the pre-widening state, a fresh run re-attempted at least one of
   `codespell`, `cspell`, or `typos-cli` and failed (pip with `No
matching distribution found`, cargo with the `awf-sni-guard.invalid`
   certificate error, npm with a timeout). The firewall log in the same
   run's `conclusion` job recorded the denials
   (`firewall.http_access host=pypi.org:443 ... decision=TCP_DENIED`).
3. Read the terminal safe-output: the noop message (no findings) or the
   tracker body's scan note (findings) states the fallback method the
   agent used and its limitation. Treat "blocked by TLS interception"
   or "pip failed TLS verification" in those notes as the firewall, not
   an infrastructure fault: nothing outside the workflow needs fixing
   when you see them.

## The by-hand backstop

The by-hand scan remains useful as the cross-check against the agent's
curation: to scan the same corpus locally, run a spell-checker against
the checkout and file findings by hand on the open `typos`-labeled
issue (or open one):

```bash
codespell docs/ content/ --config _typos.toml
# or, the tool _typos.toml was written for:
typos --config _typos.toml
```

`_typos.toml` is a `crate-ci/typos` configuration file; using it with
`codespell` requires translating its `[default.extend-words]` block
into codespell's ignore list, so prefer `typos` when available. A
`workflow_dispatch` run of the Typo Checker runs under the same
compiled policy as the nightly run (the network policy is compiled
into the lock, not per-run), so a dispatch re-runs the same widened
policy, nothing more.

## The fix (workflow half; landed 2026-12-14)

The remedy was a one-block frontmatter edit in
`.github/workflows/typo-checker.md` plus a lock recompile:
`network: defaults` became

```yaml
network:
  allowed:
    - defaults
    - python # codespell (pypi.org, files.pythonhosted.org)
```

then `gh aw compile` for the source and the recomputed lock committed
(the frontmatter hash
`scripts/check-aw-lock-drift.mjs` verifies changed with it; the body
hash was unchanged - the prompt body was not touched).

The decider's A/B resolved to `python` alone: the least-privilege
reading favors one ecosystem over two (the workflow needs one
spell-checker, not a choice of three), and codespell is the
pure-python package, the smallest install, and the one every failing
run reached for first. The `rust` alternative (crates.io, the `typos`
CLI `_typos.toml` was written for) and the `node` alternative
(cspell) stay un-widened; adding either is the same one-line edit plus
a recompile if a future scan quality gap asks for it. The prompt-side
zero-egress alternative (telling the agent to go straight to the
curated list) is moot now that the install path works.

## Closing the gap (both halves landed 2026-12-14)

This runbook and its drift suite
(`src/__tests__/typo-checker-network-coverage-doc-drift.test.ts`) are
the documentation half: the policy, the evidence, the misdiagnosis, the
cost, the by-hand backstop, and the exact workflow-half spec above are
now recorded outside the ephemeral run output, and the suite pins the
runbook to `typo-checker.md`'s declared network state in both
directions so neither half can drift silently. The workflow half (the
`network.allowed` edit plus recompile) landed the same day: the python
ecosystem is allowed, the lock's allowlist and
`GH_AW_ALLOWED_DOMAINS` carry pypi.org and files.pythonhosted.org, and
the first scheduled run under the widened policy is the next 06:00 UTC
nightly. The first run's `agent` log is the verification half: the
codespell install should succeed where every prior run's failed
(`pip install codespell` resolving instead of `No matching
distribution found`), and the firewall log should show the pypi.org
CONNECTs allowed. If a future recompile narrows the policy back, the
drift suite fails here first.
