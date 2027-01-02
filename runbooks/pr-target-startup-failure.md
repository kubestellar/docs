# pull_request_target Startup Failure Runbook

**Repository:** `kubestellar/docs`
**Applies to:** every workflow that triggers on `pull_request_target`:
`.github/workflows/pr-verifier.yml`, `.github/workflows/greetings.yml`,
`.github/workflows/ai-fix.yml`, `.github/workflows/copilot-automation.yml`,
`.github/workflows/label.yml` (the Labeler)

---

## Scope Note

This runbook covers the incident class where a `pull_request_target`-triggered
workflow run concludes `startup_failure`: the run is created, never starts a
single job (the run's `/jobs` returns `total_count: 0`), its logs endpoint
returns 404, and nothing about the repository's own files explains it. It is
NOT about a `pull_request_target` workflow failing a step — that is ordinary
CI triage, not this class.

## Current Status

**Recovered (as of the 2026-12-09 ~21:50 UTC verification).** The burst
that began 2026-12-04T03:30:02Z ended in this repository at
**2026-12-09T15:33:26Z**, the timestamp of the first `pull_request_target`
successes since the Labeler at 2026-12-01T23:07:23Z (run
[46766683791](https://github.com/kubestellar/docs/actions/runs/46766683791),
branch `fix/contributor-profiles-7654`): PR Verifier run
[48337810085](https://github.com/kubestellar/docs/actions/runs/48337810085)
and its same-second siblings (Labeler 48337809962, Greetings 48337811098,
Copilot PR Automation 48337811102) all concluded `success` with jobs
(`total_count: 1` from the jobs API on 48337810085). The last in-class
`startup_failure` before them was the Labeler run
[48330232642](https://github.com/kubestellar/docs/actions/runs/48330232642)
at 14:57:30Z — zero jobs (`total_count: 0` from the jobs API), the class's
signature to the end. Every in-class run from onset to that boundary
concluded `startup_failure`: **637 runs over the outage window, zero
successes before the 15:33:26Z recovery batch** (per-day, event-filtered:
100 on Dec 4 from the 03:30:02Z onset, 97 on Dec 5, 81 on Dec 6, 167 on
Dec 7, 121 on Dec 8, and 71 on Dec 9 through 15:33:26Z; the 612-of-612
anchor the 08:20 UTC check recorded — its newest verified run was
[48248784074](https://github.com/kubestellar/docs/actions/runs/48248784074),
Copilot PR Automation at 07:03:44Z, zero jobs — plus the 25 in-class runs
between that check and recovery, 23 of them `startup_failure`). Zero
`startup_failure` in-class runs exist after 14:57:30Z (verified over every
run to the ~21:50 UTC check), and the four privileged-trigger conveniences
(PR verifier check run, greeting, automatic label, Copilot automation) are
back: 82 in-class runs after recovery, all with jobs. The `issues`-side
conveniences never went dark: Greetings' 67 `issues`-event runs over the
window all concluded `success`, and AI Fix's 307 `issues`-event runs all
started and skipped at the job level (no issue carried the `ai-fix`
label) — only the two workflows' `pull_request_target` dispatches are part
of the in-class total.

The sibling repositories recovered ahead of this one (last in-class
`startup_failure` per repo, all on Dec 8: console 23:56:32Z, console-kb
23:53:58Z, kubestellar-mcp 23:49:58Z, homebrew-tap 21:36:21Z,
console-marketplace 21:16:16Z; zero in-class `startup_failure` in any of
them on Dec 9 UTC), so this repository held the class ~15 hours past the
org's clear — the reason its patrol, landing 15:47Z Dec 9, has yet to see
a live window. The root-cause investigation stays owner-side and parked on
[kubestellar/console#25210](https://github.com/kubestellar/console/issues/25210)
(org-level Actions settings are not readable by repository tokens; nothing
in any repository's files changed in the onset window; the recovery
arrived through the same owner-side policy change the sibling close
records describe, not through any repository edit).

**The finding issue that landed the script half (the 2026-12-09 half-done
close):** the original patrol finding
([#7846](https://github.com/kubestellar/docs/issues/7846), script half landed
by PR [#7847](https://github.com/kubestellar/docs/pull/7847) at
2026-12-09T06:18:12Z)
was closed one second later (2026-12-09T06:18:13Z, `state_reason:
completed`) by the
relay's closing-keyword rewrite of the PR body — the submitted closing line
said "Refs" and no closing keyword, and the rewritten body carried the
closing marker instead, the same collateral-close class the sibling
repositories' burst trackers hit (console-kb #4095, kubestellar-mcp #1502,
homebrew-tap #906, console-marketplace #1207). The workflow half had not
landed at that close; it landed from the folded spec carried on
[#7856](https://github.com/kubestellar/docs/issues/7856) (the tracker of
record for it, PR [#7857](https://github.com/kubestellar/docs/pull/7857)
merged 15:47:39Z). **That tracker ends only when the workflow
lands and its first run reports** — never on a merged PR that merely
touches this runbook's text. Both halves of that condition were met in
substance by the end of Dec 9 (the workflow landed; the burst it was
filed to watch recovered at 15:33:26Z), but the tracker itself was closed
at 2026-12-09T19:14:27Z by the hive's fold-and-sweep — telemetry's
close-audit finding
([#7869](https://github.com/kubestellar/docs/issues/7869)) was folded into
it at 19:06:01Z and the sweep closed the carrier eight minutes later —
while the patrol still had zero runs (its first cron slot is 2026-12-10
08:13 UTC), so the "first run reports" evidence the close condition names
never existed at close time. This is the same collateral-close class, in
its fold-carrier shape: the close read as work-consolidation on a tracker
whose own Done-when line (the patrol's first run) was still pending. The
audit on #7869 is the observer for exactly this class, and the by-hand
check below re-derives it; the patrol's first run remains the reporting
event that closes the question the tracker held open.

While the class was live here, PR authors on this repository got no
PR-verifier check run, no greeting, no automatic label, and no Copilot
automation — the four privileged-trigger conveniences were dark — while every
`pull_request`-triggered gate (Vitest, markdownlint, link checks) ran and
passed on the same heads. (The fifth `pull_request_target` workflow,
`ai-fix.yml`, lost only its PR-side dispatch to the class; its
`issues`-labeled dispatch path stayed healthy — 307 `issues`-event runs
over the window, every one started and skipped at the job level because
no issue carried the `ai-fix` label.) Since the 15:33:26Z recovery both
halves run on every PR again.

## Why This Class Is Dangerous

1. **The failures are invisible to every alert in this repository.** A
   `workflow_run`-triggered arm can never observe a `startup_failure` source
   run: GitHub never starts the downstream run for such a source (proven in
   [kubestellar/console-kb#3980](https://github.com/kubestellar/console-kb/issues/3980):
   81 alert runs, all skipped, against 22 `startup_failure` completions;
   re-verified 2026-12-04 at 98 of 98), so no watch-list addition to any
   `workflow_run` monitor can see the class. No scheduled workflow here
   queries the Actions API for it either — before this runbook, nothing in
   the `runbooks/` catalog mentioned the class at all.
2. **Merges are not blocked.** The `pull_request`-triggered checks run on the
   same head SHAs in the same seconds and pass, so the outage persists while
   CI looks healthy from the PR view.
3. **The run history is enormous and easy to misread.** A single page of the
   Actions tab shows wall-to-wall red `startup_failure` rows with no logs to
   open; the natural misreading is "our workflows are broken" and the natural
   (wrong) response is to start editing workflow files that are fine.

## Signature (how to recognize this class)

A run in this class has ALL of:

- `event: pull_request_target`
- `conclusion: startup_failure`, `status: completed`
- `total_count: 0` from `GET /repos/kubestellar/docs/actions/runs/<id>/jobs`
  (verified live for run 48195513475)
- logs endpoint `GET .../runs/<id>/logs` returns 404 (no job ever started,
  so no logs exist)
- the SAME head SHA has `pull_request`-triggered workflows concluding
  `success` within the same seconds

The last point is the discriminator against a workflow-file defect: a parse
error in the file itself fails every event type, not just
`pull_request_target`. When `issues`- or `issue_comment`-triggered runs of
the same workflow files still start and conclude (even `skipped`, which is
the job-level `if` correctly not firing), the files are fine and the
trigger-side infrastructure is not.

## Detection

**Manual (independent of the patrol; always available between runs):**

```bash
# Every pull_request_target run of the last day, newest first
gh api 'repos/kubestellar/docs/actions/runs?per_page=100&created=><ISO timestamp>' \
  --paginate --jq '[.workflow_runs[] | select(.event == "pull_request_target")] |
  sort_by(.run_started_at) | reverse | .[] | "\(.run_started_at) \(.name) \(.conclusion)"'

# Confirm the zero-jobs signature on one run
gh api repos/kubestellar/docs/actions/runs/<id>/jobs --jq '.total_count'
```

A single `startup_failure` is a transient; a streak across multiple PRs (or
worse, across sibling repositories) is this incident class. Cross-check at
least one sibling before escalating, since the org-wide correlation is the
strongest signal that the cause is not repo-local.

**The patrol (both halves landed):** the regression-tested detector for
this class is `scripts/startup-failure-patrol.mjs` (landed for
[#7846](https://github.com/kubestellar/docs/issues/7846), pinned by
`scripts/lib/startup-failure-patrol.test.mjs` in the Vitest suite) — the
port of the patrol all five sibling repositories already run (console
#25554, console-kb #4048, homebrew-tap #817/#905, console-marketplace,
kubestellar-mcp). Its `list-runs` mode queries the Actions API over a
26-hour lookback, filters to this class, and prints one TSV line per run;
`patrol-body` renders the burst issue body; `clean-window-body` renders the
resolution comment a burst tracker waits on; `patrol-summary` emits the
bounded `PATROL_SUMMARY` outcome record. The workflow that runs it daily is
`.github/workflows/startup-failure-patrol.yml`, landed from the folded spec
carried on [#7856](https://github.com/kubestellar/docs/issues/7856) (the
workflow half's tracker of record; that tracker was itself closed by the
fold-and-sweep at 19:14:27Z Dec 9 before the patrol's first run — the
Current Status record above): a daily cron slot at 08:13 UTC plus
`workflow_dispatch`, `permissions: read-all` at the top with
actions-read/issues-write/contents-read scoped to the patrol job, and
orchestration delegated to the tested modes — dedup by title search against
the stable title `Workflow failure: pull_request_target startup_failure
burst`, comment on the open tracker or file a new one, and a clean-window
step that posts the all-clear on a zero-run window. A failed query reds the
job (list-runs exits 1) instead of reporting a false all-clear. The
workflow landed 15:47Z Dec 9, after that day's cron slot, so its first
scheduled run is 2026-12-10 08:13 UTC; its 26-hour lookback will still see
the pre-recovery `startup_failure` runs (everything before 14:57:30Z Dec
9), so the first run is expected to FILE the burst tracker as a record of
the recovered burst, not to report a clean window — the tracker it files
then closes on the following day's clean-window comment. (Both halves of
that prediction have since been settled by events: the filing arrived as
predicted, and the owner shut the tracker ahead of any clean window — the
subsection immediately below is the record.) The two dedup sites (the
existing-issue check and the clean-window step) invoke the patrol's own
tested `select-tracker` mode (the [#7860](https://github.com/kubestellar/docs/issues/7860)
extraction) rather than an inline `gh issue list` jq paste, so a
same-titled pair resolves to the oldest tracker with a logged warning and
a dead query reds the step instead of reading as no-open-issue. To run the
patrol between events:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs list-runs | head
```

The same test suite pins the landed state in both directions: the drift
pins in `scripts/lib/startup-failure-patrol.test.mjs` and
`src/__tests__/pr-target-startup-failure-doc-drift.test.ts` require the
workflow's wiring to stay in sync with this section, so the runbook cannot
drift back to describing the patrol as unlanded.

A cap-exhausted walk (the 10-page x 100-run pagination cap cannot cover the
whole window) is fatal, never silent: the script compares the fetched total
against the API's own `total_count` for the same window query and exits 1
naming both numbers (homebrew-tap #905's contract), so re-run with a
narrower `LOOKBACK_HOURS` or raise `MAX_PAGES` after triage — while the cap
is left as-is, treat the burst as real and likely larger than the count
says.

`list-runs` also drops every run created before the repository Actions
policy allowing `pull_request_target` was created (the burst cutoff,
[#7894](https://github.com/kubestellar/docs/issues/7894), the console
[#25668](https://github.com/kubestellar/console/pull/25668) canonical fix
ported to this repository's lib-plus-CLI shape): the earliest active
enabling policy's `created_at` read from
`repos/<owner>/<repo>/actions/policies` (docs is policy 28095), falling
back to the `POLICY_CUTOFF` override and then the recorded activation
instant `2026-12-09T15:27:20Z`, so a resolved burst's pre-fix history can
never count as current evidence and re-file a settled issue. The
2026-12-10 08:13 UTC slot's re-filing across five sibling repositories
(each patrol's 26-hour lookback still held runs created 15:01-15:14Z Dec
9, before the policies existed at 15:27Z) was pre-policy history counted
as current failure, exactly the class the cutoff removes - and this
repository's own first-run filing was the same shape: all 26 of the
window's in-class runs predated the policy (the newest, the Labeler run
48330232642 at 14:57:30Z Dec 9, is 30 minutes before the activation), so
the cutoff reads that window clean and the tracker it filed would never
have been filed. Verified live 2026-12-11: this repository has zero
`pull_request_target` runs concluding `startup_failure` after the
activation instant, so the cutoff drops nothing today - it removes
exactly the replay risk and nothing else. The policies endpoint is not
readable by the repository token the patrol runs with (a 403 is the
expected live shape, verified 2026-12-11), so the fallback is loud on
stderr, never silent; a malformed `POLICY_CUTOFF` fails the patrol rather
than widening the window. Because every burst step in the workflow is
gated on `run_count != '0'`, filtering the runs makes "at least one
post-policy `startup_failure` before filing" hold by construction: a
window holding only pre-policy runs reads as a clean window, which
resolves a tracker instead of re-filing a settled burst. The workflow
half is wired: the list step's env passes the repository variable
`STARTUP_PATROL_POLICY_CUTOFF` (ISO-8601) through to the script's
`POLICY_CUTOFF` (the override's live handle, unset by default so
`list-runs` derives the cutoff from the repository's Actions policy
`created_at` and then the recorded activation instant; set it only if
the policy lookup is unavailable and the built-in default is wrong, the
console #25668 canonical wiring shape).

### The first run's filing and the owner's replay close (2026-12-10)

The first scheduled slot ran as the paragraph above predicted, and then
the owner disposed of the tracker ahead of any clean window — both
halves are settled fact now, recorded here so the prediction above
cannot be mistaken for an open expectation:

- **The filing (08:26Z).** Run
  [48504599102](https://github.com/kubestellar/docs/actions/runs/48504599102)
  created 2026-12-10T08:26:18Z (the 08:13 cron slot plus the queue
  delay every sibling patrol shows), `PATROL_SUMMARY
{"status":"burst","run_count":"26","action":"issue"}`: 26 in-class
  `startup_failure` runs across three branches
  (`ops/7856-patrol-workflow-half-record` with 21, from 08:28Z through
  14:57:30Z Dec 9; `outreach/gh-aw-runbook-option-b-record` with 3;
  `guide/docs-pr-testing-7851` with 3) — every one pre-recovery, the
  last being the Labeler run 48330232642 at 14:57:30Z, the recorded
  boundary. The dedup step found no open same-titled tracker (the
  workflow half's own tracker of record had been fold-carrier-closed
  the evening before), so the "Open new burst issue" step fired: the
  tracker was created 08:26:31Z with the stable title, labeled
  `workflow-failure,kind/bug,lifecycle/frozen`. The run's own audit
  step printed `trackers:0, closes:0, violations:0` — it checked out
  main at ea683ff6 (08:26Z), which predates the tracker it had just
  filed, so the zero is a checkout race, not a miss.
- **The owner's close (14:34:58Z).** The tracker's only close arrived
  ~6 hours after the filing and ~18 hours before the earliest possible
  clean-window comment (the 2026-12-11 08:13 UTC slot): the owner shut
  it at 2026-12-10T14:34:58Z, `state_reason: not_planned`, with a
  14:34:57Z evidence comment ruling the filing **detector replay** —
  the event gate is already open (each of the six repos carries a
  repository policy allowing `pull_request_target` for exactly its
  five convenience workflows; docs is policy 28095), current runs in
  the repo are healthy, and the detector's 26-hour lookback still held
  pre-policy runs, so the patrol re-files the already-resolved root
  cause once per day it keeps seeing them. The same comment tracks the
  detector gap separately owner-side ("ignore runs older than the
  policy's activation, dedupe against an existing open burst issue per
  repo"); no repository-side issue should re-file that gap.
- **What the close means for the close audit below.** The by-hand
  audit (and the patrol's own audit step, from any checkout that can
  see the closed tracker) reports this tracker as `VIOLATION - closed
2026-12-10T14:34:58Z with no clean-window all-clear comment on its
timeline` (summary `trackers:1, closes:1, violations:1`). That line
  is technically exact and materially expected: an owner's
  evidence-backed close of a replay-filed tracker is a deliberate
  non-standard close, the same ruling class the homebrew-tap runbook's
  fifth-day record established for its owner-shut trackers. The audit
  reports it because the audit's job is to observe every
  non-all-clear close, not to adjudicate it; the disposition lives in
  the close comment and in this record, not in the audit's verdict
  vocabulary. Treat the VIOLATION line as recorded fact (the audit
  exits 0 on it), not as a reopen trigger.
- **The expected shape from here.** The 2026-12-11 08:13 UTC slot is
  the first whose 26-hour lookback starts (2026-12-10T06:13:00Z)
  fully past the last in-class failure, so the expected
  `PATROL_SUMMARY` is
  `{"status":"pass","run_count":"0","action":"none"}` — a clean
  window with no open tracker to comment on (the
  clean-window step's dedup search finds nothing), green and silent,
  and the audit step reading the one historical violation with exit 0.
  If the patrol instead FILES a fresh same-titled tracker on a window
  that only holds pre-policy runs, that filing is detector replay per
  the owner's own 14:34Z ruling: the response is a comment on the
  fresh tracker citing the ruling (the filing's run table is the
  window evidence; verify its newest row predates 2026-12-10T06:13Z),
  not a new finding and not a repo-side detector change.

### Closing the loop: the close audit

The burst tracker's close condition — the burst clears **and** a patrol
window reports a clean pass, with the patrol's clean-window all-clear
comment as the evidence and the close itself a human act — is written
policy, and the class that violates it has already fired in this
repository: the patrol's own finding [#7846](https://github.com/kubestellar/docs/issues/7846)
was closed one second after its half-done PR #7847 merged
(2026-12-09T06:18:13Z), by the relay's closing-keyword rewrite of a body
whose submitted line said "Refs" and no closing keyword. The written
Refs-not-Closes rule cannot observe a close that arrives through a
rewritten body, a Development-side connection, or the association sweep —
the same vectors that shut the sibling repositories' trackers
(console-kb #4095, kubestellar-mcp #1502, homebrew-tap #906,
console-marketplace #1207). The close audit is that observer:
`scripts/check-burst-tracker-closes.mjs` (issue
[#7869](https://github.com/kubestellar/docs/issues/7869), the port of the
console-kb reference implementation all five siblings carry) re-derives the
contract from the tracker's own timeline — whatever closed it, a close with
no clean-window all-clear on the timeline is a violation, one verdict per
close event, so a collateral-closed-then-reopened tracker keeps its past
violations instead of vanishing from a closed-only read.

The by-hand form, between patrol runs:

```bash
node scripts/check-burst-tracker-closes.mjs --audit kubestellar/docs
```

Its contract, each half learned the hard way in a sibling repository: a
close is compliant only when a comment on the tracker's timeline starts
with the exact heading the `clean-window-body` mode renders (prose
describing the close condition does not count); the verdict is per close
_event_, so reopens do not erase the record; tracker discovery goes through
the exact-title search in both states at once — this repository's closed
issue listing is ~79 pages of 100 (7,919 issues and PRs), already past the
10,000-item threshold where the GitHub REST API refuses page-based
pagination on large datasets (a 422 "Pagination with the page parameter is
not supported for large datasets"; below that threshold the oversize pages
return empty arrays, not errors, so a listing walk here would silently stop
short at its own page cap on reads that look exhausted), so the search
(with its own completeness verification: `incomplete_results` false and a
total under the API's 1000-result addressability ceiling) is the only read
that can reach every tracker; a comment page that comes back exactly full,
an events history still full at its cap, or a search whose meta cannot verify
completeness is refused loudly rather than judged; and a dead query exits 1
so a failed audit can never read as a clean one. Historical violations are
reported and exit 0 — recorded facts, not gate regressions; the audit
observes the collateral-close war, it does not block the patrol on it.

One verdict class within that output needs its reading stated outright:
a **human close on remedy evidence** — an owner shutting a tracker with
an evidence comment that dispositions the finding, as the 2026-12-10
owner close of the first-run filing did (the "detector replay" ruling
recorded in the subsection above) — reports as a VIOLATION line all
the same, because the audit's only evidence vocabulary is the
clean-window all-clear. The violation is expected under that ruling
class, the disposition lives in the close comment itself, and the
response is to read the comment, not to reopen the tracker or file a
new finding against the close. The collateral-close class this section
was built to observe (a close with no disposition behind it, arriving
through a rewritten body or a fold-and-sweep) is the class where the
reopen rule applies.

The workflow half — an "Audit closed burst trackers" step in
`.github/workflows/startup-failure-patrol.yml` after the patrol-summary
step, guarded on the list step's success — is wired: the step runs the
by-hand command above on every patrol run (burst and clean window alike),
reusing the job's existing permissions, with the same exit polarity the
CLI carries (historical violations recorded and exit 0, a failed query
reds the job). The by-hand command still works from any checkout between
patrol runs, exactly as the siblings' audits did before their wiring
landed.

### The patrol's own liveness

Every detector above — the patrol's modes, the close audit the patrol
workflow itself runs — executes only when the patrol runs, so none of
them can observe the patrol's **absence**. A patrol that stops
triggering entirely (GitHub's 60-day scheduled-workflow inactivity
auto-disable, a `schedule:` block dropped in a refactor, a manual
disable in the Actions UI, a renamed workflow file leaving the pinned
`startup-failure-patrol.yml` path dead) produces zero runs, zero
`workflow_run` events, and zero signal anywhere, while re-opening the
exact blindness this runbook exists to close: the burst class would
run unwatched for as long as the patrol stays dark, and nothing green
would turn red (issue
[#7883](https://github.com/kubestellar/docs/issues/7883); all five
sibling repositories cover this leg — console and console-marketplace
via the liveness row in their scheduled-workflow watch tables,
console-kb #4136 and kubestellar-mcp #1536 via a canary step, and
homebrew-tap's script half PR #872 with its step parked on tap #837).

The tested script half is landed: the `patrol-liveness-count` mode of
`scripts/startup-failure-patrol.mjs` counts the patrol workflow's OWN
runs over a server-side 24h window (`created=<since>..*&per_page=1`
against the patrol's own runs endpoint, reading the Actions API's
server-computed `total_count`, so a fetched-page cap can never
undercount it), prints one `run_count=<N>` line plus the status
vocabulary line (`pass` / `stale` / `query_error`), exits 0 on a
well-formed zero (the detected state — the alarm branch belongs to the
canary caller, not the mode), and exits 1 on a failed or unparsable
query so a dead query can never read as a clean or a stale window. The
watched file is pinned as a lib constant
(`PATROL_WORKFLOW_FILE` in `scripts/lib/startup-failure-patrol.mjs`),
so a renamed patrol file fails the query loudly rather than silently
counting some other workflow's runs. The by-hand form, between canary
runs:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs patrol-liveness-count
```

The `patrol-liveness-body` mode renders the alarm text for that state
(the unwatched-class statement, the failure modes a schedule-triggered
workflow dies of, and this runbook's link). The workflow half is wired:
`.github/workflows/alert-canary.yml` (daily, 09:05 UTC) carries the
`Check startup-failure patrol ran in last 24h` step that calls
`patrol-liveness-count`, so a patrol that never runs now files an
alarm instead of re-opening the blindness silently. Its shape mirrors
the landed sibling canary steps (console-kb
`.github/workflows/alert-canary.yml`, kubestellar-mcp
`.github/workflows/alert-canary.yml`); the step's invocation contract is
the block below (kept as its reference shape), held to the workflow
by the drift pins.

```yaml
- name: Check startup-failure patrol ran in last 24h
  env:
    GH_TOKEN: ${{ github.token }}
    REPOSITORY: ${{ github.repository }}
  run: |
    set -euo pipefail
    COUNT=$(node scripts/startup-failure-patrol.mjs patrol-liveness-count | sed -n 's/^run_count=//p')
    echo "Startup-failure patrol runs in the last 24h: $COUNT"
    if [ "$COUNT" -gt 0 ]; then
      exit 0
    fi
    export TITLE="Workflow failure: pull_request_target startup_failure burst"
    EXISTING=$(node scripts/startup-failure-patrol.mjs select-tracker)
    BODY_FILE="$(mktemp)"
    node scripts/startup-failure-patrol.mjs patrol-liveness-body > "$BODY_FILE"
    if [ -n "$EXISTING" ]; then
      gh issue comment "$EXISTING" --repo "$REPOSITORY" --body-file "$BODY_FILE"
    else
      gh label create "workflow-failure" --repo "$REPOSITORY" \
        --description "Automated: a workflow-failure class the alert gates cannot see" \
        --color "d93f0b" 2>/dev/null || true
      gh issue create --repo "$REPOSITORY" --title "$TITLE" \
        --label "workflow-failure,kind/bug,lifecycle/frozen" --body-file "$BODY_FILE"
    fi
    rm -f "$BODY_FILE"
    exit 1
```

The block above is the landed step's contract (`.github/workflows/
alert-canary.yml` applies it verbatim), kept here as the reference
shape for the by-hand form and for any future canary leg. The
`sed -n 's/^run_count=//p'` pipe reads the count line only (the mode
also prints a `status=` line; a plain `$(...)` capture would carry
both lines into the `-gt 0` guard and break it). The dedup goes
through the tested `select-tracker` mode (the #7860 extraction)
rather than an inline search, and the alarm dedups onto the patrol's
own burst-tracker title so a dead patrol and a detected burst share
one open tracker instead of two. The `export`
on the TITLE line is load-bearing, not stylistic: `select-tracker`
reads the title from its own environment (`requireEnv('TITLE')`,
feeding the same `env.TITLE` binding the gh child's embedded jq
filter uses), and a plain shell assignment never reaches the node
child — under the step's `set -euo pipefail` the mode would exit 1
with `missing required env var TITLE` before any issue is filed or
commented, so the canary would red daily with a misleading env-var
error while the liveness alarm itself never fires (moving TITLE into
the step's `env:` mapping works equally well).

The drift
pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`patrol-liveness wiring drift pins`) hold this section to the wiring
state in both directions: the workflow that invokes the mode must keep
the alarm branch (a zero count reds the canary job, not just logs),
and the not-yet-wired caveat cannot come back unless the invocation
goes away.

### The canary's own liveness

The liveness leg above closes one level of the watch-the-watcher
problem and opens the next: the alert canary
(`.github/workflows/alert-canary.yml`, daily 09:05 UTC) is the sole
detector for four windows — the patrol's own liveness, runs stuck
`queued` that never start, fork PRs merged without validation, and
event-triggered reusable-caller startup failures — and nothing
observes the **canary's** absence. A canary that stops triggering
entirely (GitHub's 60-day scheduled-workflow inactivity auto-disable,
a dropped or renamed `schedule:` block, a manual disable in the
Actions UI, a renamed workflow file leaving the pinned path dead)
completes nothing: no `workflow_run` event, no red X, no issue, while
the last run's green record sits in the Actions log forever and all
four windows go quiet together (issue
[#8300](https://github.com/kubestellar/docs/issues/8300), re-filed
after [#8154](https://github.com/kubestellar/docs/issues/8154) closed
via PR #8155's closing keyword while the workflow half stayed
unlanded — the #8106 stranding class one link down the chain; the
homebrew-tap #1136 class; the other siblings cover the leg or rule on
it — tap's patrol carries the same mirror step, console-kb's
scheduled-workflow-failure issue listens for `workflow_run` on its
canary too, console-marketplace's `check-liveness` staleness set
covers every `schedule:`-bearing workflow, and kubestellar-mcp's
never-runs coverage map records a maintainer ruling that watching the
watcher is out of scope there). The canary cannot watch itself: a
dead canary runs no step.

The tested script half is landed: the `canary-liveness-count` mode of
`scripts/startup-failure-patrol.mjs` counts the canary workflow's OWN
runs over a server-side 24h window (`created=<since>..*&per_page=1`
against the canary's own runs endpoint, reading the Actions API's
server-computed `total_count`), prints one `run_count=<N>` line plus
the status vocabulary line (`pass` / `stale` / `query_error`, the same
classification `patrol-liveness-count` carries — the question is
identical, only the watched file differs), exits 0 on a well-formed
zero (the detected state — the alarm branch belongs to the patrol
caller, not the mode), and exits 1 on a failed or unparsable query so
a dead query can never read as a clean or a stale window. The watched
file is pinned as a lib constant
(`ALERT_CANARY_WORKFLOW_FILE` in `scripts/lib/startup-failure-patrol.mjs`),
so a renamed canary file fails the query loudly rather than silently
counting some other workflow's runs. The by-hand form, between patrol
runs:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs canary-liveness-count
```

The `canary-liveness-body` mode renders the alarm text for that state
(the four-windows-dark statement, the failure modes a
schedule-triggered workflow dies of, and this runbook's link). The
workflow half is wired: the mirror observer is the patrol itself
(`.github/workflows/startup-failure-patrol.yml`), the one workflow
that already runs daily (08:13 UTC, ahead of the canary's 09:05 slot,
so the patrol observes a full canary slot), holds `actions: read` +
`issues: write`, and is itself watched by the canary, making the
mutual-watch pair loop-free by construction (each observes the other's
runs, never its output). Its `Check alert canary ran in last 24h`
step calls `canary-liveness-count` on every run, so a canary that
never runs now files an alarm instead of re-opening the four-window
blindness silently (the step landed from the spec carried on
[#8300](https://github.com/kubestellar/docs/issues/8300), the
re-filed tracker of record), and its shape mirrors the liveness step
above:

```yaml
- name: Check alert canary ran in last 24h
  env:
    GH_TOKEN: ${{ github.token }}
    REPOSITORY: ${{ github.repository }}
  run: |
    set -euo pipefail
    COUNT=$(node scripts/startup-failure-patrol.mjs canary-liveness-count | sed -n 's/^run_count=//p')
    echo "Alert canary runs in the last 24h: $COUNT"
    if [ "$COUNT" -gt 0 ]; then
      exit 0
    fi
    export TITLE="Workflow failure: Alert Workflow Canary never runs"
    EXISTING=$(node scripts/startup-failure-patrol.mjs select-tracker)
    BODY_FILE="$(mktemp)"
    node scripts/startup-failure-patrol.mjs canary-liveness-body > "$BODY_FILE"
    if [ -n "$EXISTING" ]; then
      gh issue comment "$EXISTING" --repo "$REPOSITORY" --body-file "$BODY_FILE"
    else
      gh label create "workflow-failure" --repo "$REPOSITORY" \
        --description "Automated: a workflow-failure class the alert gates cannot see" \
        --color "d93f0b" 2>/dev/null || true
      gh issue create --repo "$REPOSITORY" --title "$TITLE" \
        --label "workflow-failure,kind/bug,lifecycle/frozen" --body-file "$BODY_FILE"
    fi
    rm -f "$BODY_FILE"
    exit 1
```

The block above is the landed step's contract (`.github/workflows/
startup-failure-patrol.yml` applies it verbatim, with the `if: always()
&& steps.list.outcome == 'success'` guard, mirroring the audit step's:
the liveness question stands on a clean window too, and a dead patrol
query must not kill it), kept here as the reference shape for the
by-hand form and for any future patrol leg. The same two traps the
patrol-liveness step documents apply verbatim: the
`sed -n 's/^run_count=//p'` pipe reads the count line only (the mode
also prints a `status=` line), and the `export` on the TITLE line is
load-bearing (`select-tracker` reads TITLE via `requireEnv` from its
own environment). The alarm dedups onto its own stable title
(`Workflow failure: Alert Workflow Canary never runs`), distinct from
the patrol's burst-tracker title, because a dead canary and a detected
burst are different incidents.

The drift
pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`canary-liveness wiring drift pins`) hold this section to the wiring
state in both directions: the workflow that invokes the mode must keep
the alarm branch (a zero count reds the patrol job, not just logs),
and the caveat cannot come back unless the invocation goes away.

### The agentic maintenance workflow's own liveness

The two legs above close two levels of the watch-the-watcher problem
and leave a third: the gh-aw generated agentic maintenance workflow
(`.github/workflows/agentics-maintenance.yml`, daily cron `37 0 * * *`)
is the **only expiry mechanism for the repository's standing gh-aw
failure trackers** — its close jobs are what retire a tracker once its
`gh-aw-expires` stamp passes without a recurrence — and it is the one
scheduled workflow in the repository whose own failure or silence
produces no signal anywhere. It carries no `if: failure()` step and no
alert job of any kind; it is not a `*.lock.yml`, so it sits outside
the scope of all three gh-aw monitoring runbooks
([`gh-aw-workflow-disabled-monitoring.md`](gh-aw-workflow-disabled-monitoring.md)
now audits it beside `healthz-monitor.yml`, and the other two watch
locks only); no liveness leg watched it (the mutual-watch pair covers
only itself, and the event-caller watch table enumerates
event-triggered infra callers, which a `schedule:`-triggered workflow
never is); and
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)
now names it as the tenth carve-out in its scheduled-workflow
enumeration (issue
[#8318](https://github.com/kubestellar/docs/issues/8318)). A
maintenance workflow that stops running entirely (GitHub's 60-day
scheduled-workflow inactivity auto-disable, a dropped `schedule:`
block in a regeneration, a manual disable in the Actions UI, a renamed
file leaving the pinned path dead) completes nothing: no tracker
closes, every new gh-aw classification adds another, and nothing turns
red anywhere a responder looks while the last run's green record sits
in the Actions log forever.

The tested script half is landed: the `maintenance-liveness-count`
mode of `scripts/startup-failure-patrol.mjs` counts the maintenance
workflow's OWN runs over a server-side 24h window
(`created=<since>..*&per_page=1` on the workflow's pinned runs
endpoint, the API's server-computed `total_count`), with the watched
file pinned to the lib constant `AGENTICS_MAINTENANCE_WORKFLOW_FILE`
so a renamed maintenance file 404s the pinned URL — a failed query,
exit 1 — rather than silently counting some other workflow's runs:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs maintenance-liveness-count
```

The `maintenance-liveness-body` mode renders the alarm text for that
state (the trackers-never-expire statement and the failure modes a
schedule-triggered workflow dies of), so a maintenance workflow that
never runs now files an alarm instead of expiring the standing
trackers silently. Unlike the canary leg this is a
**one-way watch, not a mutual pair**: the maintenance workflow is
gh-aw-generated ("DO NOT EDIT", header line 1) and cannot be given a
mirror step back, so the patrol is the single observer. The
maintenance workflow cannot observe the patrol's absence either —
that remains the canary's leg above — the three watches together form
a chain, not a loop.

**The workflow half (one step in
`.github/workflows/startup-failure-patrol.yml`) is landed** — the
patrol's `Check agentic maintenance ran in last 24h` step, after the
canary-liveness step, invokes the `maintenance-liveness-count` mode
with the alarm branch below (issue
[#8318](https://github.com/kubestellar/docs/issues/8318) recorded the
two-part ask; its workflow half lost its carrier when #8320's closing
keyword closed the tracker on the script half alone, and #8323
re-filed it — the step is that re-filed carrier, landed by a
workflows-capable lane). The step, runnable
verbatim from the patrol job (the `sed` pipe reads the count line
only — the mode also prints a `status=` line — and the `export` on
the TITLE line is load-bearing: `select-tracker` reads TITLE via
`requireEnv` from its own environment):

```bash
    COUNT=$(node scripts/startup-failure-patrol.mjs maintenance-liveness-count | sed -n 's/^run_count=//p')
    echo "Agentic maintenance runs in the last 24h: $COUNT"
    if [ "$COUNT" -gt 0 ]; then
      exit 0
    fi
    export TITLE="Workflow failure: Agentic Maintenance never runs"
    EXISTING=$(node scripts/startup-failure-patrol.mjs select-tracker)
    BODY_FILE="$(mktemp)"
    node scripts/startup-failure-patrol.mjs maintenance-liveness-body > "$BODY_FILE"
    if [ -n "$EXISTING" ]; then
      gh issue comment "$EXISTING" --repo "$REPOSITORY" --body-file "$BODY_FILE"
    else
      gh label create "workflow-failure" --repo "$REPOSITORY" \
        --description "Automated: a workflow-failure class the alert gates cannot see" \
        --color "d93f0b" 2>/dev/null || true
      gh issue create --repo "$REPOSITORY" --title "$TITLE" \
        --label "workflow-failure,kind/bug,lifecycle/frozen" --body-file "$BODY_FILE"
    fi
    rm -f "$BODY_FILE"
    exit 1
```

The alarm dedups onto its own stable title (`Workflow failure:
Agentic Maintenance never runs`), distinct from the burst-tracker,
patrol-liveness and canary-liveness titles, because a dead expiry
mechanism and a detected burst are different incidents. Close
condition: one run of `agentics-maintenance.yml` completing in the
window; the step re-measures on every patrol run, so the tracker
closes itself only through the close job it watches.

The drift
pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`maintenance-liveness wiring drift pins`) hold this section to the
wiring state in both directions: the workflow that invokes the mode
must keep the alarm branch (a zero count reds the patrol job, not just
logs), and the caveat cannot come back unless the invocation goes
away.

### The canary's own outcome record

One canary run measures five detector windows in sequence — the patrol's
liveness (`Check startup-failure patrol ran in last 24h`), the
run-that-never-starts window (`Check for stuck queued runs`, the
[stuck-queued section](#a-run-that-never-starts-stuck-queued) below),
the merged-without-validation window (`Check for
merged-without-validation runs`, the
[unvalidated section](#a-merge-no-check-ever-ran-for-fork-pr-zero-job-failure)
below), the event-caller window (`Check for event-caller startup
failures`, the
[event-caller section](#event-triggered-reusable-callers-the-eight-file-class)
below), and the push/dispatch window (`Check for push/dispatch
startup failures`, the
[push and dispatch section](#push-and-dispatch-events-the-invisible-push-member)
below).
The canary's final `Emit canary summary` step exists so its own outcome
leaves one grep-able line behind on every exit path; the tested script
half of that record landed with issue
[#7918](https://github.com/kubestellar/docs/issues/7918): the
`patrol-summary` mode's record gained `stuck_status` and
`stuck_run_count` legs (the console
[#25737](https://github.com/kubestellar/console/pull/25737) shape), so
a record can describe both windows a run measured. Issue
[#7929](https://github.com/kubestellar/docs/issues/7929) added the
`unvalidated_status` and `unvalidated_run_count` legs the same way,
so the record covers all three windows a canary run now measures.
Issue [#8067](https://github.com/kubestellar/docs/issues/8067) added
the `event_caller_status`, `event_caller_run_count` and
`event_caller_action` legs the same way (the record half of the
#8062 mode), so the record describes the fourth window
the [event-caller
section](#event-triggered-reusable-callers-the-eight-file-class)
below covers, and the same issue's workflow half binds them from the
canary's event-caller step. Issue
[#8319](https://github.com/kubestellar/docs/issues/8319) added the
`push_dispatch_status`, `push_dispatch_run_count` and
`push_dispatch_action` legs the same way (the record half of the
`push-dispatch-failure-count` mode), so the record describes the
fifth window the [push and dispatch
section](#push-and-dispatch-events-the-invisible-push-member) below
covers, and the same change's workflow half binds them from the
canary's push/dispatch step.

The legs carry the same polarity rules every window leg in the family
carries: an unbound `STUCK_STATUS`/`STUCK_RUN_COUNT` (and, since
#7929, `UNVALIDATED_STATUS`/`UNVALIDATED_RUN_COUNT`; since #8067,
`EVENT_CALLER_STATUS`/`EVENT_CALLER_RUN_COUNT`; since #8319,
`PUSH_DISPATCH_STATUS`/`PUSH_DISPATCH_RUN_COUNT`) defaults to the
literal `unknown`, never `clean`/`0`, so an absent measurement can
never read as a measured clean window; a bound status is validated
against its window's vocabulary (a typo exits 1 before any emission)
— `clean`/`stuck`/`query_error` for the stuck legs,
`clean`/`detected`/`query_error` for the unvalidated, event-caller
and push/dispatch legs — and cross-checked against its count (`clean`
pairs with `0`, `stuck`/`detected` with a positive integer,
`query_error` with the literal `unknown`); a detected window
(`stuck`, `detected`) stays an
info-level incident marker that exits 0, because the alarm belongs to
the step that filed the tracker; and a stuck, unvalidated,
event-caller or push/dispatch `query_error` exits
1 after emitting, because the summary step runs `if: always()` and is
the step that can wash a red out.

The record's action legs (`stuck_action`, `unvalidated_action`, issue
[#7932](https://github.com/kubestellar/docs/issues/7932)) name what
each canary alarm arm DID about the window it measured — the same
class the mcp sibling's [#1573](https://github.com/kubestellar/kubestellar-mcp/issues/1573)
review caught on its alert canary and console's
[#25766](https://github.com/kubestellar/console/issues/25766) caught
on its patrol: a run whose stuck arm commented on or filed the stuck
tracker still emitted `action:"unknown"`, because only the burst
arm's steps write `PATROL_ACTION`. The live instance here: canary run
[48956795731](https://github.com/kubestellar/docs/actions/runs/48956795731)
commented on tracker
[#7925](https://github.com/kubestellar/docs/issues/7925) at
09:17:04Z and emitted `PATROL_SUMMARY` with `action:"unknown"` one
second later. The vocabularies are closed sets: `none` is a MEASURED
clean window, `issue`/`comment` name the alarm branch's filing,
`cancel_clean` names the stuck step's green exit - the re-measure
read the window resolved, whether by accepted cancels confirmed gone
or by terminal residue classified resolved (zero jobs plus a 409/404
probe answer; `STUCK_ACTION` only — the unvalidated class has no
sweep), and
`unknown` is the absent binding, never `none`.

Since issue
[#7973](https://github.com/kubestellar/docs/issues/7973) each action
leg is also **pair-checked against its own status** before anything
is emitted (the coherence the mcp sibling's
[#1595](https://github.com/kubestellar/kubestellar-mcp/issues/1595)
and the kb sibling's
[#4197](https://github.com/kubestellar/console-kb/issues/4197)
reviews forced on their records, and the tap sibling's
[#1028](https://github.com/kubestellar/homebrew-tap/issues/1028)
forced on the run-wide leg): the workflow writes each action word on
the exit path its own measurement selected, so a measured status pins
what its arm's action leg may say. A `clean` stuck window accepts
only `none`, `cancel_clean` or `unknown`; a `stuck`/`detected`
window rejects `none` (the arm that measured a window and recorded
doing nothing is the invisible-filing shape the action leg exists to
prevent); a `query_error` window requires the literal `unknown`
(the step exits before any write); and an `unknown` status keeps any
in-vocabulary action (the one-sided rule, so an unbound status is
never refused for a measurement it did not make). The
`unknown`/`unknown` fallback pair the binding arms deliver when a
step is skipped or dies stays green, while an `unknown` status riding
a numeric count is rejected as a half-captured measurement. The
run-wide `action` leg carries the same guards against
`PATROL_STATUS` (`pass` pairs with `none`/`clean_window`/`unknown`,
`burst` with a filing word never `none`, `query_error` with
`none`/`skipped`/`unknown` — the binding's own fallback arm names
the skipped-after-dead-list state), and its vocabulary is the shared
`PATROL_ACTION_VOCABULARY` constant, so a typo'd binding fails the
step instead of riding the record verbatim. Every wired run today
emits only coherent pairs (verified on the 2026-12-14 canary run
49253630374), so the guards protect against the next workflow
mutation, not a behavior change to any live record.

The action legs' workflow half landed with the script half (the
workflows-capable scanner lane pushing onto the same change, the same
coordination the console #25737 workflow half used): the summary step
binds both action legs from the two alarm steps' outputs with the
absent-measurement `unknown` default, and each alarm step writes its
own action output on every non-error exit path, ahead of the exit it
precedes.

The stuck step writes its action output on every non-error exit path:
`stuck_action=none` on the measured-clean exit (before `exit 0`),
`stuck_action=cancel_clean` after the post-sweep re-measure reads
zero (the green exit — a window the re-measure read resolved is a
MEASURED action, not an unknown one: accepted cancels confirmed gone
or terminal residue classified resolved both reach it),
`stuck_action=comment` before
the alarm branch's comment on the existing tracker, and
`stuck_action=issue` before its new-issue branch — each write ahead
of the `exit 1` it precedes, so the summary step's binding reads it
(the same one-pass-capture-before-the-alarm shape the measurement
legs use). The unvalidated step writes `unvalidated_action=none` on
its clean exit and `unvalidated_action=comment`/`unvalidated_action=issue`
on its alarm branches, the same placement.

The liveness arm was the third and last instance of the class (issue
[#8022](https://github.com/kubestellar/docs/issues/8022)), and its
action leg is now bound, the same explicit-output shape the other
two arms use: the liveness step writes `patrol_action=none` before
the live window's `exit 0` (a MEASURED live window is a measured
`none`, never the absent-measurement literal), `patrol_action=comment`
before the alarm branch's comment on the existing tracker, and
`patrol_action=issue` before its new-issue branch, each write ahead
of the exit it precedes, so the summary step's binding reads it (the
same one-pass-capture-before-the-alarm shape the measurement legs
use). A dead query needs no write: the mode exits 1 inside the
`$( )` under `set -euo pipefail`, the step dies before any output,
and the binding's `|| 'unknown'` fallback carries the
absent-measurement literal, the same polarity every other action
leg has. The summary step binds the run-wide leg beside the other
action bindings:

```yaml
PATROL_ACTION: ${{ steps.patrol-liveness.outputs.patrol_action || 'unknown' }}
```

Every pair the wiring can produce is coherent with the #7973 guard:
`pass`+`none` (the measured live window), `burst`+`comment`/`issue`
(the detected window's filing), `query_error`+`unknown` (the dead
query). Before the binding landed, every canary run read the run-wide
`action:"unknown"` regardless of what the liveness arm did: the
green windows read the absent-measurement literal where the measured
`none` belongs (live: run
[49506421437](https://github.com/kubestellar/docs/actions/runs/49506421437),
2026-12-15, `status:"pass"` with the stuck arm's `cancel_clean` and
the unvalidated arm's `none` bound around it), and a detected
window's record carried no comment-vs-issue word for its own filing
(run
[49253630374](https://github.com/kubestellar/docs/actions/runs/49253630374),
2026-12-14, read `action:"unknown"` on a run whose stuck arm filed
[#7963](https://github.com/kubestellar/docs/issues/7963)) - the
exact invisible-filing shape the action legs exist to prevent, live
from the #7937 wiring until this one closed it. The binding landed
with the runbook half in the same PR, the same coordination the
console #25737 workflow half used.

The workflow half landed with the script half (the workflows-capable
scanner lane pushing onto this PR, the same coordination the console
#25737 workflow half used): the placeholder echo the liveness half
landed (#7886) is gone, replaced by the invocation of the tested mode
with the legs bound from the steps' outcomes (the patrol workflow's
own `Emit patrol summary` step is the in-repo precedent for the
shape):

```yaml
- name: Emit canary summary
  if: always()
  env:
    REPOSITORY: ${{ github.repository }}
    PATROL_STATUS: ${{ steps.patrol-liveness.outcome == 'success' && 'pass' || (steps.patrol-liveness.outcome == 'failure' && (steps.patrol-liveness.outputs.detected == 'true' && 'burst' || 'query_error') || 'query_error') }}
    RUN_COUNT: ${{ steps.patrol-liveness.outputs.count || 'unknown' }}
    STUCK_STATUS: ${{ steps.stuck.outputs.status || 'unknown' }}
    STUCK_RUN_COUNT: ${{ steps.stuck.outputs.count || 'unknown' }}
    STUCK_ACTION: ${{ steps.stuck.outputs.stuck_action || 'unknown' }}
    UNVALIDATED_STATUS: ${{ steps.unvalidated.outputs.status || 'unknown' }}
    UNVALIDATED_RUN_COUNT: ${{ steps.unvalidated.outputs.count || 'unknown' }}
    UNVALIDATED_ACTION: ${{ steps.unvalidated.outputs.unvalidated_action || 'unknown' }}
    EVENT_CALLER_STATUS: ${{ steps.event-caller.outputs.status || 'unknown' }}
    EVENT_CALLER_RUN_COUNT: ${{ steps.event-caller.outputs.count || 'unknown' }}
    EVENT_CALLER_ACTION: ${{ steps.event-caller.outputs.event_caller_action || 'unknown' }}
    PUSH_DISPATCH_STATUS: ${{ steps.push-dispatch.outputs.status || 'unknown' }}
    PUSH_DISPATCH_RUN_COUNT: ${{ steps.push-dispatch.outputs.count || 'unknown' }}
    PUSH_DISPATCH_ACTION: ${{ steps.push-dispatch.outputs.push_dispatch_action || 'unknown' }}
    PATROL_ACTION: ${{ steps.patrol-liveness.outputs.patrol_action || 'unknown' }}
  run: node scripts/startup-failure-patrol.mjs patrol-summary
```

The binding rides the one-pass captures the same changes add: the
liveness step (`id: patrol-liveness`) writes `count=` and a
`detected=true` marker to `$GITHUB_OUTPUT` before its alarm branch
(so a DETECTED dead-patrol window reads `status=burst` at info
level — the alarm exit belongs to that step — instead of being
mislabeled a dead query), the stuck step (`id: stuck`) captures
the mode's whole two-line output once (`run_count=` and `status=`),
writes both to `$GITHUB_OUTPUT` before its alarm branch — the console
#25737 shape, so a detected window's exit 1 cannot take the legs with
it — and the unvalidated step (`id: unvalidated`, #7929) captures its
mode's output the same one-pass way, as do the event-caller step
(`id: event-caller`, #8067) and the push/dispatch step
(`id: push-dispatch`, #8319). The `|| 'unknown'` default on
every binding is the
absent-measurement polarity: a step that never ran leaves the leg at
`unknown`, never `clean`. The by-hand form works from any checkout:

```bash
REPOSITORY=kubestellar/docs PATROL_STATUS=pass RUN_COUNT=0 \
  STUCK_STATUS=stuck STUCK_RUN_COUNT=27 STUCK_ACTION=comment \
  UNVALIDATED_STATUS=detected UNVALIDATED_RUN_COUNT=12 UNVALIDATED_ACTION=issue \
  PUSH_DISPATCH_STATUS=detected PUSH_DISPATCH_RUN_COUNT=37 PUSH_DISPATCH_ACTION=issue \
  node scripts/startup-failure-patrol.mjs patrol-summary
```

The drift pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`canary summary record drift pins`) hold this section to the wiring
state in both directions: the summary step must keep invoking the
tested mode with the one-pass captures behind it, and the
placeholder caveat must not come back unless the invocation does.

### A run that never starts (stuck `queued`)

Every detector above reads a signal a run that enters `queued` and
never starts cannot produce: the patrol reads runs that _concluded_
`startup_failure`, the liveness modes count the patrol's own runs, and
every alert-style notify fires on a failure conclusion — a run with no
conclusion, no jobs and no events matches none of them. This happened
at scale here: 27 runs sat `queued` with zero jobs ever created (issue
[#7904](https://github.com/kubestellar/docs/issues/7904); six from a
2026-12-07 event burst, one scheduled run from 2026-10-07, and twenty
from a 2026-05-15 burst, the oldest a CodeQL run from 2026-05-12 —
this repository's queue latency is ~0s, `run_started_at ==
created_at` on every recent completed run, so a run still `queued`
hours after creation is stuck, not delayed). The class matters most
for a PR-gating workflow: a check stuck `queued` shows no failure to
alert on while silently blocking the merge — the 2026-12-07 batch
included Vitest, Copilot DCO and Duplication Check runs, and only
luck (their PR's later heads re-ran them) kept nothing blocked.

The tested script half is landed: the `stuck-queued-count` mode of
`scripts/startup-failure-patrol.mjs` (the port of kubestellar-mcp's
[#1552](https://github.com/kubestellar/kubestellar-mcp/pull/1552))
counts the repository's runs still `queued` older than
`STUCK_THRESHOLD_HOURS` (default 6h) over a server-side
`created=*..<before>` window — reading the Actions API's
server-computed `total_count` so a fetched-page cap can never
undercount it — prints one `run_count=<N>` line plus the status
vocabulary line (`clean` / `stuck` / `query_error`), exits 0 whether
the count is zero or non-zero (a non-zero count is the detected state
— the alarm branch belongs to the caller), and exits 1 on a failed or
unparsable query or a malformed threshold so a dead query can never
read as a clean window. The workflow half is wired too (issue
[#7910](https://github.com/kubestellar/docs/issues/7910)): the
canary's "Check for stuck queued runs" step
(`.github/workflows/alert-canary.yml`) runs the mode on every daily
canary run and files or comments on a deduplicated
`workflow-failure` tracker when the count is non-zero, reds the job
on a dead query, and exits clean on zero. The manual backstop remains
the by-hand count:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs stuck-queued-count
```

A non-zero count is the alarm. The canary's stuck step now also
carries the self-heal half (issue
[#7925](https://github.com/kubestellar/docs/issues/7925), the
owner-approved direction): before filing, it runs the
`stuck-queued-cancel` mode of
`scripts/startup-failure-patrol.mjs`, which cancels every run in the
SAME server-side window through the repository's own `GITHUB_TOKEN`
(the canary job holds `actions: write`, a scope agent tokens are
denied — the automation that detects the zombie is the one identity
that can also clear it). The sweep applies the class signature before
each destructive POST (issue
[#7947](https://github.com/kubestellar/docs/issues/7947), the console
[#25788](https://github.com/kubestellar/console/issues/25788)/
[#25790](https://github.com/kubestellar/console/pull/25790) and
kubestellar-mcp
[#1598](https://github.com/kubestellar/kubestellar-mcp/pull/1598)
port): age alone does not define this class, so before cancelling a
run the sweep queries `actions/runs/<id>/jobs` and requires
`total_count == 0`. A run still `queued` past the threshold WITH jobs
is a runner-capacity problem (a GitHub-side incident queueing
hosted-runner jobs for hours), not the run-that-never-starts class —
cancelling it would destroy legitimate work in flight silently (a
cancelled run files no failure alert and the re-measure reads the
window clean), so it is skipped with a `skipped=<run-id> jobs=<n>`
line, never cancelled. A jobs query that fails or answers a
non-numeric value is a failure, never a skip: the run is left
un-cancelled and the sweep reds, the same polarity a failed cancel
carries (a dead measurement is never a measured-clean window). The
sweep is idempotent on 404 (a gone run
counts as done) and bounded per run (`STUCK_CANCEL_MAX_PAGES`,
default 10 pages at 100 runs per page), so a partial sweep converges
on later canary runs; the step re-measures after the sweep and only
files the tracker when runs remain queued. A **409 is not "already
cancelled"** (issue
[#7948](https://github.com/kubestellar/docs/issues/7948)): this
repository's first sweep with the mode armed (2026-12-13 canary run
[49091716557](https://github.com/kubestellar/docs/actions/runs/49091716557))
answered 409 on all 27 zombies and left all 27 queued - no other
identity could have cancelled them first (agent tokens are 403 on the
endpoint, and no earlier canary run carried the sweep), and every run
still read `status=queued` with unchanged `updated_at` afterwards. A
409 on a run the server still lists `queued` is **terminal residue**:
a zombie whose queued record the platform cannot transition, which
the cancel endpoint refuses to move - for the canary's token and for
a maintainer's manual cancel alike. The mode counts these on their
own `refused=<run-id>` lines and `refused_count=<N>` leg (never as
`cancelled_count`, the self-contradiction the first sweep's tracker
body carried), and refused residue does not exit the mode non-zero -
the re-measure is the caller's alarm. The workflow half reads the
leg too: the canary's stuck step captures `refused_count` beside its
cancelled capture, and the tracker body it files reports the refusal
as terminal residue with the expiry-only remedy (a refused run
returns the same 409 for a hand cancel), never as a cancelled count
with a permissions guess - a `GITHUB_TOKEN` permission change would
show as 403s in the sweep output, not the 409s run 49091716557
logged. Refused residue clears only by
GitHub-side expiry or a support request. Anything the sweep could not
clear for a different reason (a `GITHUB_TOKEN` permission change
shows as 403s, not 409s) still needs the manual cancel from the
Actions UI or
`gh api -X POST repos/kubestellar/docs/actions/runs/<run-id>/cancel`
(a maintainer step), and a cancellable backlog can be cleared in
one pass:

```bash
gh api "repos/kubestellar/docs/actions/runs?status=queued&per_page=100" \
  --jq '.workflow_runs[].id' \
  | xargs -I{} gh api -X POST repos/kubestellar/docs/actions/runs/{}/cancel
```

The post-sweep re-measure is its own mode, `stuck-queued-residue-count`
(issue [#7947](https://github.com/kubestellar/docs/issues/7947), the
console
[#25807](https://github.com/kubestellar/console/pull/25807) port): a
re-measure that re-runs `stuck-queued-count` trusts the list
endpoint's `status` field, which re-reads the pre-transition state by
construction — the cancel POST is asynchronous, and #7948's terminal
residue keeps `status=queued` forever, so the count-mode re-measure
can never distinguish "still queued" from "refused forever" and the
tracker it files has no end state the canary can reach. The residue
mode reads the SAME server-side window but classifies each run by the
sweep's own convergent semantics: a run with zero jobs whose cancel
endpoint answers 409 (a refusal the server still lists queued) or 404
(gone) is **resolved residue** — printed as
`resolved=<run-id> already_refused` / `resolved=<run-id> gone` and not
counted; a run with jobs (`jobs_waiting=<run-id> jobs=<n>`, the
runner-capacity wait that must not be cancelled), a live cancel path,
or any query failure counts as remaining, so the alarm contract is
unchanged for anything genuinely actionable. Prints
`run_count=<N>` (the remaining count) plus the status vocabulary line
and exits 0 whether N is zero or non-zero; exits 1 on a dead list
query so a dead re-measure can never read as a resolved window:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs stuck-queued-residue-count
```

The canary's stuck step re-measures with `stuck-queued-residue-count`
(issue #7947's workflow half, landed by a workflows-capable lane in
the same PR as the script half): the re-measure invocation is

```yaml
STUCK_AFTER="$(node scripts/startup-failure-patrol.mjs stuck-queued-residue-count)"
```

with the capture line below it unchanged (`COUNT_AFTER` still reads
`run_count=` from the mode's output; the vocabulary line is the same
`clean`/`stuck`/`query_error`). With the residue mode as the
re-measure, a fully-refused cohort reads resolved and the daily
tracker gains the end state the count-mode re-measure could never
reach; the alarm contract is unchanged for anything genuinely
actionable (a run with jobs, a live cancel path, or a failed query
still counts and still reds the canary).

The scheduled canary step landed with issue
[#7910](https://github.com/kubestellar/docs/issues/7910): the
canary's "Check for stuck queued runs" step runs the mode daily,
deduplicates onto the stable tracker title, and reds the canary job
on a detected window (exit 1 after commenting or filing), so the
class now has an automated detector. This section and the mode remain
the record of the contract. The drift pins in
`scripts/lib/startup-failure-patrol.test.mjs`
(`stuck-queued wiring drift pins`) hold this section to the wiring
state in both directions, the same way the liveness pins hold theirs.

### A check-run stuck `in_progress` on a completed run

The sibling of the stuck-queued class one record layer over: instead
of a run whose `status` never left `queued`, this is a check-run
whose `status` never flipped to `completed` on a run that finished
green. Every detector above reads a RUN-level signal (a run's
`status`, its `conclusion`, or a run count), and this run reads
`completed`/`success` on all of them; a `workflow_run`-triggered arm
fires on the run's completion events, which completed normally. The
platform's own records are internally contradictory, which is what
proves the class is a GitHub-side transition failure and not a
still-running job — the live instance (issue
[#8329](https://github.com/kubestellar/docs/issues/8329), PR
[#8322](https://github.com/kubestellar/docs/pull/8322)'s `lint
workflows` check on head `b9f62af`): the actionlint run
[53226282478](https://github.com/kubestellar/docs/actions/runs/53226282478)
completed `success` at 2027-01-02T00:58:33Z, its job (164828576086,
runner "GitHub Actions 1104521961") `success` with every step
`completed`, its check suite (143981555848) `completed`/`success` —
while the check-run itself (same id as the job) still read
`in_progress` with `conclusion: success` and `completed_at` set, 11+
hours later. The impact surface is the merge gate: any check-reading
consumer (the hive automerge sweep, `gh pr checks`, the PR page)
reads the PR as eternally pending on an otherwise green head — 23
pass, 1 skipped, tide pending on labels — with no failure anywhere
to alert on. The actionlint workflow's
`concurrency: cancel-in-progress: true` is a plausible contributor
(a cancelled sibling's check-run record left mid-transition), but
the 00:58 run was the only one on that branch at the time, so the
cause is platform-side, not reproducible from the repository.

The tested script half is landed: the `check-run-stuck-count` mode
of `scripts/startup-failure-patrol.mjs` counts the open PR heads'
check-runs whose `status` is not `completed` while their check suite
IS `completed` — a three-stage query (the
`repos/<repo>/pulls?state=open` head walk bounded at
`CHECK_RUN_STUCK_MAX_PAGES` pages, then one
`repos/<repo>/commits/<sha>/check-runs` page per head projected to
its NON-completed check-runs, then one
`repos/<repo>/check-suites/<id>` status read per non-completed
check-run — a check-run counts only when its suite reads
`completed`, so an ordinary in-flight check on a live suite never
counts). The window is the open PR heads (the impact surface a
merge gate actually reads) rather than all runs, keeping the query
bounded (a handful of SHAs, one page each) where an all-runs shape
would page the whole run history for the same signal. Prints
`run_count=<N>` plus the status vocabulary line (`clean` /
`detected` / `query_error`) and one
`detected=<pr>\t<name>\t<check-run-id>` TSV line per counted
check-run, exits 0 whether the count is zero or non-zero (a
non-zero count is the detected state — the alarm branch belongs to
the caller), and exits 1 on a failed or unparsable heads or
check-runs query or a cap-exhausted head walk so a dead or truncated
query can never read as a clean window. A dead suite lookup in the
third, discrimination stage instead counts the check-run — the
dead-lookup-never-excludes polarity the unvalidated mode's pulls
stage carries (a dead lookup never reads as an in-flight suite).
The workflow half is wired too: the canary's "Check for check-runs
stuck in_progress on completed suites" step
(`.github/workflows/alert-canary.yml`) runs the mode on every daily
canary run, renders the alarm body through the `check-run-stuck-body`
mode, deduplicates onto the stable `Workflow failure: check-run
stuck in_progress on a completed run` tracker title through the
tested `select-tracker` mode, and reds the job (exit 1) after
commenting or filing so a detected window is never silent — the
event-caller leg's shape with the mode name and body swapped. The
`check_run_stuck_*` legs in the `patrol-summary` record carry the
window's verdict, count and the arm's filing word on every canary
run. The by-hand backstop remains, for any head:

```bash
gh api "repos/kubestellar/docs/commits/<head-sha>/check-runs?per_page=100" \
  --jq '.check_runs[] | select(.status != "completed") | "\(.name) \(.status) \(.conclusion // "-")"'
```

A completed run's head answering anything here is the class. The
remedy for a live instance is a maintainer re-run of the affected
workflow on that head (Actions tab, "Re-run jobs" on the run the
check-run names) or any push/rebase to the branch — both mint a
fresh check-run; agent tokens cannot re-run CI at any mode (the
re-run and dispatch endpoints are refused server-side), which is
why the detector files the tracker rather than fixing the instance
in place. The manual walk for the whole repository:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs check-run-stuck-count
```

A non-zero count is the alarm. The drift pins in
`scripts/lib/startup-failure-patrol.test.mjs`
(`check-run-stuck wiring drift pins`) hold this section to the
wiring state in both directions, the same way the stuck-queued pins
hold theirs.

### A merge no check ever ran for (fork PR, zero-job `failure`)

The inverse of the stuck-queued class: instead of a run that never
starts while its PR waits, this is a run that never starts because
its PR was a fork PR whose workflows were never approved — and the PR
merged anyway. Every detector above reads a signal this class cannot
produce: the patrol reads runs that concluded `startup_failure`
(these conclude plain `failure`), the stuck-queued mode reads runs
still `queued` (these concluded), and a `workflow_run`-triggered arm
can never observe a run that never started.

The signature, corrected against the commit-status record
([#8215](https://github.com/kubestellar/docs/issues/8215)): a fork PR
whose GitHub Actions workflows were never approved ("Approve and run"
was never clicked for the head); a maintainer adds `lgtm` +
`approved` labels manually; tide merges minutes later; every
`pull_request` workflow at the PR's head concludes `failure` with
`total_count: 0` from the jobs endpoint, `run_attempt: 1`, logs 404
(never ran), `created_at` = push time and `updated_at` = merge time
to the second. What the zero-job record alone cannot tell you — and
what the earlier wording of this section got wrong on all three
documented instances — is whether the OTHER halves of validation ran:
prow's own presubmits (`pull-kubestellar-docs-build/-verify/-test/
-markdown-lint`) run on the fork PR's head independently of the
GitHub workflow-approval gate, and the merge commit's own push-event
runs re-run every gate whose paths filter the merged files hit.
Verified per instance (issue
[#8215](https://github.com/kubestellar/docs/issues/8215)):
[#7909](https://github.com/kubestellar/docs/pull/7909)'s head
`bd18efe1` carried green prow presubmits minutes before its merge
(the test job's `finished.json` reads `passed: true` at that revision,
2441 tests); [#7917](https://github.com/kubestellar/docs/pull/7917)'s
head `2f5db58a` the same (2462 tests), and the `scripts/` test file
its zero-job runs sat on ran again in the merge commit's own green
push Vitest 30 seconds after the merge; #8172's head `e889a792` the
same (2874 tests) plus a green Netlify deploy preview and six green
merge-commit push gates. So the constant across the class is the
never-approved GitHub-workflow half, NOT "zero validation of any
kind": read the merged head's combined status
(`gh api repos/kubestellar/docs/commits/<head_sha>/status`) and the
merge commit's push runs BEFORE treating a counted window as
unvalidated-merged content.

This class was detected in this repository on 2026-12-11/12 (issue
[#7929](https://github.com/kubestellar/docs/issues/7929)) and again
on 2026-12-23 (tracker
[#8214](https://github.com/kubestellar/docs/issues/8214), the
9-run window of PR
[#8172](https://github.com/kubestellar/docs/pull/8172)):
[#7909](https://github.com/kubestellar/docs/pull/7909) (5 zero-job
red runs, merged 19:15Z Dec 11),
[#7917](https://github.com/kubestellar/docs/pull/7917) (7 zero-job
red runs, merged 03:19Z Dec 12), and #8172 (9 zero-job red runs,
merged 13:53:14Z Dec 23). On every one of the three, prow's
presubmits ran green at the exact head that merged (the per-instance
record is in the corrected signature above), so the zero-job runs are
the GitHub-workflow half's record, not evidence that the content
landed unvalidated. The contrast that isolates the cause:
[#7916](https://github.com/kubestellar/docs/pull/7916), the same
author on the same fork the same night as #7917, had its workflows
approved ("Approve and run") and ran green at its final head. Four
sibling
repositories carried the same class the same week (console-kb
#4161/#4167, console-marketplace #1305 — whose zero-job window hid a
workflow-file edit whose prow-side validation state was never checked
against the commit-status record — and
homebrew-tap #860/#962).

The tested script half is landed: the `merged-fork-unvalidated-count`
mode of `scripts/startup-failure-patrol.mjs` counts the window's
`pull_request` runs concluded `failure` whose jobs endpoint reports
zero jobs at the PR's final head — a three-stage query (the candidates
page `status=failure&event=pull_request&created=<fetch-since>..*`
whose fetch bound is the real `UNVALIDATED_WINDOW_HOURS` window
(default 26h) pushed back 96h
(`DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS`, issue #8306, the
console-kb [#4536](https://github.com/kubestellar/console-kb/issues/4536)
fix shape: the class's `failure` conclusion only arrives at MERGE time
while `created=` keys on push time and the endpoint ignores a
server-side `updated=` filter — verified live in the kb investigation,
so a run pushed outside the window whose flip sits inside it would
otherwise scroll out of every canary's fetch before its conclusion
exists to filter on; the real window is then restored client-side on
each row's `updated_at`, the flip instant, so the mode's semantics
stay "merged within the window"; a row whose `updated_at` is missing
or unparsable is kept — an unknown never excludes, a dropped row
would read as a clean window), then one
`repos/<repo>/actions/runs/<id>/jobs` total_count per candidate, then
one `repos/<repo>/commits/<head_sha>/pulls` per zero-job candidate,
issue #7953) — prints `run_count=<N>` plus the status vocabulary line
(`clean` / `detected` / `query_error`), exits 0 whether the count is
zero or non-zero (a non-zero count is the detected state; the alarm
branch belongs to the caller), and exits 1 on a failed or unparsable
candidates or jobs query, a capped candidate walk, or a malformed
`UNVALIDATED_WINDOW_HOURS` so a dead query can never read as a clean
window. The third stage carries the opposite polarity by contract: a
zero-job failure counts only at the PR's head (`run.head_sha` equals
the PR's current `head.sha`), so a run at a superseded pre-approval
head — and any run on a PR that closed unmerged, whose content never
landed — does not count, while a failed, unparsable, or ambiguous
pulls lookup counts the run: a dead PR lookup never reads as excluded.
An empty `commits/<head_sha>/pulls` answer — the fork-PR head shape,
where that endpoint returns `[]` — falls back to
`repos/<repo>/pulls?head=<owner>:<branch>&state=all` from the
candidate's projected `head_repository`/`head_branch`, with the same
single-PR classification applied to its answer; a counted run whose
PR association still cannot be resolved asserts no merge outcome.
The workflow half is wired too: the canary's "Check for
merged-without-validation runs" step
(`.github/workflows/alert-canary.yml`) runs the mode on every daily
canary run, deduplicates onto the stable
`Workflow failure: merge no check ever ran for` tracker title through
the tested `select-tracker` mode, and reds the job (exit 1) after
commenting or filing so a detected window is never silent — the
stuck-queued leg's shape with the mode name and body swapped. The
by-hand backstop remains, for ad-hoc windows:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs merged-fork-unvalidated-count
```

A non-zero count is the record, not an alarm to fix by re-running:
for a run whose PR is confirmed merged, the runs cannot start now.
**Triage order (the #8215 correction): read the commit-status record
first, re-run only what it shows as never-run.** For the merged
head, `gh api repos/kubestellar/docs/commits/<head_sha>/status`
answers whether prow's presubmits ran (they run on the fork head
independently of the workflow-approval gate — on all three of this
repository's instances they were green at the head that merged), and
the merge commit's own push-event runs answer whether the gates whose
paths filters the merged files hit re-ran on main (a `scripts/` or
`src/` file almost always re-runs Vitest this way; a docs-only file
re-runs the link and lint gates). Only when BOTH halves read
unvalidated — no prow presubmits at the head and no push run covering
the changed paths — re-run the validation the merge skipped
(checkout the merge commit, run the suite) and, if the content broke
something, fix forward. For a counted run whose PR
association could not be resolved, first confirm its PR's outcome —
do not assert a merge until the PR is identified. The prevention is
upstream of the detector, and it is TWO approvals, not one
(the #8172 lesson): `/ok-to-test` clears prow's trigger gate only,
while "Approve and run" in the Actions tab clears the fork-PR
workflow-approval gate — PR #8172 was given `ok-to-test` (prow
removed `needs-ok-to-test`, prow ran green) and still merged with
its GitHub-workflow half dark, because the two gates are different
things. Leave BOTH on a fork PR BEFORE
`lgtm`/`approve`, or make tide's merge query exclude PRs
still carrying `needs-ok-to-test` (an org-level prow config change,
kubestellar/infra — an owner decision, not a repository edit). The
drift pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`merged-fork-unvalidated wiring drift pins`) hold this section to
the wiring state in both directions: the workflow that invokes the
mode must keep the alarm branch (a detected count reds the canary
job, not just logs), and the not-yet-wired caveat cannot come back
unless the invocation goes away.

### Event-triggered reusable callers (the eight-file class)

The shadow class of all three above: the eight **event-triggered
workflows that delegate their entire job body to a
`kubestellar/infra` reusable at a pinned SHA** —
`add-help-wanted.yml` ("Add Help Wanted Label", `issues: labeled`),
`ai-fix.yml` ("AI Fix with Copilot", `issues: labeled` plus
`pull_request_target: opened` and `workflow_dispatch`),
`assignment-helper.yml` ("Assignment Helper", `issue_comment:
created`), `copilot-automation.yml` ("Copilot PR Automation",
`pull_request_target: opened/synchronize/ready_for_review` plus
`workflow_dispatch`), `copilot-dco.yml` ("Copilot DCO",
`pull_request`), `feedback.yml` ("Feedback Wanted",
`pull_request: closed`), `greetings.yml` ("Greetings",
`issues: opened` plus `pull_request_target: opened`) and
`label-helper.yml` ("Label Helper", `issue_comment: created`).
The two dual-trigger members (`ai-fix.yml`, `greetings.yml`) are
covered for their `pull_request_target` runs by the burst
projection above, but the projection's event-scoped select drops
their `issues`-event runs — the #8092 widening, whose own confirmed
instance is the 21 Greetings `issues`-event `startup_failure` runs
of the June-July #6171 window (151.9 hours, zero of which the
five-member table the mode shipped with counted) — and the
#8319 dispatch-member widening added `copilot-automation.yml`
because a dispatched run's event is `workflow_dispatch`, never
`pull_request_target`, so the same select drops its dispatched runs
exactly like an `issues` run (the mcp #1712-family sibling shape
the mcp repository widened in #1914 and the tap in #1295; zero
dispatched `copilot-automation` runs exist on record today, so the
member is preventive - the same posture the event-caller detector
itself landed in). When
one of them cannot even start (a stale infra pin, a callee contract
change, a permissions reshape that blocks the reusable call), every
triggering event produces a run that concludes `startup_failure`
with zero jobs — and **no detector in this repository can see it**:

- the patrol's `list-runs` filters to the `pull_request_target`
  event server-side in its `--jq` projection, by design for the
  burst class — an `issues`, `issue_comment` or `pull_request`
  `startup_failure` is dropped from the TSV before any alarm branch
  sees it;
- the canary's liveness window counts the patrol workflow's own
  runs — an event-triggered workflow has no cadence to be late
  against;
- the stuck-queued window holds runs that never _concluded_ — a
  `startup_failure` run has concluded, so it is not in that window;
- the merged-fork-unvalidated window reads `pull_request` runs
  concluded plain `failure` — these conclude `startup_failure`;
- and a `workflow_run`-triggered arm can never observe a
  `startup_failure` source at all (GitHub never starts the
  downstream run for such a source — the console-kb#3980 proof the
  burst class already cites), so no watch list is the vehicle for
  this class at any conclusion.

**Two confirmed real-world instances in this repository, 33 runs
total, and no issue was ever filed for any of them** (issue
[#8062](https://github.com/kubestellar/docs/issues/8062), the docs
port of the org-wide class console-kb #4311, console #26039,
kubestellar-mcp #1712 and homebrew-tap #1108 carry):

1. **2026-06-26T07:30:11Z through 2026-06-28T01:16:10Z (41.8
   hours): 28 `label-helper.yml` runs plus 3 `feedback.yml` runs**,
   every one `startup_failure` with zero jobs. The workflows carried
   the stale `1a04a3fd` infra pin — the same class as the greetings
   breakage [#6171](https://github.com/kubestellar/docs/issues/6171)
   filed on July 2, but #6171 named only `greetings.yml`; the 31
   runs on these files were never filed, never tracked, and appear
   in no runbook. `label-helper.yml` is the repository's labeling
   automation: for 41.8 hours every comment on every issue and PR
   failed to apply its labels, silently. The pin was refreshed by PR
   [#6120](https://github.com/kubestellar/docs/pull/6120) (merged
   2026-06-28T01:31:43Z) and the window closed with it.
2. **2026-12-07T19:31:39Z and 19:32:13Z: 2 `assignment-helper.yml`
   runs**, ids 47900981729 and 47901026350 (`issue_comment` on main,
   both `startup_failure` with zero jobs), inside the org-wide burst
   tail — the same 19:2xZ window whose Label Helper zombie run
   47900676838 (created 19:28:18Z, still `queued` today)
   became [#7904](https://github.com/kubestellar/docs/issues/7904)'s
   founding instance. The zombie got a detector; the concluded
   `startup_failure` runs beside it got nothing, because the class
   concluded instead of hanging.

The failure mode is structural, not historical: all eight files are
near-identical across the kubestellar repos (every sibling finding
cited above carries the same table), so a future infra pin bump, a
callee contract change, or another permissions reshape lands each of
these workflows back in the June 26 shape — green in the Actions
tab's default view (old runs pushed off page one by newer triggers;
`label-helper.yml` runs ~20k times), silent everywhere else, and the
only detection a human or agent happening to query run conclusions
(the June window took 41.8 hours of that luck and never got a
tracker). Verified 2026-12-17: the five single-trigger workflows hold zero
`startup_failure` runs since 2026-12-10 (and 2026-12-18: `greetings.yml`
and `ai-fix.yml` hold zero current `startup_failure` runs of any kind,
the #8092 widening landing in the same latent-blind-spot posture) and their newest runs are
`success`/`skipped` — which is when the detector should land, before
the next instance.

The tested script half is landed (issue
[#8062](https://github.com/kubestellar/docs/issues/8062)): the
`event-caller-failure-count` mode of
`scripts/startup-failure-patrol.mjs` counts the watch table's eight
workflows' runs that concluded `startup_failure` in a 26-hour window
(`EVENT_CALLER_WINDOW_HOURS`, overridable), querying the
repository-wide runs endpoint with the status and **both window
bounds stated server-side** (`created=<since>..<until>`, the upper
bound the walk's own clock — an open-ended page would serve the
repository's _newest_ matching runs, not the window's, so a
historical by-hand query would page through every newer run first
and count zero watched names; measured live on the June window
before the bound was chosen) and the watch-table name filter riding
the `--jq` projection (`EVENT_CALLER_WATCH_TABLE` →
`buildEventCallerJq`) — the same split the burst mode's `RUNS_JQ`
established. The walk pages on each page's RAW run count (a full
mixed page is the incident shape — the June window interleaved Label
Helper with Greetings runs), stops on the first partial page, and a
page-cap-exhausted walk is FATAL (a truncated window must never read
as a clean one — the homebrew-tap #905 contract the capped walks
here already carry). It prints `run_count=<N>` and
`status=<clean|detected|query_error>`; a non-zero count is the
DETECTED state and still exits 0 (the alarm branch belongs to the
caller), and a failed or unparsable query or a malformed window
exits 1 with NO count line, so a dead query can never read as a
clean window. The watch table is enumerated in the lib
(`EVENT_CALLER_WATCH_TABLE`, names verified against
`/actions/workflows`) and pinned both directions by the drift suite
(`event-caller watch-table drift pins`): a deleted or reshaped
workflow file leaves a stale entry (fails), and a ninth
event-triggered infra caller lands un-enumerated (fails, the
#8092/#8319 predicate: only a `pull_request_target`-ONLY file with
no class trigger and no `workflow_dispatch` trigger stays out of
class).

The workflow half is landed (issue
[#8067](https://github.com/kubestellar/docs/issues/8067)): a
"Check for event-caller startup failures" step in
`.github/workflows/alert-canary.yml` (the stuck step's shape one
window over: one pass over the mode's two-line output, count and
status written to `$GITHUB_OUTPUT` before any alarm branch, dedup
against a stable tracker title through the tested `select-tracker`
mode, filing or commenting on a detected window, exit 1 so the
canary run reds). The by-hand backstop between canary runs is the
verbatim command:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs event-caller-failure-count
```

A non-zero count is the alarm. The manual triage shape is the
runbook's own: confirm the zero-jobs signature on one run
(`gh api repos/kubestellar/docs/actions/runs/<run-id>/jobs --jq
'.total_count'` returns 0), diff the workflow file's `uses:` pin
against the infra repository's current ref, and check the workflow's
`permissions:` block against the callee's needs before editing — the
recorded June instance was pin drift fixed by the next infra sync;
the sibling repositories' July instances were permissions reshapes.
The two recorded windows here resolved by pin refresh and the
org-burst tail respectively, with no workflow edit needed.

The record half landed with issue
[#8067](https://github.com/kubestellar/docs/issues/8067): the
`patrol-summary` record carries `event_caller_status`,
`event_caller_run_count` and `event_caller_action` legs with the
same absent-measurement polarity the stuck and unvalidated legs
carry (unset defaults to the literal `unknown`, never `clean`/
`0`/`none`), the CLI mode validates `EVENT_CALLER_STATUS` /
`EVENT_CALLER_RUN_COUNT` / `EVENT_CALLER_ACTION` against the
`clean`/`detected`/`query_error` and `none`/`issue`/`comment`/
`unknown` vocabularies with the status/count cross-check and the
status/action pair coherence, and a detected window stays an
info-level incident marker that exits 0 while an event-caller
`query_error` exits 1 after emitting (the summary step is the
`if: always()` step that can wash a red out). The summary step binds
the event-caller legs from the `event-caller` step's outputs, with
the same absent-measurement defaults every arm's bindings carry
(`|| 'unknown'`, never a clean default), and the step itself carries
`id: event-caller` with the one-pass two-line capture writing
`count=`/`status=` to `$GITHUB_OUTPUT` before any alarm branch, and
`event_caller_action=none` on the clean exit,
`event_caller_action=comment`/`event_caller_action=issue` before the
alarm branches' filings — each write ahead of the exit it precedes,
the same one-pass-capture-before-the-alarm shape every other arm's
action leg uses. The by-hand form exercises the record legs from any
checkout:

```bash
REPOSITORY=kubestellar/docs PATROL_STATUS=pass RUN_COUNT=0 \
  EVENT_CALLER_STATUS=detected EVENT_CALLER_RUN_COUNT=31 EVENT_CALLER_ACTION=comment \
  node scripts/startup-failure-patrol.mjs patrol-summary
```

The drift pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`canary summary record drift pins`, the event-caller arm) hold this
paragraph to the summary step's real binding state in both
directions: while the bindings are absent the not-yet-bound caveat
must stay, and the moment they land the caveat must flip in the same
PR.

The drift pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`event-caller wiring drift pins`) hold this section to the wiring
state in both directions: the workflow that invokes the mode must
keep the alarm branch (a detected count reds the canary job, not
just logs), and the unwired caveat cannot come back unless the
invocation goes away.

### Push and dispatch events (the invisible push member)

The event-keyed shadow of the event-caller class above (issue
[#8319](https://github.com/kubestellar/docs/issues/8319), the docs
port of the homebrew-tap
[#1294](https://github.com/kubestellar/homebrew-tap/issues/1294)
class's push member, landed there as PR #1295): a run that concludes
`startup_failure` from a **`push` event** (or from a
`workflow_dispatch`) is invisible to every startup-failure detector
this repository runs, and the blind spot is proven live in this
repository's own run record — **37 OpenSSF Scorecard `push`-event
`startup_failure` runs on `main` between 2026-06-24T19:28:10Z and
2026-06-27T22:27:24Z** (first 28124137838, last 28303706682, every
one verified `total_count: 0` on its jobs endpoint — the same
zero-job signature the burst class carries) were filed by nothing,
commented by nothing, and recorded in no runbook, SLO doc or issue.
The June window predates the patrol, but every detector that exists
today is scoped so that the same window tomorrow is still seen by
nothing:

- `list-runs` selects `pull_request_target` only: `RUNS_JQ`'s
  event-scoped select drops a `push` run from the TSV before any
  alarm branch sees it (by design, for the burst class);
- the event-caller walk filters to the eight
  `EVENT_CALLER_WATCH_TABLE` names — OpenSSF Scorecard, the recorded
  instance's own workflow, is not a member (it is not an infra
  reusable caller at all; `copilot-automation.yml`'s dispatched runs
  joined the table with #8319's dispatch member, the push-member
  PR's own widening);
- `patrol-liveness-count` counts the patrol's own runs and
  `canary-liveness-count` the canary's; neither watches scorecard,
  and neither window is about run conclusions at all;
- `stuck-queued-count` scopes to `status=queued`; a
  `startup_failure` run is `status=completed`;
- `merged-fork-unvalidated-count` reads `pull_request` runs
  concluded plain `failure`; these conclude `startup_failure`;
- `scorecard.yml`'s own `alert-on-failure` job (`if: failure()`,
  `needs: [analysis]`) cannot fire for this class by construction: a
  `startup_failure` run starts zero jobs, so the `analysis` job
  never exists for `needs` to sequence against and `if: failure()`
  never evaluates;
- and a `workflow_run`-triggered arm can never observe a
  `startup_failure` source at all (the console-kb#3980 constraint
  every section above cites), so no watch list is the vehicle for
  this class either.

The trigger is exactly the burst class's own cause set arriving on
`push` instead of `pull_request_target` — a permissions reshape
that stops the reusable call from starting — and it re-fires on
**every push to `main`** until fixed, which during an active window
is every merge. The June window's cause: commit `aea1b1fa`
("[sec-check] fix: restrict GITHUB_TOKEN permissions to least
privilege", PR
[#6076](https://github.com/kubestellar/docs/pull/6076)) replaced
scorecard.yml's explicit top-level permissions with `permissions:
read-all` while the callee still needed `security-events: write`
and `id-token: write`; every push for the next 3 days failed at
startup (3 runs on Jun 24, 18 on Jun 25, 9 on Jun 26, 7 on Jun 27),
while the scheduled Monday leg never fired inside the window, so no
`schedule`-event signal existed either; the window closed only at
commit `2a1446e1` ("Sync workflows from kubestellar/infra", PR
[#6120](https://github.com/kubestellar/docs/pull/6120)), an
unrelated sync. The scorecard content went stale for 3 days while
every consumer (branch-protection, SAST and code-review alerts)
read the last successful run.

**The narrower dispatch member (closed with this issue's widening):**
`copilot-automation.yml` carries `workflow_dispatch` beside
`pull_request_target` and delegates its whole job body to a
kubestellar/infra reusable. Before the widening, a dispatched run
that startup-fails was dropped by `list-runs` (event filter), was
not in `EVENT_CALLER_WATCH_TABLE`, and matched no other detector.
The #8319 dispatch member closed it the way the mcp (#1914) and tap
(#1295) siblings closed theirs: `copilot-automation.yml` joined the
event-caller watch table (the [event-caller
section](#event-triggered-reusable-callers-the-eight-file-class)
above records the widened table and the corrected boundary rule - a
`workflow_dispatch` trigger breaks prt-only the same way a class
trigger does), so a dispatched `copilot-automation` run that
startup-fails is counted by the event-caller window's walk. Zero
dispatched `copilot-automation` runs exist on record today, so the
member landed preventively — the same posture the event-caller
detector itself landed in (issue #8062's own words: "which is when
the detector should land, before the next instance").

The tested script half is landed: the `push-dispatch-failure-count`
mode of `scripts/startup-failure-patrol.mjs` is shaped like
`event-caller-failure-count` but keyed on the event instead of the
name — it counts runs with `status=startup_failure` and
`event=push` or `event=workflow_dispatch` over the standard 26-hour
server-side window (both bounds server-side, `PUSH_DISPATCH_WINDOW_HOURS`
to override), with the event filter riding the `--jq` projection
(the `RUNS_JQ` split, one filter over), pagination keying on each
page's RAW count, a page-cap-exhausted walk failing loudly (the tap
#905 contract: a truncated window must never read as a clean one),
and `pull_request_target` excluded by the same projection so the
two arms own nearly disjoint slices of the `startup_failure` space
(the burst projection owns `pull_request_target`; this arm owns
`push` and `workflow_dispatch`). The two overlapping classes: a
dispatched `copilot-automation` or `ai-fix` run is counted by BOTH
arms - this arm's event filter selects `workflow_dispatch`, and the
event-caller walk's name filter selects the watch-table member - so
a run of either class that startup-fails is filed under two
different tracker titles on the same canary run (the
dispatch-member paragraph above records the watch-table half of the
same overlap; zero dispatched `copilot-automation` runs exist on
record, and the one dispatched `ai-fix` run on record, 2026-07-16,
concluded `success`). `schedule` events are owned by no arm at all.
`issues`, `issue_comment` and `pull_request` events are owned by
neither the burst projection nor this arm, but the event-caller
walk still counts any watch-table member's run among them (its name
filter selects the member whatever the event - the #8092 widening's
whole point; its own instance was the 21 Greetings `issues`-event
runs).
It prints `run_count=<N>` plus `status=<clean|detected|query_error>`;
a non-zero count is the DETECTED state and still exits 0 (the alarm
branch belongs to the caller), and a failed or unparsable query or a
malformed window exits 1 with NO count line, so a dead query can
never read as a clean window. The by-hand form, between canary runs:

```bash
REPOSITORY=kubestellar/docs node scripts/startup-failure-patrol.mjs push-dispatch-failure-count
```

A non-zero count is the alarm. The manual triage shape is the
signature check above: confirm the zero-jobs total on one run
(`gh api repos/kubestellar/docs/actions/runs/<run-id>/jobs --jq
'.total_count'` returns 0), then read the failing workflow's own
permissions block against its callee's needs (the recorded instance
was a permissions reshape, not pin drift). The recorded window
resolved through an unrelated sync; the same class re-fires today on
any permissions reshape that lands on a push.

The workflow half — a "Check for push/dispatch startup failures"
step in `.github/workflows/alert-canary.yml`, the event-caller
step's shape one window over (one pass over the mode's two-line
output, count and status written to `$GITHUB_OUTPUT` before any
alarm branch, dedup against the stable title `Workflow failure:
push/dispatch event startup_failure` through the tested
`select-tracker` mode, filing or commenting on a detected window,
exit 1 so the canary run reds) — landed with this section's change
(a workflows-capable lane pushed the step alongside the runbook
flip the drift pins require; the earlier caveat that no lane could
push `.github/workflows/` is retired with it). The record half
landed with it: the `patrol-summary` mode's record carries
`push_dispatch_status`, `push_dispatch_run_count` and
`push_dispatch_action` legs (validated, count-cross-checked and
pair-coherence-checked like every other window's), the summary
step binds them from the push/dispatch step's outputs, and the
step-summary table renders them at their own rows.
The drift pins in `scripts/lib/startup-failure-patrol.test.mjs`
(`push-dispatch wiring drift pins`) hold this section to the wiring
state in both directions: the workflow that invokes the mode must
keep the alarm branch, and the unwired caveat cannot come back once
the step lands.

### The alarm-filing decision (the eleven inline copies)

Every alarm arm above ends in the same filing decision — `if [ -n
"$EXISTING" ]; then gh issue comment ... else gh label create ...
gh issue create ... fi` — pasted inline at **eleven sites across
three alarm workflows plus the patrol's steps** (nine when the
section was written; the canary-liveness alarm added the tenth —
[#8302](https://github.com/kubestellar/docs/pull/8302) landed the
patrol's canary step without re-counting this census — and the
maintenance-liveness alarm added the eleventh):
`netlify-error-reporter.yml` (the deploy-failure, deploy-stale and
freshness-check-failure arms, three sites),
`healthz-monitor.yml` (the outage arm, one site),
`alert-canary.yml` (the patrol-liveness, stuck-queued,
merged-without-validation and event-caller arms, four sites), and
`startup-failure-patrol.yml` (the burst issue's label-ensure and
issue-create steps, split across two steps, plus the
canary-liveness and maintenance-liveness alarms' comment-or-create
blocks, one site each).
While every OTHER
half of the same detector contract — the dedup selection, the body
render, the outcome record — is a tested mode of the patrol
script, the filing decision is hand-copied shell that no gate
holds together: `check_workflow_inline_drift.py` reports **five
drifted inline-copy pairs among exactly these sites** on today's
tree, warning-only, with a remedy line pointing at closed
[#7860](https://github.com/kubestellar/docs/issues/7860) — the
patrol-dedup extraction — whose filing-block half this section now
carries. The class is the one homebrew-tap lived as
[#1084](https://github.com/kubestellar/homebrew-tap/issues/1084)
(seven near-identical blocks across three detector workflows,
extracted into its `scripts/notify-modes/file-alarm.sh` with a
25-assertion red-first suite).

The tested script half is landed: the `file-alarm` mode of
`scripts/startup-failure-patrol.mjs` (the tap's file-alarm.sh
contract ported into this repository's CLI) runs the
`select-tracker` dedup (failed query is fatal — a dead dedup must
never read as no-open-issue, which is the exact failure mode the
inline capture-then-test shape carries), then either comments on
the selected tracker or ensures the alarm label exists and files a
new issue. It prints `action=comment` or `action=issue` on stdout
AHEAD of the gh call it names (the #7932 write-ahead rule), plus
`issue_number=<N>` on the comment branch, and exits 0 after a
successful filing either way — the alarm polarity (exit 1 after
filing) belongs to the calling step, exactly as it does for the
inline blocks it replaces. Per-site vocabulary rides env, not the
mode: `LABEL_NAME`/`LABEL_COLOR`/`LABEL_DESCRIPTION` (the netlify
arms' per-class labels and the healthz outage pair pass their
own), `LABELS` (the created issue's label set), and the
`COMMENT_BODY`/`ISSUE_BODY` per-branch overrides (the tap #1092
slice-C shape, for a caller whose comment and issue bodies
differ). The eleven-case suite in
`scripts/lib/startup-failure-patrol.test.mjs` (`CLI file-alarm`)
pins the argv of every gh child, the write-ahead ordering, the
overrides, the label-ensure tolerance, and the exit polarity,
red-first verified.

The workflow half — re-pointing the eleven inline sites to
`node scripts/startup-failure-patrol.mjs file-alarm` — is carried
here for a workflows-capable lane to apply (this repository's agent
tokens cannot push `.github/workflows/`). The replacement is mechanical per site:
export `TITLE` (the site's stable tracker title) and set `BODY`
(the site's already-rendered alarm body), invoke the mode, and
keep the site's own `exit 1` alarm polarity after it. The
`file-alarm extraction drift pins` suite in
`scripts/lib/startup-failure-patrol.test.mjs` holds this section
to the wiring state in both directions: while no workflow invokes
the mode this section must keep the unlanded caveat, and the
moment a site is rewired the inline paste cannot come back at that
site.

## Triage

1. **Do not edit any workflow file in response to the burst.** The affected
   files run fine on other triggers and were unchanged at onset; churning
   them adds a second, real breakage on top of a platform-side one.
2. Confirm the signature above (zero jobs, 404 logs, green `pull_request`
   runs on the same head).
3. Check siblings: the same `gh api` query against `kubestellar/console`,
   `kubestellar/console-kb`, `kubestellar/kubestellar-mcp`,
   `kubestellar/console-marketplace`, `kubestellar/homebrew-tap`. If they
   fail identically in the same window, the cause is org-level or
   platform-level, not this repository's.
4. The root-cause investigation (org Actions settings, rulesets, GitHub
   support) is owner-only; it is parked on
   [kubestellar/console#25210](https://github.com/kubestellar/console/issues/25210)
   with the maintainer options already laid out.

## Recovery

This class has historically self-recovered (the 2026-11-09 and early
2026-12-04 bursts in sibling repositories did; this one passed the 5-day
mark on 2026-12-09 and recovered the same day at 15:33:26Z, through the
owner-side policy change rather than any repository edit — the Current
Status record above carries the boundary runs). For the next occurrence,
when runs start creating jobs again:

1. Verify the next `pull_request_target` run on a real PR concludes with
   jobs (any conclusion with `total_count > 0` means the class is over).
2. Audit the outage window for effects specific to this repository: PRs
   that merged with no label applied (the Labeler was dark), PRs that
   never got a PR-verifier check (the merge gates ran anyway, so none were
   blocked, but the record of what was verified is thinner), and any
   issue-labeled `ai-fix` dispatch that never ran — for the 2026-12-04 to
   2026-12-09 window that third item is empty by measurement (the
   dispatch path stayed healthy; see the Current Status record above).
   That audit is owed as a postmortem: 637 in-class runs
   with the four conveniences dark, every one of them PRs that merged on
   green `pull_request` gates alone.
3. Record the clear time (first green `pull_request_target` run) in this
   runbook's Current Status, so the outage window is bounded in the record.
   If the patrol's workflow half has landed by then, its clean-window
   comment on the burst tracker is the evidence a maintainer closes the
   tracker on.

## Why No Alert Exists (and what would not work)

Two proposed remedies are provably dead and must not be re-attempted without
new evidence:

1. **A `workflow_run`-triggered `startup_failure` arm** (watch-list addition
   plus a `conclusion == 'startup_failure'` gate):
   kubestellar/console-kb#3980 demonstrated with live post-merge data (22
   exposures of the landed arm, 81 downstream alert runs, zero issues
   filed) that GitHub never dispatches a `workflow_run`-triggered run for a
   source run that concluded `startup_failure`. The arm landed in
   console-kb on 2026-12-04 and 98 of 98 `startup_failure` source
   completions that day still produced zero alert runs.
2. **Watching the `pull_request`-triggered checks**: they stay green by
   definition of the class.

The only viable detector demonstrated is a scheduled Actions-API patrol (a
cron workflow that lists recent `pull_request_target` runs and files an
issue when it sees a streak of `startup_failure` with zero jobs), landed in
every sibling repository and now in this one as
`.github/workflows/startup-failure-patrol.yml` (the folded workflow spec
carried on [#7856](https://github.com/kubestellar/docs/issues/7856), landed
by that tracker's workflows-capable lane).

## Escalation

- Streak under 1 hour, this repo only: monitor; historical bursts
  self-recovered.
- Streak over 2 hours, or present in siblings: comment on
  [kubestellar/console#25210](https://github.com/kubestellar/console/issues/25210)
  so the owner's org-level investigation has the current data.
- The burst tracker (once the patrol files one) is labeled
  `workflow-failure,kind/bug,lifecycle/frozen` so `stale.yml` cannot
  auto-close it mid-burst; it closes on the patrol's clean-window comment,
  never automatically. The 2026-12-09 record adds the fold-carrier vector
  to that guard: a tracker can also be closed by an automated
  fold-and-sweep (a finding folded into it for consolidation, then the
  carrier closed), which no label discipline stops — the close audit
  (issue [#7869](https://github.com/kubestellar/docs/issues/7869)) is the
  post-hoc observer for that class; run it before treating any tracker
  close as the close condition having been met. The 2026-12-10 record adds
  the third vector: the owner can also shut a tracker directly on remedy
  evidence (the first-run filing's "detector replay" close, recorded in
  the Detection section's filing subsection) — a legitimate disposition
  that the audit still reports as a violation line; read the close
  comment before judging.

## Recording the Incident

Use the [Incident Postmortem issue
template](https://github.com/kubestellar/docs/blob/main/.github/ISSUE_TEMPLATE/incident_postmortem.yaml)
for the 2026-12-04 to 2026-12-09 burst now that it has cleared: onset and
clear times (2026-12-04T03:30:02Z to 2026-12-09T15:33:26Z), per-workflow
run counts, the sibling correlation table, and which PRs merged with the
privileged-trigger conveniences dark.
