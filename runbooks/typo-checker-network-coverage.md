# Runbook: The Typo Checker's Sandbox Cannot Reach Any Package Registry

## Scope

Applies to `.github/workflows/typo-checker.lock.yml` (compiled from
`.github/workflows/typo-checker.md`), the nightly gh-aw workflow
(`cron: "0 6 * * *"`) that scans every documentation file for typos and
maintains the `typos`-labeled issue. This runbook covers the workflow's
**degraded-coverage** surface: runs that end green while the agent
scanned with a weaker method than the prompt intends. That was the
state while the sandbox could not reach any package registry (the
pre-2026-12-14 `network: defaults` policy); the declared policy was
widened on 2026-12-14 and the runs since then install real
spell-checkers, so the present-tense sections below now describe what
to check for a healthy run and what a regression back to the blackout
looks like. It is a different surface from the ones covered by
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)
(red runs and `report-failure-as-issue: false`, which applies to this
workflow too) and
[`gh-aw-uncompiled-source-monitoring.md`](gh-aw-uncompiled-source-monitoring.md)
(no compiled lock at all): here the runs stay green, and the degradation
is visible only inside the run log and the tracker bodies.

## The declared policy (widened for the python ecosystem, 2026-12-14)

`typo-checker.md`'s frontmatter now declares:

```yaml
network:
  allowed:
    - defaults
    - python # codespell (pypi.org, files.pythonhosted.org)
```

