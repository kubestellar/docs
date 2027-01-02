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
  does **not** self-approve. Its `Fast-forward every picker-routed version
  branch` step (the non-console half of the freeze fix, landed with the
  #8313 folded finding) applies the same fast-forward-only contract to
  EVERY project's picker-routed branches enumerated from
  `src/config/versions/data/*.ts` — not just console releases — so the
  other five projects' branches (kubestellar, kubeflex,
  kubestellar-mcp, multi-plugin, a2a) no longer freeze silently after
  `create-version-branch.yml` cuts them. A failed run now files/comments on a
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

## Fixed: version branches fast-forward to `main` on every sync

The workflow half of
[#7730](https://github.com/kubestellar/docs/issues/7730) landed as
[#7734](https://github.com/kubestellar/docs/pull/7734). The daily sync's
`Ensure console version branches exist` step no longer stops at the
existence check: for each released version's `docs/console/<version>`
branch it verifies with `git merge-base --is-ancestor` that the branch tip
is an ancestor of `main`, then pushes the branch up to `main`'s tip
(`✅ Fast-forwarded <branch> to main`). A branch that is already at `main`
is left alone (`✅ Branch <branch> already at main`), and a branch that has
**diverged** from `main` is left untouched with a `::warning::` rather than
rewritten - fast-forward-only was the explicit decision in #7730, because
rewriting a published version branch can break reader bookmarks and any
branch-local hotfixes.

Before that fix the step was create-only: it checked `git ls-remote` for
each released version's branch, printed that the branch already existed,
and moved on, so each version branch froze at whatever `main` looked like
when it was first pushed. That is the history this section records, and
why the detection steps below still matter - a frozen branch only heals on
the next successful daily run, and never if the sync is failing or
disabled.

The worst case, measured 2026-12-06 before the fix: `docs/console/0.4.0`,
the branch the version config on `main` served at incident time as
`v0.4.0 (Latest)` (`isDefault: true`) - 0.4.0 is now a non-default entry,
since v0.4.1 shipped and took over as `latest` - was cut at commit
`0669ee5` (2026-12-05 03:00 UTC), three and a half hours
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

The same freeze affected older branches (the `docs/console/0.3.43` tip was
dated 2026-11-09 and 2,399 commits behind `main`), but 0.4.0 was the one
that mattered: the version selector marked it "Latest" at the time, so a
reader picking it got docs that contradicted the release they just read
about. (0.4.1 has since taken over as `latest`, with 0.4.0 kept as a
non-default entry.) Every daily
run of the sync workflow concluded `success` throughout - the freeze
produced **no red check and no issue**, which is why the section below
("Detecting a frozen version branch") still exists: the daily fast-forward
heals a frozen branch silently, and a failing or disabled sync still does
not.

The fix is specified in
[#7730](https://github.com/kubestellar/docs/issues/7730) and landed as
[#7734](https://github.com/kubestellar/docs/pull/7734). The step is now
fast-forward-when-possible: a branch whose tip is an ancestor of `main`
gets pushed up to `main`'s tip, and a branch that has **diverged** from
`main` (someone committed to it directly) is left untouched with a
`::warning::` rather than rewritten. The doc-drift test
(`src/__tests__/version-branch-freeze-doc-drift.test.ts`) pins the state
that landed, so the workflow and this section cannot drift silently.

## Pruned from the picker: the seven permanently-diverged branches (#8314)

The fast-forward loop above heals only branches whose tip is an
ancestor of `main`. Seven `docs/console/*` branches can never heal:
their tips carry branch-local commits (the May 7 config-sync pushes,
`0.3.19`'s rebuild trigger, `0.1.0`'s rebrand commit), so
`git merge-base --is-ancestor` correctly reports them as diverged and
the daily sync leaves them untouched with a `::warning::` - the same
seven warnings in every run since the fast-forward landed (#7866),
never shrinking, because the never-rewrite decision in #7730 means a
diverged branch can never fast-forward.

Measured 2026-12-31 (issue
[#8314](https://github.com/kubestellar/docs/issues/8314)): the seven
branches stand 12,853-13,710 commits behind `main`, and the picker
was still routing readers to them. The served content was wrong in
the ways that matter for a version picker: `0.3.19` and `0.3.20`
served a `Current Console Release: v0.3.17` banner (two patch
versions older than the page the reader chose), `0.3.23`/`0.3.24`/
`0.3.25` served `v0.3.18`, `0.3.6` predates the banner entirely, and
`0.1.0`'s deploy served a 404 on `/docs/console/console-overview`
plus pre-rebrand pages elsewhere (`docs/console/0.1.0` is the worst
served entry the picker offered).

The seven diverged branches, pruned from the picker (option A of
#8314): their entries are removed from
`src/config/versions/data/console.ts` (and the regenerated
`public/config/shared.json`), so the picker stops offering them. The
branches and their Netlify deploys stay for anyone with a direct
URL; no git history is touched, and re-adding an entry is a one-line
config change - reversible by design. The blocklist guard
(`src/__tests__/version-picker-diverged-branch-drift.test.ts`) fails
CI if any of the seven re-enters the picker without a change that
also states why the branch is now safe to serve.

**The sync no longer undoes the prune.** The seven versions remain
stable console releases, so the daily sync's `historical` enumeration
still lists every one of them, and its per-version call to
`scripts/update-version.js` is the one surface that re-adds a picker
entry automatically. Left alone, the first daily run after the prune
would have opened the sync PR with all seven entries re-added. The
refusal now lives in the automation itself, at three points, each
warn-and-continue so a run keeps updating every other version:

- `scripts/update-version.js` holds the same seven in
  `PRUNED_DIVERGED_CONSOLE_VERSIONS` and refuses to add any of them
  at both write surfaces (the TS table and the `shared.json` write),
  including the `--set-latest` arm that preserves an outgoing latest
  as a historical entry. The refusal shows up as the record's
  `warnings` leg with `status: partial` - seven warnings per daily
  run, one per pruned version, is the expected healthy shape.
- The workflow's `Ensure console version branches exist` step skips
  the seven in its branch-creation loop, so a deleted pruned branch
  is not resurrected. The existing diverged branches stay as-is (the
  never-rewrite arm); the skip only guards creation.
- `src/__tests__/version-picker-diverged-branch-drift.test.ts` pins
  all three lists against each other, so the picker config, the
  script, and the workflow cannot drift apart member by member;
  `scripts/update-version.test.ts` pins the runner's behavior
  (refused on both surfaces, exit 0, console-and-version scoped).

Removing a version from any of the three lists is the same decision
as re-adding it to the picker: make it in a change that also states
why the branch is now safe to serve.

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

## The sync run's structured record (`UPDATE_VERSION_SUMMARY`)

Every `scripts/update-version.js` invocation - the daily sync's two calls
and `create-version-branch.yml`'s one - emits one bounded
`UPDATE_VERSION_SUMMARY {...}` JSON line on stdout on every exit path,
plus the step-summary table when `$GITHUB_STEP_SUMMARY` is set. The
builders live in `scripts/lib/update-version-summary.cjs` (unit-tested
beside the runner suite). The record makes the three green worlds
distinguishable from the Actions list without opening the raw log:

| `status` | Meaning | Action |
| --- | --- | --- |
| `updated` | At least one config surface changed, no warn-and-continue arm fired. | None; the PR (or the pushed commit) carries the change. |
| `noop` | Every surface already held the requested state; nothing was written. | None; this is the daily sync's common case between releases. |
| `partial` | Something changed **and** a warn-and-continue arm fired (a regex miss or a missing file the script skips rather than failing the sync). | Read the step log's `Warning:` lines. A `drift_pin_changed: 0` with `warnings > 0` on a `--set-latest` run means the version-branch drift test's latest-pair pin (see below) may now be out of step with the config - check whether the next sync PR is red on "Run unit tests" before assuming the run was clean. |

The legs: `data_changed` / `lookup_changed` / `shared_changed` /
`drift_pin_changed` (0 or 1 each, one per config surface: the project's
`data/<project>.ts`, `lookup.ts`, `shared.json`, and the drift test's
pin) and `warnings` (the count of warn-and-continue arms that fired).
Every field is a number, boolean, or one of the three status words - no
project names, versions, branches, paths, or warning texts.

The `partial` status exists because the pin-rewrite arm
(`docs#7880`) warns and continues on every miss by design: the drift
test stays the gate, the arm only keeps the pin's literal in step with
the repoint. The live example is the 2026-12-13 `kubestellar-mcp`
v0.9.27 run (run 49070716842): all three config surfaces updated, the
pin arm warned twice because the pin is console-scoped and holds no
`v0.9.26` pair to rewrite - a benign `partial`. A `partial` on a
`console` `--set-latest` run with `drift_pin_changed: 0` is the shape
that fired live on the 0.4.1 sync (#7877) and left the PR red; the
record surfaces it the moment the run completes instead of at PR-check
time.

To check the record by hand:

```bash
gh run view --repo kubestellar/docs --job <job-id> --log \
  | grep "UPDATE_VERSION_SUMMARY"
```

## Detecting a frozen version branch

The freeze produces no failed run and no issue (every daily sync ends
`success` while the branch stands still), so the check is a diff against
`main`:

1. Find the version the picker is actually serving for the project (for
   console: the `latest` entry in `src/config/versions/data/console.ts`),
   then compare tips:
   `git rev-list --count origin/docs/console/<version>..origin/main`.
   Zero means the branch is current; a growing count with green daily runs
   means the fast-forward has not reached that branch yet (check the run
   logs for the `::warning::` that marks a diverged branch, or for a sync
   that is failing or disabled).
1a. **Check every project's picker-routed entries, not only console's
   `latest`.** The widened loop fast-forwards every branch named in
   `src/config/versions/data/*.ts` (excluding the dev `main` entry and
   `externalUrl` entries, which route off-repo rather than to a git ref),
   so a frozen branch of ANY project is either diverged (the loop's
   `::warning::` names it in every daily run) or missing from the remote
   entirely (the loop's picker-routed-missing warning names it). Compare
   each entry's branch tip against `main` the same way (`git rev-list
   --count origin/<branch>..origin/main`), or read the daily run's
   warnings, which enumerate every diverged or missing picker-routed
   branch it left untouched.
1b. **Check the non-latest picker entries too, not only `latest`.** The
   #8314 finding: all seven permanently-diverged branches were non-latest
   entries while the detection step above read only the `latest` one, so
   the check read clean while seven served entries were a year stale.
   Every entry in the project's version table is picker-routed: compare
   each entry's branch tip against `main` the same way
   (`git rev-list --count origin/docs/console/<v>..origin/main` per
   entry, or the daily sync's own `::warning::` lines, which name every
   diverged branch it leaves untouched). A diverged non-latest entry is
   the prune case above, not a repair case: it can never fast-forward.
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

## Repairing a frozen version branch

The fast-forward step from
[#7734](https://github.com/kubestellar/docs/pull/7734) heals a frozen
branch on the next successful daily run. If the sync is failing or
disabled, or a branch needs to be current before that run, the repair is
one manual fast-forward:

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
`main`. With #7734 landed, the daily 05:17 UTC run performs the same
fast-forward for every released version automatically, so this section is
the fallback for when that run cannot do it; the doc-drift test keeps the
workflow's fast-forward and this section's never-rewrite guarantee paired.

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
