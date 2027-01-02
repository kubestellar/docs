# KubeStellar Docs Roadmap

> **Status**: Living document - the direction for kubestellar.io and this repository's content pipeline.
> **Product**: the documentation site at kubestellar.io (built from `docs/content/`), plus the operational pipelines that keep it current.
> **Tracked by**: #7825

This roadmap states where the docs site is going and why. It is not a commitment; priorities shift with release cadence and community feedback. File an issue or comment here to influence what gets prioritized. Every sibling repository in the family carries one of these (console, console-kb, console-marketplace, kubestellar-mcp); this one closes the set.

## Current State (December 2026)

### What the site is today

| Dimension | State |
|-----------|-------|
| Content | 235 markdown pages across 12 sections: `kubestellar` (core), `console` (44 pages), `kubestellar-mcp`, `a2a`, `kubeflex`, `community`, `contributing`, `news` (21 route files, 17 articles), `glossary`, `ui-docs`, `multi-plugin`, `common-subs` |
| Version branches | 48 `docs/console/*` branches (0.1.0 through 0.4.3, measured Dec 24 2026: v0.4.2 released Dec 13, v0.4.3 Dec 20), created per console release by the sync workflow (daily 05:17 UTC) |
| Version currency | `docs/console/0.4.3` (the current latest; `src/config/versions/data/console.ts` serves it as `isDefault`) tracks `main` daily via the sync workflow's fast-forward of existing version branches (#7730 closed by #7866, landed Dec 9; a diverged branch is left as-is with a warning); the behind-count varies by time of day relative to the 05:17 UTC sync (measured 6-behind on Dec 24 2026; 0.4.1 and 0.4.2 hold the same single-digit distance, so the mechanism holds across releases) |
| Changelog | one working mechanism: `changelog.d/` fragments fold into `CHANGELOG.md`'s [Unreleased] section via `scripts/assemble-changelog.mjs` (#7768 landed Dec 8, pinned by its vitest suite; the fold runs on the same PR that lands the fragment or the next fold) |
| News | 17 articles plus the index page across 21 route files (three byte-identical twin pairs serve two routes each: index/latest-news, reviews/reviews-and-testimonials, marketplace-kb-launch/marketplace-and-kb-launch; measured Dec 24 2026), newest article Dec 17 2026 (the Stellar GA announcement, #8045); #7771 fixed the three missing June entries and #8050 (Dec 17) listed the two remaining unindexed articles and wired `scripts/check-news-index.mjs` into `check-internal-links.yml`, so index completeness is now gated rather than hand-curated |
| Operations | 47 workflows (41 Actions workflows plus 6 gh-aw pairs; 2 more sit disabled), 30 operational runbooks plus an SLO doc and index; the nightly link checker maintains one marked broken-links tracker and names its probe method (#7711 closed by #7867; ten consecutive green nights Dec 9-18, the longest in the recorded history, then an engine-side outage on both gh-aw nightlies Dec 19 through Dec 31 (13 red nights, 26 of 26 runs, closed at the Jan 1 2027 recovery pair; the recovery-night link-checker red is the #8321 close-side transport class, not the engine), issues #8227 and #8236; runbooks/link-checker-failure-monitoring.md records the full calendar and runbooks/typo-checker-network-coverage.md the typo half) |
| Flagship content | the v0.4 flagship llm-d suite has a user guide (`docs/content/console/llm-d-monitoring.md`, #7780 closed by #7782), as Drasi and kserve already did |
| Contributor ladder | org-wide counting landed as policy in the ladder doc (#7740 closed by #7752), matching the Emeritus rule |

### The strategic tension the roadmap exists to manage

The site is simultaneously the project's **front door** - the surface every adoption path touches: the CNCF Sandbox listing, every sibling README, and every sibling roadmap link into it - and a **build surface whose currency mechanisms are hand-operated**: version branches freeze at creation, the changelog does not assemble, the news index relies on manual completeness, and the link checker's success varies with which probing approach the agent picks. The tension is between "canonical reference" and "stays current without human vigilance". Every open thread below is an instance of it: a currency mechanism that drifted until someone noticed.

That tension is what the December near-term work retired, mechanism by mechanism: version branches now fast-forward daily (#7866), the changelog assembles from fragments (#7768), the news index is generated (#7771), the link checker maintains one tracker with a named probe method (#7867), and the flagship suite ships with its guide (#7782). The near-term section below records what shipped and what it replaced; the standing rule it leaves behind is that each mechanism's currency is now the pipeline's to hold, and the drift tests are what say when it slips.

## Near-Term (Q1 2027)

Focus: fix the currency mechanisms before adding content that would drift the same way. Delivered December 2026; kept here as the record of what each mechanism replaced.

- **Version-branch fast-forward** (#7730, closed by #7866, landed Dec 9): per-release branches fast-forward to `main` daily inside the sync workflow (never rewriting published history - a diverged branch is left as-is with a warning). The pre-fix instance: `docs/console/0.4.1` was born 25-behind and reached 68-behind in two days; it now sits single digits behind and holds there.
- **One working changelog** (#7768, landed Dec 8): console's `assemble-changelog.mjs` + `changelog.d/` fragment convention is ported (`scripts/assemble-changelog.mjs`, vitest suite `scripts/assemble-changelog.test.mjs`), so this repository's own version-history story is assembled from fragments the same way the console repo's is. The dead root `CHANGELOG.md` is now the live assembled record.
- **Link-checker reliability** (#7711, closed by #7867, landed Dec 9): the nightly link checker maintains one marked broken-links tracker (the lookup that resolved no repository inside the safe-outputs harness was replaced) and its prompt names the probe method (a single batched `python3 -c` `urllib.request` probe, the shape the allowlist admits), removing the run-to-run agent discretion that made 3 of 4 nights red. Ten consecutive green nights followed (Dec 9-18, the longest in the recorded history), ended Dec 19 by an engine-side outage outside this repository's control that kept both gh-aw nightlies red on every run through the Dec 30 writing and still open (issues #8227 and #8236): the mechanism the fix landed holds - the tracker discipline and the probe method are intact - but the scan signal itself is engine-hostage, which is the residual risk the alerting spec in the runbook's closing section still waits to close.
- **News index completeness** (#7770, closed by #7771 for its three missing June entries, remainder closed by #8050 on Dec 17): the three June articles are listed, and #8050 listed the last two unindexed articles (reviews, marketplace-kb-launch) in both index twins while adding `scripts/check-news-index.mjs` (with its vitest suite) and wiring it into `check-internal-links.yml` beside the twin gates - the class that had shipped green four times cannot ship green again, so the curation rule that lived nowhere but this roadmap is now a checked contract.

## Mid-Term (Q1-Q2 2027)

- **Flagship-content completeness per release**: the rule #7780 asked for implicitly (a release's flagship suite ships with a user guide the way Drasi and kserve have one) is delivered for v0.4's llm-d (`docs/content/console/llm-d-monitoring.md`, #7782). Making it a per-release definition of done rather than a per-suite finding is what keeps the next flagship from repeating the gap: the check is now "does the release's flagship suite have its guide" at release time, not a finding after the fact.
- **Contributor-ladder counting** (#7740, closed by #7752): org-wide counting landed as policy in the ladder doc, matching the Emeritus rule; future repository additions or archivals no longer re-open the question.

## Long-Term (2027+)

- **Currency as a property of the pipeline, not of vigilance**: the end state of the near-term work - version branches, changelog, news index, and link checking all hold their own currency through automation, so the site's accuracy does not depend on someone noticing drift.
- **Version docs at parity with release cadence**: console releases weekly (stable) and nightly; the docs surface should state what currency a user can expect from each version's docs (release-frozen, fast-forwarded, or main-tracking) rather than leaving it to be discovered.

## Non-Goals

- **Not a second project board**: work tracking stays in issues and the GitHub project board this page's legacy predecessor deferred to. This document states direction and the reasoning behind sequencing, not task state.
- **Not a content backlog**: page-level content gaps (a missing guide, a stale section) belong in individual outreach findings; this roadmap carries the rules that keep content current, not the list of content.
- **Not a replacement for sibling roadmaps**: console, console-kb, console-marketplace, and kubestellar-mcp each own their direction; this one covers the site that presents them.

## How to Influence This Roadmap

1. **Upvote issues** using reactions; the near-term currency fixes (#7730, #7768, #7711, #7770) all shipped in December 2026 - the highest-leverage open items now live in the mid-term section and the drift tests that hold what landed.
2. **Comment** on the items you depend on, especially if you maintain a sibling repo whose docs live here.
3. **Open a PR** - CONTRIBUTING.md covers the docs workflow; the near-term items above are all pipeline-shaped.
4. **Join the community**: [#kubestellar-dev on Slack](https://cloud-native.slack.com/archives/C097094RZ3M).

## Related Documents

- [`CONTRIBUTING.md`](CONTRIBUTING.md) - the docs contribution workflow
- [`runbooks/README.md`](runbooks/README.md) - the operational runbooks backing the 47 workflows
- [`docs/content/kubestellar/roadmap.md`](docs/content/kubestellar/roadmap.md) - the historical core-component roadmap page this repository-level document supersedes for direction questions
- The sibling roadmaps: [console](https://github.com/kubestellar/console/blob/main/ROADMAP.md), [console-kb](https://github.com/kubestellar/console-kb/blob/master/ROADMAP.md), [console-marketplace](https://github.com/kubestellar/console-marketplace/blob/main/docs/MARKETPLACE-V2-ACCEPTANCE.md), [kubestellar-mcp](https://github.com/kubestellar/kubestellar-mcp/blob/main/ROADMAP.md)
