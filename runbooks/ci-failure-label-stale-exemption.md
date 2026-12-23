# Runbook: `ci-failure`-Labeled Alert Issues and the Stale Bot

## Scope

Applies to the two automations that auto-file or auto-comment on a
`ci-failure`-labeled tracking issue when something breaks:

- `.github/workflows/generate-leaderboard.yml` — scheduled 6x/day; its
  `if: failure()` step opens/updates a `[leaderboard-gen-failure]` issue
  labeled `ci-failure` (creating the label itself if missing).
- `.github/workflows/netlify-error-reporter.yml` — triggered by the
  `status` event on a failed Netlify deploy; also applies the
  `ci-failure` label.

## Landed state: the exemption is in `stale.yml` (fixed in #7073)

`.github/workflows/stale.yml` delegates to `kubestellar/infra`'s
`reusable-stale.yml`, whose default `exempt_labels` list does not
include `ci-failure`. Since 2026-09-24 (PR
[#7073](https://github.com/kubestellar/docs/pull/7073), closing
[#6773](https://github.com/kubestellar/docs/issues/6773)),
`docs/stale.yml` overrides that input:

```yaml
exempt_labels: security,bug,enhancement,good first issue,help wanted,hacktober-fest,lifecycle/frozen,stale-exempt,ci-failure,site-outage,kind/incident
```

`ci-failure` (with `site-outage` and `kind/incident`) is in the override,
so a `ci-failure`-labeled tracking issue is NOT eligible to be
auto-labeled `lifecycle/stale` or auto-closed by the daily `stale.yml`
run while the override is in place (`generate-acmm-history.yml`'s
equivalent failure path uses label `bug`, which the default already
exempts, so it was never affected).

## Detecting a regression of the exemption

A `ci-failure` issue being marked `lifecycle/stale` today means the
EXEMPTION REGRESSED — the `exempt_labels` override was removed from
`stale.yml`'s `uses:` call (or the reusable workflow's default changed
underneath it) — not that the exemption never existed. Check by hand:

1. Read the override in
   [.github/workflows/stale.yml](../.github/workflows/stale.yml): the
   `exempt_labels:` line under the `uses:` call must still carry
   `ci-failure`. `gh api repos/kubestellar/docs/contents/.github/workflows/stale.yml --jq .content | base64 -d`
   shows the live file without a checkout.
2. List open issues labeled `ci-failure`:
   `gh issue list --repo kubestellar/docs --label ci-failure --state open`.
   Any of them carrying `lifecycle/stale` (or having been auto-closed
   by the stale bot) is the regression's signature.
3. If an issue was already stale-closed by a regression window, reopen
   it with a comment naming the regression window (the stale-closing
   run and the missing-override period) so the closure does not read
   as a maintainer decision.

## Recovery

Restore the `exempt_labels` override in `stale.yml`'s `uses:` call (a
`.github/workflows/*` change, so it needs a maintainer with `workflows`
permission to land), re-adding `ci-failure` (and `site-outage`,
`kind/incident` if they were dropped with it). Any issue the stale bot
closed during the regression window should be reopened with a comment
recording why its closure was not a triage decision. While the override
is missing, the interim manual protection is the same as before the
fix: apply `lifecycle/frozen` or `stale-exempt` by hand to
`ci-failure`-labeled issues that still matter, and close resolved ones
explicitly with a resolution comment rather than letting the stale-bot
do it.
