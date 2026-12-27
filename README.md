# KubeStellar Documentation

<p align="center">
  <img src="./public/KubeStellar-with-Logo-transparent.png" alt="KubeStellar Logo" width="500"/>
</p>

<h2 align="center">Multi-cluster Configuration Management for Edge, Multi-Cloud, and Hybrid Cloud</h2>

<p align="center">
  Official documentation repository for <strong><a href="https://kubestellar.io" target="_blank">KubeStellar</a></strong>, 
  a CNCF Sandbox Project enabling seamless multi-cluster configuration management 
  for edge, multi-cloud and hybrid cloud environments.
</p>

<p align="center">
  <a href="https://cloud-native.slack.com/archives/C097094RZ3M" target="_blank">
    <img alt="Join Slack" src="https://img.shields.io/badge/KubeStellar-Join%20Slack-blue?logo=slack"/>
  </a>
  &nbsp;
  <a href="https://deepwiki.com/kubestellar/ui" target="_blank">
    <img alt="Ask DeepWiki" src="https://deepwiki.com/badge.svg"/>
  </a>
  &nbsp;
  <a href="https://securityscorecards.dev/viewer/?uri=github.com/kubestellar/docs" target="_blank">
    <img alt="OpenSSF Scorecard" src="https://api.securityscorecards.dev/projects/github.com/kubestellar/docs/badge"/>
  </a>
</p>

## KubeStellar Docs Website

<p align="center">
  <img src="./public/KubeStellar-docs-ui.png" alt="KubeStellar Docs UI Preview" />
</p>

