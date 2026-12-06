# Runbook: Version Branch / Version Config Rollback

## Scope

Applies to the automated version-branch pipeline in this repo:

- `.github/workflows/create-version-branch.yml` — triggered by
  `workflow_dispatch` or a `repository_dispatch` (`create-version-branch`)
  event from a source project's release workflow. It pushes a new
  `docs/<project>/<version>` branch directly from `main`, then opens a PR
  updating `src/config/versions.ts` and `public/config/shared.json` and
  immediately comments `/lgtm` and `/approve` on that PR so it auto-merges
  via Prow.
- `.github/workflows/sync-console-release-versions.yml` — a related,
  lower-risk nightly job that performs the same `versions.ts`/`shared.json`
  update for console releases, but opens a plain PR for human review and
  does **not** self-approve. A failed run now files/comments on a
  `[sync-console-versions-failure]`-tagged `ci-failure` issue (added in
  [#6916](https://github.com/kubestellar/docs/pull/6916); confirmed firing
  in [#6989](https://github.com/kubestellar/docs/issues/6989)) — see
  "Detecting a failed sync" below.

This runbook is specific to the version-routing config
(`src/config/versions.ts` / `public/config/shared.json`), which controls
the version picker, each project's `basePath`, and which branch is served
as "latest"/`currentVersion`, and to the `docs/console/*` version branches
that config points at. It is distinct from
`runbooks/deploy-rollback.md`, which covers a bad deploy of already-correct
content, and `runbooks/slo.md`, which covers readiness of the currently
deployed instance.

## Known gap: version branches freeze at creation time

Until the workflow half of
[#7730](https://github.com/kubestellar/docs/issues/7730) lands, the daily
sync's `Ensure console version branches exist` step is **create-only**: it
checks `git ls-remote` for each released version's `docs/console/<version>`
branch, prints `✅ Branch <branch> already exists`, and moves on. It never
fast-forwards or otherwise updates an existing branch, so **each version
branch is frozen forever at whatever `main` looked like when the branch was
first pushed**.

This is not a race that occasionally bites - it is the design. The
consequence, measured 2026-12-06: `docs/console/0.4.0`, the branch the
version config on `main` serves as `v0.4.0 (Latest)` (`isDefault: true`),
was cut at commit `0669ee5` (2026-12-05 03:00 UTC), three and a half hours
**before** the v0.4.0 release-announcement content merged to `main`
([#7725](https://github.com/kubestellar/docs/pull/7725), 06:34 UTC). The
branch therefore stands 29 commits behind `main` and its Netlify deploy
(`https://docs-console-0-4-0--kubestellar-docs.netlify.app`, served by the
generic `[context.branch-deploy]` in `netlify.toml`) shows:

- `Current Console Release: v0.3.18` on `/docs/console/console-overview`
  (verified live 2026-12-06; `main`'s deploy correctly says v0.4.0);
- no v0.4.0 release-announcement page and no December 2026 news section;
- 28 content/source files drifted from `main`, including
  `docs/content/console/architecture.md` and `installation.md`.

The same freeze affects older branches (the `docs/console/0.3.43` tip is
dated 2026-11-09 and 2,399 commits behind `main`), but 0.4.0 is the one
that matters: the version selector marks it "Latest", so a reader picking
it gets docs that contradict the release they just read about. Every daily
run of the sync workflow concludes `success` throughout - the freeze
produces **no red check and no issue**, which is why the section below
("Detecting a frozen version branch") is needed at all.

The fix is specified in
[#7730](https://github.com/kubestellar/docs/issues/7730) and carried by
[#7734](https://github.com/kubestellar/docs/pull/7734): the step becomes
fast-forward-when-possible (a branch whose tip is an ancestor of `main`
gets pushed up to `main`'s tip), and a branch that has **diverged** from
`main` (someone committed to it directly) is left untouched with a
`::warning::` rather than rewritten - fast-forward-only was the explicit
decision there, because rewriting a published version branch can break
reader bookmarks and any branch-local hotfixes. That change lives under
`.github/workflows/`, so it needs the workflows lane or a maintainer; this
runbook records the manual detection and repair until it lands, and the
doc-drift test
(`src/__tests__/version-branch-freeze-doc-drift.test.ts`) forces this
section's framing to flip in the same change that lands the workflow fix.

## Why this needs its own runbook

`create-version-branch.yml` writes a new git ref directly (no PR, no
review) and then self-merges the PR that repoints production version
routing, via its own `/lgtm`/`/approve` comment. A malformed trigger input
(wrong `version`, wrong `source_repo`/`source_branch`, or `set_as_latest`
incorrectly `true`) can reach production with no human in the loop between
the bad input and the config change going live.

## Detecting a bad automated version-branch/config push

**Fixed (was tracked in issues #6694/#6718, implemented in
[#6916](https://github.com/kubestellar/docs/pull/6916)):** if the daily
cron job fails (auth error, API rate limit, script bug, etc.), a
`Create issue on failure` step (`if: failure()`, `actions/github-script`)
opens or comments on a deduplicated, `ci-failure`-labeled issue tagged
`[sync-console-versions-failure]` linking back to the failed run — see
[#6989](https://github.com/kubestellar/docs/issues/6989) for a real
instance. A silent failure here would otherwise mean the docs version
picker goes stale for an arbitrary number of days after a new stable
console release ships, so treat an open `[sync-console-versions-failure]`
issue, or "no recent `📖 Sync console docs versions` PR after a new
console release" with no such issue open, as the two symptoms to check
first.

Symptoms that point to this pipeline rather than a normal content/deploy
issue:

- The version picker on the live site shows a new entry with the wrong
  label, or the wrong entry is marked as "latest"/default.
- A version's docs unexpectedly point at the wrong branch (e.g. selecting
  version X renders content that doesn't match that version's release).
- `currentVersion` for a project changed without a corresponding real
  release (check `src/config/versions.ts` history on `main` — look for a
  commit whose diff was authored by `github-actions[bot]` around the
  suspected time, on a PR that has **no independent human reviewer** other
  than the `/lgtm`/`/approve` comment posted by the same workflow run).
- A `docs/<project>/<version>` branch exists that doesn't correspond to any
  real tagged release in the source project's repo.

## Rollback: bad `versions.ts` / `shared.json` change

1. Find the offending commit on `main` (the PR title is
   `📖 Update <project> docs to v<version>`; check
   `git log --oneline -- src/config/versions.ts public/config/shared.json`).
2. Revert it: `git revert <sha>` and push directly, or open a revert PR if
   time allows a normal review — either restores the previous, correct
   version-routing config immediately.
3. Confirm the version picker and `basePath` routing are correct again by
   loading the live site and checking the affected project's version
   dropdown.
4. Do **not** re-run `create-version-branch.yml` with the same inputs until
   the bad trigger input has been identified and corrected upstream (e.g.
   the source project's release automation that fired the
   `repository_dispatch` event).

## Detecting a failed sync

`sync-console-release-versions.yml` now alerts on failure (see above), so
the primary signal is an open `ci-failure`-labeled issue titled
`[sync-console-versions-failure] ...`. If one is open:

1. Check the linked run for the underlying cause (expired
   `WORKFLOW_SYNC_TOKEN`, GitHub API rate limit, or a
   `scripts/update-version.js` error in the failed run's logs).
2. Re-run the workflow via `workflow_dispatch` after fixing the cause.
   Unlike `healthz-monitor.yml`'s alert issues, this workflow's alert step
   does not auto-close on the next successful run — close the
   `[sync-console-versions-failure]` issue manually once resolved.

If no alert issue is open but the version picker still looks stale (e.g. a
console release is newer than the entry in `src/config/versions.ts` on
`main` and it's been more than ~24h since that release published), that
means the workflow ran and reported success but produced no PR — expected
when there is no new stable console release to sync, not a bug.

## Detecting a frozen version branch

The freeze produces no failed run and no issue (every daily sync ends
`success` while the branch stands still), so the check is a diff against
`main`:

1. Find the version the picker is actually serving for the project (for
   console: the `latest` entry in `src/config/versions/data/console.ts`),
   then compare tips:
   `git rev-list --count origin/docs/console/<version>..origin/main`.
   Zero means the branch is current; a growing count with green daily runs
   means the create-only freeze is in effect.
2. Confirm the symptom on the branch's Netlify deploy
   (`https://docs-console-<version-dashed>--kubestellar-docs.netlify.app`,
   served by the generic `[context.branch-deploy]` in `netlify.toml`; most
   console branches have no explicit context entry, and do not need one).
   The banner on `/docs/console/console-overview` is the fastest tell: it
   renders `Current Console Release: vX.Y.Z` from
   `docs/content/console/console-overview.md` on the branch, so a version
   older than the branch's own name means frozen content.
3. Check whether the branch can be fast-forwarded at all:
   `git merge-base --is-ancestor origin/docs/console/<version> origin/main`.
   If the branch tip is **not** an ancestor of `main`, someone has
   committed to the branch directly and a fast-forward repair is
   impossible without rewriting published history - escalate to a
   maintainer decision instead of force-pushing.

## Rollback: bad version branch

1. If the pushed `docs/<project>/<version>` branch is wrong (wrong content,
   wrong name, or shouldn't exist), delete it:
   `git push origin --delete docs/<project>/<version>`.
2. If it should exist but points at the wrong source content, re-run
   `workflow_dispatch` for `create-version-branch.yml` manually with the
   correct `source_repo`/`source_branch`/`version` inputs — the workflow
   skips branch creation if the branch already exists, so delete it first
   (step 1) or it will no-op.
3. Verify the corrected branch deploys correctly on Netlify and that
   `GET /api/healthz` on that branch's preview deploy returns
   `200 {"status":"ok"}` (see `runbooks/deploy-rollback.md`).

## Repairing a frozen version branch (pre-#7734)

Until the fast-forward step from
[#7734](https://github.com/kubestellar/docs/pull/7734) lands, the workflow
will not heal a frozen branch on its own - the repair is one manual
fast-forward:

```bash
git fetch origin
# confirm the branch can be fast-forwarded (see detection step 3 first)
git push origin origin/main:refs/heads/docs/console/<version>
```

Push `origin/main` to the branch ref (a plain `git push` of a refspec is
already a fast-forward-only operation: it is rejected unless the update is
a fast-forward, which is the same never-rewrite guarantee #7734 builds
into the workflow). Once the push lands, Netlify rebuilds the branch
deploy from the new tip; the stale banner and missing announcement go away
with no content changes, because everything the branch lacks is already on
`main`. This is a one-time repair per branch: once #7734 merges, the next
daily 05:17 UTC run performs the same fast-forward for every released
version automatically, and this section should be removed together with
the Known-gap section above (the doc-drift test enforces the pairing).

Do **not** repair a diverged branch this way. If detection step 3 said the
branch tip is not an ancestor of `main`, a fast-forward push is rejected -
and the workaround (force-push) rewrites whatever branch-local commits
exist. That is a maintainer decision, not a runbook step.

## Escalation

If the bad config reached production and user-visible impact persists
after the revert (step above), open an incident using the "Docs site
incident" issue template
(`.github/ISSUE_TEMPLATE/incident_postmortem.yaml`).

## Suggested hardening (not applied by this change)

This runbook documents detection/recovery only. Agent tokens cannot modify
`.github/workflows/*`, so the following is a recommendation for a
maintainer, not something applied here: remove the self `/lgtm`/`/approve`
step from `create-version-branch.yml` (or gate it behind an explicit
`workflow_dispatch` input reviewed by a human) so this pipeline matches
`sync-console-release-versions.yml`'s pattern of opening a plain PR for
review rather than self-merging.
