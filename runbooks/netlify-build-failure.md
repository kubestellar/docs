# Runbook: Netlify Build Failure (Alerted by `netlify-error-reporter.yml`)

## Scope

Applies to a build-time failure of the Netlify deploy for `main` or a
`docs/*` version branch — the case handled by
`.github/workflows/netlify-error-reporter.yml`, distinct from a runtime
regression in an otherwise-successful deploy (see
`runbooks/deploy-rollback.md`) or a stale readiness endpoint (see
`runbooks/slo.md`). If the `netlify-error-reporter.yml` workflow's own
scheduled watchdog job (`check-deploy-freshness`) is itself failing to
run, see
`runbooks/netlify-freshness-check-failure-monitoring.md` instead.

## How this alert reaches you

- For a PR/deploy-preview build, `netlify-error-reporter.yml` posts a
  **comment on the PR** with the deploy ID, a link to the Netlify admin UI,
  and an excerpt of the build log.
- For a failed **production** deploy (Netlify deploy context `production`,
  i.e. a commit on `main`), it instead opens or updates a
  `[netlify-deploy-failure]`-tagged issue
  (labels `ci-failure,kind/bug,netlify-deploy-failure`). Failed
  deploy-preview and branch-deploy builds never touch this issue. Its body
  and its "still failing" comments both link this runbook (the
  `See runbooks/netlify-build-failure.md ... for diagnosis and recovery
steps` line the workflow writes on both paths), so a responder landing
  on the issue reaches the triage steps directly.
- **More than one open `[netlify-deploy-failure]` issue is no longer the
  workflow's own failure mode.** The dedup check that
  [#6914](https://github.com/kubestellar/docs/issues/6914) filed on (the
  20-most-recently-created page plus a client-side grep, which filed
  duplicate #6905 beside still-open #6828) is gone: the "Open issue for
  direct-to-main failures" step now asks the GitHub search API for open
  issues carrying the dedicated `label:netlify-deploy-failure`
  (server-side, not page-capped, no `in:title` token match), and comments
  on the first match instead of creating. A second open issue with the
  label today means the search itself failed (the step falls back to
  creating when the query errors), or a human re-opened one beside a newer
  tracker — treat both as one incident, close the older one as a duplicate
  once triaged, and diagnose using whichever has the most recent deploy
  ID. The label-scoped shape and its no-title-search rule are pinned by
  `src/__tests__/netlify-freshness-doc-drift.test.ts`'s claim-3 arm, so
  the runbook and the workflow cannot drift silently apart again.
- **Impact while open:** the live site is serving whatever content was
  published by the _last successful_ deploy — not the latest commit on
  `main`. This is a content-staleness risk, not a site-down incident; the
  running production instance's `/api/healthz`/`/api/livez` are unaffected
  because they check the already-deployed content tree, not the failed
  build.

## Diagnosing the failure

1. Open the deploy's admin URL from the PR comment or issue body (or the
   [Netlify deploys list](https://app.netlify.com/) for the
   `kubestellar-docs` site) and read the full build log — the alert only
   includes a short `error|fail|fatal` grep excerpt from the `building`/
   `preparation` log sections, which can miss the real root cause.
2. Common causes, roughly in order of frequency for this repo:
   - **Dependency install failure** — `npm ci` failing on a lockfile/
     registry mismatch. Reproduce locally with `npm ci` from a clean
     checkout of the failing commit.
   - **Type or lint errors surfaced only at build time** — run
     `npm run build` locally (or `npx tsc --noEmit`, matching
     `.github/workflows/typecheck.yml`) against the same commit.
   - **Bad `netlify.toml` / build environment change** — check whether the
     commit touched `netlify.toml`, `NODE_VERSION`, or
     `scripts/netlify-ignore.sh` (the `[build] ignore` command); a
     non-zero/unexpected exit there changes which branch deploys build at
     all.
   - **Missing or invalid environment variable/secret** — the build relies
     on `NEXT_PUBLIC_BRANCH` (via `netlify.toml`) and any Netlify-side
     env vars configured outside this repo; a removed or renamed one fails
     the build with no corresponding code change to point at.
   - **Out-of-memory / timeout** on Netlify's build runner for an
     unusually large content or dependency change.
3. If the log doesn't make the cause obvious, retry the deploy from the
   Netlify dashboard ("Retry deploy") to rule out a transient
   infrastructure issue before spending time bisecting the commit.

## Recovery

1. **Direct-to-main failure (the common case this alert targets):** open a
   revert PR for the offending commit(s) so the next push builds cleanly,
   or push a forward-fix commit if the cause and fix are both well
   understood. A build failure on `main` does not roll back what's already
   live — the previous successful deploy keeps serving until a new commit
   builds successfully, so there is no separate "rollback" action beyond
   fixing or reverting the source.
2. **PR/deploy-preview failure:** fix the PR branch and push; Netlify
   rebuilds the preview automatically. No production impact.
3. The workflow auto-closes the `[netlify-deploy-failure]` issue only when
   production is verifiably healthy: a successful Netlify `status` event
   for a commit contained in `main`, where the Netlify API confirms a
   `production` deploy for that commit that is `ready` and is the site's
   currently published deploy. Deploy-preview and branch-deploy successes
   (for example the preview of a fix PR) never close it, and if the check
   cannot be completed (missing `NETLIFY_API_TOKEN`, API error) the issue
   stays open. Because Netlify posts no commit status for production
   deploys on `main`, the 6-hourly `check-deploy-freshness` job is a second
   close trigger: it closes the issue when the site's published deploy is a
   `ready` `production` deploy of the exact HEAD of `main`. Both paths need
   the `NETLIFY_API_TOKEN` secret; without it the issue is never auto-closed.
   If it is still open after a healthy production deploy, close
   it by hand with a comment noting the fixing commit.

## Escalation

If the build keeps failing after a revert/forward-fix and root cause is
unclear (e.g. suspected Netlify-side outage or a secret only a maintainer
can rotate), escalate using the "Incident Postmortem" issue template
(`.github/ISSUE_TEMPLATE/incident_postmortem.yaml`) if the staleness
window is user-impacting, and reference the `[netlify-deploy-failure]`
issue and this runbook from it.
