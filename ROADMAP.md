# KubeStellar Docs Roadmap

> **Status**: Living document - the direction for kubestellar.io and this repository's content pipeline.
> **Product**: the documentation site at kubestellar.io (built from `docs/content/`), plus the operational pipelines that keep it current.
> **Tracked by**: #7825

This roadmap states where the docs site is going and why. It is not a commitment; priorities shift with release cadence and community feedback. File an issue or comment here to influence what gets prioritized. Every sibling repository in the family carries one of these (console, console-kb, console-marketplace, kubestellar-mcp); this one closes the set.

## Current State (December 2026)

### What the site is today

| Dimension | State |
|-----------|-------|
| Content | 222 markdown pages across 12 sections: `kubestellar` (core), `console` (42 pages), `kubestellar-mcp`, `a2a`, `kubeflex`, `community`, `contributing`, `news` (20 articles), `glossary`, `ui-docs`, `multi-plugin`, `common-subs` |
| Version branches | 46 `docs/console/*` branches (0.1.0 through 0.4.1), created per console release by the sync workflow (daily 05:17 UTC) |
| Version currency | `docs/console/0.4.1` is 36 commits behind `main` at the time of writing - the version-branch freeze class (#7730, fast-forward spec with the workflows lane) |
| Changelog | two mechanisms, neither working end to end: root `CHANGELOG.md` (untouched since creation) and the console repo's `changelog.d/` fragment convention (#7768 tracks the port of console's assemble-changelog) |
| News | 20 articles, newest Dec 7 2026 - but the index omits published articles when hand-curation misses them (#7770) |
| Operations | 43 workflows (37 Actions workflows plus 6 gh-aw pairs; 2 more sit disabled), 23 operational runbooks plus an SLO doc and index; the nightly link checker's reliability is agent-approach-dependent (3 of the last 4 runs red on the same sandbox denial, #7711) |
| Flagship content | the v0.4 flagship llm-d suite has reference mentions (cards, dashboards, local-llm-strategy) but no user guide, while Drasi and kserve both have one (#7780) |
| Contributor ladder | repo-counting rule under review (#7740, PR #7752 parked for the owner's call on org-wide vs explicit-list counting) |

### The strategic tension the roadmap exists to manage

The site is simultaneously the project's **front door** - the surface every adoption path touches: the CNCF Sandbox listing, every sibling README, and every sibling roadmap link into it - and a **build surface whose currency mechanisms are hand-operated**: version branches freeze at creation, the changelog does not assemble, the news index relies on manual completeness, and the link checker's success varies with which probing approach the agent picks. The tension is between "canonical reference" and "stays current without human vigilance". Every open thread below is an instance of it: a currency mechanism that drifted until someone noticed.

## Near-Term (Q1 2027)

Focus: fix the currency mechanisms before adding content that would drift the same way.

- **Version-branch fast-forward** (#7730, spec with the workflows lane): the per-release branches must track `main` between releases, or every version's docs age from the day they branch. `docs/console/0.4.1` born 25-behind and now 36-behind is the live instance; the next console release (v0.4.2, weekly window) will create another branch that inherits the same drift unless the fast-forward lands first.
- **One working changelog** (#7768): port console's `assemble-changelog.mjs` + `changelog.d/` fragment convention so the site's version-history story is assembled from the same fragments the console repo already collects, retiring the dead root `CHANGELOG.md`.
- **Link-checker reliability** (#7711): the one-issue loop fix is specced (Edit 1/Edit 2 plus the probe-method instruction); the class has been red 3 of the last 4 nights. A docs site that cannot reliably check its own links cannot claim canonical status.
- **News index completeness** (#7770): state the curation rule (every published article appears in the index; the index is generated or checked, not hand-remembered).

## Mid-Term (Q1-Q2 2027)

- **Flagship-content completeness per release**: the rule #7780 asks for implicitly - a release's flagship suite (v0.4's llm-d) ships with a user guide the way Drasi and kserve have one. Making it a per-release definition of done rather than a per-suite finding is what keeps the next flagship from repeating the gap.
- **Contributor-ladder counting** (#7740, parked for the owner): whichever counting rule lands, document it here as policy so future repository additions or archivals do not re-open it.

## Long-Term (2027+)

- **Currency as a property of the pipeline, not of vigilance**: the end state of the near-term work - version branches, changelog, news index, and link checking all hold their own currency through automation, so the site's accuracy does not depend on someone noticing drift.
- **Version docs at parity with release cadence**: console releases weekly (stable) and nightly; the docs surface should state what currency a user can expect from each version's docs (release-frozen, fast-forwarded, or main-tracking) rather than leaving it to be discovered.

## Non-Goals

- **Not a second project board**: work tracking stays in issues and the GitHub project board this page's legacy predecessor deferred to. This document states direction and the reasoning behind sequencing, not task state.
- **Not a content backlog**: page-level content gaps (a missing guide, a stale section) belong in individual outreach findings; this roadmap carries the rules that keep content current, not the list of content.
- **Not a replacement for sibling roadmaps**: console, console-kb, console-marketplace, and kubestellar-mcp each own their direction; this one covers the site that presents them.

## How to Influence This Roadmap

1. **Upvote issues** using reactions; the near-term currency fixes (#7730, #7768, #7711) are the highest-leverage ones open.
2. **Comment** on the items you depend on, especially if you maintain a sibling repo whose docs live here.
3. **Open a PR** - CONTRIBUTING.md covers the docs workflow; the near-term items above are all pipeline-shaped.
4. **Join the community**: [#kubestellar-dev on Slack](https://cloud-native.slack.com/archives/C097094RZ3M).

## Related Documents

- [`CONTRIBUTING.md`](CONTRIBUTING.md) - the docs contribution workflow
- [`runbooks/README.md`](runbooks/README.md) - the operational runbooks backing the 43 workflows
- [`docs/content/kubestellar/roadmap.md`](docs/content/kubestellar/roadmap.md) - the historical core-component roadmap page this repository-level document supersedes for direction questions
- The sibling roadmaps: [console](https://github.com/kubestellar/console/blob/main/ROADMAP.md), [console-kb](https://github.com/kubestellar/console-kb/blob/master/ROADMAP.md), [console-marketplace](https://github.com/kubestellar/console-marketplace/blob/main/docs/MARKETPLACE-V2-ACCEPTANCE.md), [kubestellar-mcp](https://github.com/kubestellar/kubestellar-mcp/blob/main/ROADMAP.md)
