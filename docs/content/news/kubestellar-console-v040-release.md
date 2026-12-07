---
title: "KubeStellar Console v0.4.0 — the AI-Native Observability Release"
linkTitle: "Console v0.4.0"
weight: 6
description: >
  KubeStellar Console v0.4.0 numbers the AI-native observability milestone: llm-d inference-serving monitoring, Drasi reactive-pipeline dashboards, and kagent/kagenti agent lifecycle cards, plus nightly verification of the llm-d deployment guides and a nine-language UI.
keywords:
  - kubestellar console
  - ai-native observability
  - llm-d
  - drasi
  - kagent
  - kubernetes dashboard
---

# KubeStellar Console v0.4.0 — the AI-Native Observability Release

*December 2026*

KubeStellar Console v0.4.0 is out. This minor release numbers the v0.4 milestone: the AI/ML workload visibility and operations layer for Kubernetes that shipped incrementally inside the v0.3.x line now carries its own version.

The headline is a set of three workload-visibility suites — llm-d inference serving, Drasi reactive pipelines, and kagent/kagenti agent lifecycle management — plus the quality work that surrounds them: nightly verification of the llm-d deployment guides, nine languages in the UI, and accessibility and auth-hardening improvements.

If you are new to the console, start with the [console overview](https://kubestellar.io/docs/console/readme) or try it directly at [console.kubestellar.io](https://console.kubestellar.io) — no install, demo data built in.

---

## llm-d inference serving

KubeStellar Console now ships first-class monitoring for [llm-d](https://llm-d.ai) inference serving. The card suite covers:

- **EPP routing and endpoint health** — routing decisions and model endpoint health
- **Autoscaler status** — inference autoscaling state alongside the workload
- **KV-cache monitoring** — cache behavior for serving workloads
- **Hardware leaderboards** — benchmark data for the GPUs the workloads run on

The point is a single view across disaggregated serving topologies, so an operator can answer "is inference healthy, and why" without opening one dashboard per component.

For a deeper look, the docs cover the [llm-d cards](https://kubestellar.io/docs/console/all-cards) and [local LLM strategy](https://kubestellar.io/docs/console/local-llm-strategy).

## Drasi reactive pipelines

The second suite covers [Drasi](https://drasi.io) change data capture: continuous queries, sources, and reactions, across all three Drasi deployment modes. The console integration includes a reactive-graph canvas that draws the pipeline topology, full CRUD management, live SSE streaming, and per-language code samples for consuming query result streams. Drasi adoption is already part of the story: a Drasi maintainer verified the install mission end-to-end, as we [reported in June](./drasi-case-study-verified-install-mission.md).

Read the [Drasi dashboard guide](https://kubestellar.io/docs/console/drasi-dashboard) for demo mode and live setup.

## kagent / kagenti integration

The third suite manages the agent lifecycle itself. The kagent cards surface agent inventories and status through MCP-compatible interfaces, so the console that watches your workloads can also watch the agents operating on them. Setup is covered in the [Kagenti LLM provider guide](https://kubestellar.io/docs/console/kagenti-llm-provider-setup).

---

## Quality work around the milestone

The v0.4 milestone carried a quality program alongside the features, and the release notes enumerate it:

- **Nightly E2E for the llm-d guides** — the 8 llm-d deployment guides run nightly on OpenShift runners with per-guide status reporting; the workload-variant-autoscaler guide runs end-to-end, the other 7 run scaffold-level checks pending full implementations
- **Nine languages** — the UI ships German, English, Spanish, French, Hindi, Italian, Japanese, Portuguese, and Chinese locale bundles, lazy-loaded, with an i18n compliance E2E spec holding the line
- **Accessibility** — keyboard activation for card rows, drill-downs, cluster clickables, and dropdown menus landed in this cycle
- **Auth hardening** — JWT signature validation before request exemption, GA4 telemetry on auth failure paths, and the agentFetch migration for kc-agent calls

---

## Getting v0.4.0

As published in the release notes:

```bash
# Helm
helm repo add kubestellar-console https://kubestellar.github.io/console && \
  helm install kc kubestellar-console/kubestellar-console

# Quick start
curl -sSL https://raw.githubusercontent.com/kubestellar/console/v0.4.0/start.sh | bash

# Container image
docker pull ghcr.io/kubestellar/console:v0.4.0

# kc-agent (agent binary)
brew install kubestellar/tap/kc-agent
```

The console itself has no Homebrew formula by design; `brew install` covers `kc-agent`, the local agent binary.

Or skip all of it and evaluate at [console.kubestellar.io](https://console.kubestellar.io) — demo data is built in for the hosted instance, no cluster required.

---

## What the release is not

The v0.4 milestone is not finished by this tag. The roadmap is explicit that the milestone completes when its measurement and community gates do: the adoption-metrics document still has fields that need owner analytics access, the adopters program still needs production-tier adopters, and contributor-onboarding items remain open. The GitOps integration milestone (Flux + Argo CD observability parity) is scoped for later in the roadmap.

Stating the gap plainly is part of the announcement: the version number marks the feature work, and the community and measurement work continues.

---

## Get involved

- **Evaluate**: [console.kubestellar.io](https://console.kubestellar.io), zero install, demo data built in
- **Read the docs**: the [console section](https://kubestellar.io/docs/console/readme) on this site
- **Add your organization** to the console's [ADOPTERS file](https://github.com/kubestellar/console/blob/main/ADOPTERS.md) — the depth tiers (production, development, evaluation) describe how far your deployment has gone, with evidence criteria for each
- **Contribute a card** for your CNCF project in the [console marketplace](https://github.com/kubestellar/console-marketplace)
- **Join the community**: [#kubestellar-dev on CNCF Slack](https://cloud-native.slack.com/channels/kubestellar-dev)