Before the workflow half of [#7964](https://github.com/kubestellar/docs/issues/7964)
landed, this was a bare `network: defaults`. Per gh-aw's documented
`defaults` baseline, that allowed exactly certificate-validation hosts
(the digicert/geotrust/thawte/verisign/globalsign/ssl.com/identrust/
sectigo/usertrust/symantec CRL and OCSP hosts),
`json-schema.org`/`json.schemastore.org`, and the Ubuntu archive/keyserver
hosts - **no package registry of any ecosystem was allowed**: not
`pypi.org`/`files.pythonhosted.org` (python), not `registry.npmjs.org`
(node), not `index.crates.io` (rust). gh-aw removed registries from the
engine defaults deliberately ("Package registries now require an
explicit `network.allowed` ecosystem entry (`node`, `python`, …)"), so
the blackout was the intended least-privilege default, not a bug in
gh-aw. The `python` entry adds its 12-domain ecosystem list
(`pypi.org`, `files.pythonhosted.org`, `*.pythonhosted.org`, `pip.pypa.io`,
`bootstrap.pypa.io`, the conda/anaconda hosts, and the legacy
`pypi.python.org`/`repo.*` mirrors), which the compiled lock bakes into
its AWF firewall config (the `allowDomains` list the lock's
`awf-config.json` generation step writes, 29 hosts before, 41 after)
and into `GH_AW_ALLOWED_DOMAINS`; the other ecosystems stay out.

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
dictionary-only fallback the pre-widening agent improvised each night
was knowingly weaker than a real spell-checker, and the agent said so
in its output.

## The cost

- **Runtime**: on the Dec-14 run, the agent window was roughly 06:09 to
  06:17 (about 9 minutes), of which the four doomed
  install/registry-inspection steps (install codespell and backoff,
  retry via pip and check npm, inspect package registries, check local
  dictionaries and npm access) consumed about 5 minutes - over half the
  run - before any spelling analysis began. That shape was the
  pre-widening steady state; it ended with the policy change (the first
  post-widening run, Dec 15 [run 49476365618], installed codespell on
  its first attempt, and the Dec 16 run [49731604068] installed `typos
  1.53.0` and ran the whole corpus with `_typos.toml` - no doomed
  install steps in either window).
- **Signal quality**: the fallback (a curated misspelling list, a
  doubled-word check, and a corpus-frequency edit-distance pass) is
  high-precision but low-recall by the agent's own assessment. Dec-11
  found 4 real typos on it; Dec-14 found zero. Neither equals what
  `codespell` or `typos` would cover.
- **Documentation debt**: the pre-widening limitation lived only in
  ephemeral run output (a closed tracker's scan note, a run-log noop
  message), so no responder reading the Actions tab or the open `typos`
  issue learned why the scan was weaker than the prompt implies. The
  prompt's issue-body template points responders at `_typos.toml` as
  "the domain dictionary" - a file that had no sandbox-side consumer
  during the blackout (it is configuration for the `typos` CLI, which
  the runs could not install; it dates from the workflow's birth in
  #1252) and gained one when the `python` ecosystem entry unblocked the
  PyPI-published `typos` wheel: the Dec 16 run (49731604068) ran
  `/tmp/gh-aw/agent/venv/bin/typos --format brief --config
  _typos.toml` over the whole corpus, so the file now has a
  sandbox-side reader and editing it changes the nightly scan.

## Detecting the state by hand

1. Open the [Typo Checker run
   history](https://github.com/kubestellar/docs/actions/workflows/typo-checker.lock.yml)
   and open the most recent scheduled run's `agent` job log.
2. Check whether the spell-checker install succeeded. The healthy
   post-widening shape (first seen Dec 15 [run 49476365618], the first
   scheduled run after #7967's lock landed): a venv `pip install -q
   codespell` or `pip install -q typos` completes on the first
   attempt and the agent then runs the tool over the corpus (the Dec 16
   run 49731604068's noop message self-reports "Checked 372
   .md/.mdx/.yml/.yaml files with typos 1.53.0 using _typos.toml"). If
   a fresh run instead shows a failed install (pip with `No matching
   distribution found`, cargo with the `awf-sni-guard.invalid`
   certificate error, npm with a timeout), the registry policy has
   regressed or the registry itself is unreachable: the firewall log in
   the same run's `conclusion` job records the denials
   (`firewall.http_access host=pypi.org:443 ... decision=TCP_DENIED`),
   which is the pre-widening signature this section was written for.
3. Read the terminal safe-output: the noop message (no findings) or the
   tracker body's scan note (findings) states the method the agent
   used. A scan note naming a fallback ("hand-rolled pass",
   "dictionary-only") on a run whose installs failed is the degraded
   state; treat "blocked by TLS interception" or "pip failed TLS
   verification" in those notes as the firewall, not an infrastructure
   fault: nothing outside the workflow needs fixing when you see them.

## The by-hand backstop

The gap is coverage, not correctness: to get a full-dictionary scan of
the same corpus, run a spell-checker locally against the checkout and
file findings by hand on the open `typos`-labeled issue (or open one):

```bash
codespell docs/ content/ --config _typos.toml
# or, the tool _typos.toml was written for:
typos --config _typos.toml
```

`_typos.toml` is a `crate-ci/typos` configuration file; using it with
`codespell` requires translating its `[default.extend-words]` block
into codespell's ignore list, so prefer `typos` when available. The
backstop mattered while the sandbox could not install either tool;
since the widening, the scheduled run itself installs and runs them
(the Dec 16 run ran `typos --config _typos.toml` in-sandbox), so the
by-hand form is now the offline fallback for triaging a specific miss,
not the only full-dictionary pass. A `workflow_dispatch` run of the
Typo Checker gets the same python registry (the network policy is
compiled into the lock, not per-run, and the lock now carries the
widened allowlist), so re-dispatching is also a valid way to verify the
install succeeds - but the scheduled run alone is enough; nothing
requires a dispatch.

## The fix (landed 2026-12-14, the workflow half of #7964)

The remedy was a one-block frontmatter edit in
`.github/workflows/typo-checker.md` plus a lock recompile:

```yaml
network:
  allowed:
    - defaults
    - python # codespell (pypi.org, files.pythonhosted.org)
```

followed by `gh aw compile` for the source and a commit of the
recomputed lock (the frontmatter and body hashes
`scripts/check-aw-lock-drift.mjs` verifies must change together; the
frontmatter hash changed, the body hash did not, because only the
frontmatter moved).

The decider's alternatives, for the record: `node` (cspell) or `rust`
(the `typos` CLI, which would finally give `_typos.toml` a runtime
consumer) instead of or beside `python`; the least-privilege reading
favored one ecosystem over two (the workflow needs one spell-checker,
not a choice of three), and `python` was the recommendation
(codespell is a pure-python package, the smallest install, and the one
every failing run reached for first). The landed widening takes
exactly that. If a future change widens or narrows the list, this
runbook's "declared policy" section must flip in the same change (the
drift suite pins that coupling).

## Closing the gap (both halves landed 2026-12-14, issue #7964)

This runbook and its drift suite
(`src/__tests__/typo-checker-network-coverage-doc-drift.test.ts`) are
the documentation half: the policy, the evidence, the misdiagnosis, the
cost, the by-hand backstop, and the exact workflow-half spec above are
now recorded outside the ephemeral run output, and the suite pins the
runbook to `typo-checker.md`'s declared network state in both
directions so neither half can drift silently. The workflow half (the
`network.allowed` edit plus the lock recompile) landed with the same
change this section records: the source's frontmatter now declares
`defaults` + `python`, and the compiled lock bakes the 41-domain
allowlist into its firewall config and `GH_AW_ALLOWED_DOMAINS`. The
falsifiable prediction made in the issue thread was that the first
nightly run after the landing would install codespell and drop the
doomed-install steps from its window; that prediction resolved true:
the first post-widening scheduled run (Dec 15, [run 49476365618])
installed codespell on its first attempt, and the next (Dec 16, [run
49731604068]) installed the `typos` CLI itself from PyPI and ran the
corpus with `_typos.toml` as its config - the `python` ecosystem entry
unblocked both spell-checkers, because the `typos` crate ships a PyPI
wheel as well as the cargo install the pre-widening runs died on.
