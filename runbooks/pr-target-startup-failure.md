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

**Ongoing incident (as of the 2026-12-09 08:20 UTC verification, 5+ days
in).** The last `pull_request_target` success in this repository was the
Labeler at 2026-12-01T23:07:23Z (run
[46766683791](https://github.com/kubestellar/docs/actions/runs/46766683791),
branch `fix/contributor-profiles-7654`). After a quiet window (no in-class
runs at all from Dec 2 through Dec 4 03:30 UTC), the org-wide burst reached
this repository at 2026-12-04T03:30:02Z and every in-class run since has
concluded `startup_failure`: **612 of 612 runs, zero successes** (per-day:
100 on Dec 4, 97 on Dec 5, 81 on Dec 6, 167 on Dec 7, 121 on Dec 8, and 46
on Dec 9 through the 08:20 UTC check). Newest verified at that check: run
[48248784074](https://github.com/kubestellar/docs/actions/runs/48248784074)
(Copilot PR Automation, `guide/docs-pr-testing-7851`, 07:03:44Z) — zero
jobs (`total_count: 0` from the jobs API), 404 logs. The 26-hour window at
the same check held 135 in-class runs (PR Verifier 39, Labeler 31, Copilot
PR Automation 30, AI Fix with Copilot 18, Greetings 17).

The same condition is live org-wide in every sibling repository (verified
2026-12-09 08:20 UTC, in-class counts over the same 26-hour window: console
1000+ page-capped, console-kb 134, console-marketplace 112, kubestellar-mcp
82, homebrew-tap 64; newest in-class `startup_failure` per repo: console
08:14:52Z, console-marketplace 07:49:44Z, homebrew-tap 07:42:26Z,
kubestellar-mcp 07:38:05Z, console-kb 06:16:39Z), each repo's last
`pull_request_target` success predating 2026-12-02. The root-cause
investigation is owner-side and parked on
[kubestellar/console#25210](https://github.com/kubestellar/console/issues/25210)
(org-level Actions settings are not readable by repository tokens; nothing in
any repository's files changed in the onset window).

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
landed at that close; it has now, from the folded spec carried on
[#7856](https://github.com/kubestellar/docs/issues/7856) (the tracker of
record for it). **That tracker ends only when the workflow
lands and its first run reports** — never on a merged PR that merely
touches this runbook's text; with this PR the first half of that condition
is met, and the tracker waits on the patrol's first run reporting.

While the class is live here, PR authors on this repository get no
PR-verifier check run, no greeting, no automatic label, and no Copilot
automation — the five privileged-trigger conveniences are dark — while every
`pull_request`-triggered gate (Vitest, markdownlint, link checks) runs and
passes on the same heads.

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

**Manual (the only detection until the patrol's workflow half lands):**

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
workflow half's tracker of record): a daily cron slot at 08:13 UTC plus
`workflow_dispatch`, `permissions: read-all` at the top with
actions-read/issues-write/contents-read scoped to the patrol job, and
orchestration delegated to the tested modes — dedup by title search against
the stable title `Workflow failure: pull_request_target startup_failure
burst`, comment on the open tracker or file a new one, and a clean-window
step that posts the all-clear on a zero-run window. A failed query reds the
job (list-runs exits 1) instead of reporting a false all-clear. To run the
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

The workflow half — an "Audit closed burst trackers" step in
`.github/workflows/startup-failure-patrol.yml` after the patrol-summary
step, guarded on the list step's success — is wired: the step runs the
by-hand command above on every patrol run (burst and clean window alike),
reusing the job's existing permissions, with the same exit polarity the
CLI carries (historical violations recorded and exit 0, a failed query
reds the job). The by-hand command still works from any checkout between
patrol runs, exactly as the siblings' audits did before their wiring
landed.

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
mark on 2026-12-09, so "wait it out" is not a strategy — the Dec-4 30-hour
precedent is not an upper bound). When runs start creating jobs again:

1. Verify the next `pull_request_target` run on a real PR concludes with
   jobs (any conclusion with `total_count > 0` means the class is over).
2. Audit the outage window for effects specific to this repository: PRs
   that merged with no label applied (the Labeler was dark), PRs that
   never got a PR-verifier check (the merge gates ran anyway, so none were
   blocked, but the record of what was verified is thinner), and any
   issue-labeled `ai-fix` dispatch that never ran.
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
  never automatically.

## Recording the Incident

Use the [Incident Postmortem issue
template](https://github.com/kubestellar/docs/blob/main/.github/ISSUE_TEMPLATE/incident_postmortem.yaml)
once the burst clears: onset and clear times, per-workflow run counts, the
sibling correlation table, and which PRs merged with the privileged-trigger
conveniences dark.