All docs for KubeStellar and its component products are now consolidated in this repository to render a consolidated website.
Visit the website at: [https://kubestellar.io/](https://kubestellar.io)

Website preview for a PR ###: `https://deploy-preview-<PR-number>--kubestellar-docs.netlify.app`

## Overview

**KubeStellar** simplifies Kubernetes operations across distributed infrastructure by providing powerful multi-cluster configuration management capabilities. This repository serves as the canonical source for all KubeStellar documentation, powering the official documentation website at <a href="https://kubestellar.io" target="_blank">kubestellar.io</a>.

### Key Features

- **Flexible Binding Policies** — Define sophisticated relationships between clusters and Kubernetes resources
- **Familiar Tooling** — Leverage existing single-cluster tools and workflows for multi-cluster operations
- **Enhanced Operations** — Improve compliance, resilience, availability, and developer productivity across your infrastructure

### Documentation Content

This repository includes comprehensive documentation such as:

- **Getting Started Guides** — Quick start workflows and installation instructions
- **User & Operator Guides** — Detailed operational documentation
- **Architecture & Technical References** — In-depth design specifications
- **API Documentation** — Complete API reference materials
- **Roadmaps & Release Notes** — Project planning and version history
- **Contribution Guidelines** — Resources for contributors and maintainers
- **Real-World Examples** — Practical use cases and hands-on tutorials

## Local Development

This documentation site is built with [Nextra](https://nextra.site/) — a Next.js-based static site generator optimized for documentation. The site uses:

- **Nextra** - Documentation framework with MDX support
- **Next.js 16** - React framework for production
- **Tailwind CSS** - Utility-first styling
- **TypeScript** - Type-safe development

### Prerequisites

- **Node.js** v22.12.0 or higher ([Download](https://nodejs.org/)) — the
  toolchain requires it: CI and Netlify build on Node 22
  (`node-version: "22"` in the GitHub workflows, `NODE_VERSION = "22"` in
  `netlify.toml`), and dependencies such as ESLint 10 need
  `^20.19.0 || ^22.13.0 || >=24`. See [CONTRIBUTING.md](./CONTRIBUTING.md)
  for the full local-verification workflow.
- **npm** package manager

Verify your Node.js installation:

```bash
node --version
```

### Setup Instructions

1. **Clone the repository:**

   ```bash
   git clone https://github.com/kubestellar/docs.git
   cd docs
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Start the development server:**

   ```bash
   npm run dev
   ```

   The site will be available at `http://localhost:3000` with hot-reload enabled for instant feedback.

4. **Build for production:**

   ```bash
   npm run build
   ```

5. **Preview the production build:**

   ```bash
   npm start
   ```

## Community & Support

We welcome contributions and engagement from the community. Here's how to get involved:

### Communication Channels

- **Slack**: Join [#kubestellar-dev](https://cloud-native.slack.com/archives/C097094RZ3M) in the [CNCF Slack Workspace](https://slack.cncf.io/)
- **Mailing Lists**:
  - [kubestellar-dev](https://groups.google.com/g/kubestellar-dev) — Development discussions
  - [kubestellar-users](https://groups.google.com/g/kubestellar-users) — User community discussions
- **Community Meetings**: Subscribe to our [community calendar](https://calendar.google.com/calendar/event?action=TEMPLATE&tmeid=MWM4a2loZDZrOWwzZWQzZ29xanZwa3NuMWdfMjAyMzA1MThUMTQwMDAwWiBiM2Q2NWM5MmJlZDdhOTg4NGVmN2ZlOWUzZjZjOGZlZDE2ZjZmYjJmODExZjU3NTBmNTQ3NTY3YTVkZDU4ZmVkQGc&tmsrc=b3d65c92bed7a9884ef7fe9e3f6c8fed16f6fb2f811f5750f547567a5dd58fed%40group.calendar.google.com&scp=ALL)
  - Automatically subscribed via the [kubestellar-dev](https://groups.google.com/g/kubestellar-dev) mailing list
- **Meeting Recordings**: Available on [YouTube](https://www.youtube.com/@kubestellar)
- **Meeting Notes**: View [upcoming](https://github.com/kubestellar/kubestellar/issues?q=is%3Aissue+is%3Aopen+label%3Acommunity-meeting) and [past](https://github.com/kubestellar/kubestellar/issues?q=is%3Aissue+is%3Aclosed+label%3Acommunity-meeting) agendas

### Additional Resources

- **Shared Documents**: Access our [Google Drive](https://drive.google.com/drive/folders/1p68MwkX0sYdTvtup0DcnAEsnXElobFLS?usp=sharing) for design docs and collaborative materials
  - Available to [kubestellar-dev](https://groups.google.com/g/kubestellar-dev) mailing list members
- **Blog**: Read our latest updates on [Medium](https://medium.com/@kubestellar/list/predefined:e785a0675051:READING_LIST)
- **LinkedIn**: Follow [KubeStellar on LinkedIn](https://www.linkedin.com/company/kubestellar/) for news and updates

## Operational Readiness

This repo's production readiness, alerting gaps, and incident-response
docs live under [`runbooks/`](./runbooks/):

- [`runbooks/slo.md`](./runbooks/slo.md) — the docs-site readiness
  SLI/SLO and current alerting coverage.
- [`runbooks/healthz-monitor-failure-monitoring.md`](./runbooks/healthz-monitor-failure-monitoring.md) —
  detecting the readiness monitor itself failing: the 15-minute
  `healthz-monitor.yml` job that implements the SLI/SLO above stopping
  or ending red with no issue filed.
- [`runbooks/deploy-rollback.md`](./runbooks/deploy-rollback.md) —
  detecting and rolling back a bad Netlify or container deploy.
- [`runbooks/netlify-build-failure.md`](./runbooks/netlify-build-failure.md) —
  diagnosing and recovering from a build-time Netlify deploy failure
  (alerted by `netlify-error-reporter.yml`).
- [`runbooks/netlify-freshness-check-failure-monitoring.md`](./runbooks/netlify-freshness-check-failure-monitoring.md) —
  detecting the 6-hourly deploy-freshness check itself failing: the
  fallback for when the Netlify build pipeline succeeds but deploys go
  stale because the Netlify-to-GitHub integration went silent.
- [`runbooks/version-branch-rollback.md`](./runbooks/version-branch-rollback.md) —
  recovering from a bad automated version-branch/config push.
- [`runbooks/scorecard-monitoring.md`](./runbooks/scorecard-monitoring.md),
  [`runbooks/stale-workflow-monitoring.md`](./runbooks/stale-workflow-monitoring.md),
  [`runbooks/fuzz-mdx-failure-detection.md`](./runbooks/fuzz-mdx-failure-detection.md),
  [`runbooks/maintainer-audit-monitoring.md`](./runbooks/maintainer-audit-monitoring.md),
  and [`runbooks/gh-aw-stop-time-monitoring.md`](./runbooks/gh-aw-stop-time-monitoring.md) —
  detecting silently-failed or silently-skipped scheduled workflow runs.
- [`runbooks/gh-aw-workflow-disabled-monitoring.md`](./runbooks/gh-aw-workflow-disabled-monitoring.md) —
  detecting a `gh-aw`-generated scheduled workflow disabled at the
  Actions level: no run history at all, not even "skipped" (the sibling
  of the stop-time and uncompiled-source gaps above).
- [`runbooks/gh-aw-setup-contract-drift.md`](./runbooks/gh-aw-setup-contract-drift.md) —
  detecting a `gh-aw` lock workflow failing in its `detection` job
  because a `gh-aw-actions/setup` bump inside the lock outpaced the
  compiler that generated it: the scripts the lock calls no longer ship
  in the pinned action (#7829).
- [`runbooks/link-checker-failure-monitoring.md`](./runbooks/link-checker-failure-monitoring.md)
  and [`runbooks/actionlint-failure-monitoring.md`](./runbooks/actionlint-failure-monitoring.md) —
  the two scheduled workflows with no failure signal of their own: the
  nightly Link Checker (the repo's only external-link signal) and the
  weekly actionlint/shellcheck catch-all both end red without filing
  any issue; these runbooks hold the manual detection steps.
- [`runbooks/mcp-mirror-drift-gate.md`](./runbooks/mcp-mirror-drift-gate.md) —
  the weekly kubestellar-mcp mirror drift gate (#8087, the third
  member of the same class): its red state is expected (it fires on
  upstream drift), its `alert-on-failure` job files a
  `[mcp-mirror-drift-failure]` issue on scheduled failures, and the
  runbook teaches the DRIFT-vs-ERROR-vs-UNLISTED vocabulary a
  responder needs to tell stale mirrors from a blind fetch, and every
  run leaves one bounded `MIRROR_DRIFT_SUMMARY` record line whose
  `status`/`checked` legs carry that vocabulary as a grep.
- [`runbooks/actionlint-digest-pin.md`](./runbooks/actionlint-digest-pin.md) —
  the `Download actionlint` step's digest pin: the step fetches the
  actionlint release tarball directly and verifies its sha256 before
  extracting it instead of running the upstream installer that piped
  the tarball into `tar` unverified (landed in #7968, the tap #1009
  option-A ruling's docs site); the runbook records the bump
  procedure (re-derive the digest from the new release's checksums
  file) and the standing-check caveat.
- [`runbooks/prow-presubmit-slow-runner-timeouts.md`](./runbooks/prow-presubmit-slow-runner-timeouts.md) —
  diagnosing the external Prow presubmit
  `pull-kubestellar-docs-test` failing on 5s vitest test timeouts on
  its 1-CPU/2Gi `node:20` pod while the same head passes GitHub
  Actions: the shared-CI class behind incident #8000, the repo-side
  `testTimeout` headroom that answers it, and what only a Prow owner
  can fix.
- [`runbooks/typo-checker-network-coverage.md`](./runbooks/typo-checker-network-coverage.md) -
  the nightly Typo Checker's degraded-coverage surface, both halves
  landed (issue #7964): the workflow now declares `network.allowed`
  with the python ecosystem (codespell), so the nightly agent's
  install succeeds where every pre-widening run hit the firewall's
  `TCP_DENIED`; the runbook records the historical blackout state,
  the evidence trail, the misdiagnosis, and the by-hand backstop.
- [`runbooks/dashboard-lint-ci-record.md`](./runbooks/dashboard-lint-ci-record.md) -
  reading the `dashboard-lint` CI record: the gate that validates the
  repo's own observability artifacts emits one bounded
  `DASHBOARD_LINT_SUMMARY` line per run (issue #8009); how to read the
  legs, what each red `status` means, and why the count legs are the
  #6891-class drift signal.
- [`runbooks/internal-links-gates-ci-record.md`](./runbooks/internal-links-gates-ci-record.md) -
  reading the Internal Links CI records: the job that runs the links
  check, the MDX compile sweep, the two twins drift checks, the
  news-index completeness check, and the nav-reachability check on
  every `docs/content/**` PR emits one bounded `CI_OBSERVABILITY` line
  per emitting gate on every exit path (issue #8044; the last two
  gates wired by #8070 leave free-text step-log lines); how to read
  the legs, why a dropped `pairs`/`files` count is the checked-nothing
  signal, and which content class each red `check=` names.
- [`runbooks/api-error-rate-latency.md`](./runbooks/api-error-rate-latency.md) —
  diagnosing the docs API error-rate / latency alerts
  (`cluster-objects/alerts.yaml`).
- [`runbooks/rollout-checker-failure.md`](./runbooks/rollout-checker-failure.md) —
  diagnosing the `DocsRolloutCheckerStalled` /
  `DocsPrRolloutCheckerStalled` alerts: the CronJobs that roll out new
  image builds have stopped completing (`cluster-objects/prometheusrule.yaml`).
- [`runbooks/page-render-404s.md`](./runbooks/page-render-404s.md) —
  diagnosing the `DocsPageNotFoundSustained` and
  `DocsPageCompileFallbackSustained` alerts: `/docs/*` pages 404ing or
  rendering as unstyled plain-text fallbacks at a sustained rate.
- [`runbooks/i18n-locale-fallback.md`](./runbooks/i18n-locale-fallback.md) —
  diagnosing the `DocsI18nLocaleFallbackSustained` alert: a locale's
  message bundle failing to load, so its visitors silently see
  default-locale strings.
- [`runbooks/acmm-history-failure-monitoring.md`](./runbooks/acmm-history-failure-monitoring.md) —
  detecting and resolving a stale/unresolved `[acmm-history-failure]`
  alert from `generate-acmm-history.yml`.
- [`runbooks/ci-failure-label-stale-exemption.md`](./runbooks/ci-failure-label-stale-exemption.md) —
  manually protecting `ci-failure`-labeled failure-tracking issues from
  silent stale-bot auto-close.
- [`runbooks/gh-aw-uncompiled-source-monitoring.md`](./runbooks/gh-aw-uncompiled-source-monitoring.md) —
  detecting a `gh-aw` workflow source (`.github/workflows/*.md`) with no
  compiled sibling `.lock.yml`, so GitHub Actions never registered it.
- [`runbooks/pr-target-startup-failure.md`](./runbooks/pr-target-startup-failure.md) —
  detecting the correlated `pull_request_target` `startup_failure`
  burst class: every PR-triggered convenience workflow failing before
  any job starts (zero jobs, 404 logs) while the merge gates stay
  green, invisible to every `workflow_run`-based monitor. The
  startup-failure patrol is landed in both halves: the script
  (`scripts/startup-failure-patrol.mjs`, landed for
  [#7846](https://github.com/kubestellar/docs/issues/7846)) and the
  daily workflow (`.github/workflows/startup-failure-patrol.yml`),
  landed from the folded spec carried on
  [#7856](https://github.com/kubestellar/docs/issues/7856); the burst
  that ran 2026-12-04 to 2026-12-09 recovered at 2026-12-09T15:33:26Z,
  and the runbook records both collateral closes of the finding chain
  (#7846 by the relay's closing-keyword rewrite, #7856 by the
  fold-and-sweep before the patrol's first run), plus the patrol's
  2026-12-10 first run (which filed the burst tracker as predicted)
  and the owner's same-day close of that tracker on a detector-replay
  ruling, ahead of any clean window.
- [`runbooks/contributor-profiles-failure-monitoring.md`](./runbooks/contributor-profiles-failure-monitoring.md) —
  detecting a silently-failed `Generate contributor profiles` step in
  `generate-leaderboard.yml` (masked by `continue-on-error: true`).
- [`runbooks/ga4-site-monitor.md`](./runbooks/ga4-site-monitor.md) —
  reading the docs site's GA4 property back: the client-side failure
  outcomes (`marketplace_registry_load`, `marketplace_install`,
  `contact_form_submit`) that no other signal sees (issue
  [#8226](https://github.com/kubestellar/docs/issues/8226)); the
  script half and the daily workflow are landed; the runbook holds
  the manual detection command, the custom-dimension caveat, and the
  triage split, and the workflow's exit-2 credentials refusal reddens
  every scheduled run until the owner's service-account step (tracked
  on [#8258](https://github.com/kubestellar/docs/issues/8258)) lands.

To record a production incident affecting the docs site, open an issue
using the "Incident Postmortem" template
(`.github/ISSUE_TEMPLATE/incident_postmortem.yaml`).

## Contributing

We welcome contributions of all kinds — from documentation improvements to site updates. Please review this repository's [Contributing Guide](./CONTRIBUTING.md) for the docs-specific workflow, and use the main `kubestellar/kubestellar` guide only when your change also touches product code outside this repository. Notable changes are recorded in the [changelog](./CHANGELOG.md): each PR ships a `changelog.d/` fragment, and a maintainer folds the accumulated fragments into `CHANGELOG.md` before any versioned release.

### Areas for Contribution

- Documentation improvements and corrections
- Tutorial and example development
- Translation and localization
- Code contributions to the core project
- Community support and engagement

<h2 align="left">
  <img src="https://raw.githubusercontent.com/Tarikul-Islam-Anik/Animated-Fluent-Emojis/master/Emojis/Smilies/Red%20Heart.png" alt="Red Heart" width="40" height="40" />
  Contributors
</h2>

<p align="center">
  <a href="https://github.com/kubestellar/docs/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=kubestellar/docs" alt="Contributors"/>
  </a>
</p>

## CNCF Sandbox Project

<p align="center">
  <img src="https://www.cncf.io/wp-content/uploads/2023/04/cncf-main-site-logo.svg" alt="CNCF Logo" width="300"/>
</p>

KubeStellar is a [Cloud Native Computing Foundation](https://cncf.io) Sandbox project, part of the broader cloud native ecosystem working to make cloud native computing universal and sustainable.

---
