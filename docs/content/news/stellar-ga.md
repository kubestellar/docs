---
title: "Stellar, the Console's AI Operations Assistant, Is GA"
linkTitle: "Stellar Is GA"
weight: 7
description: >
  The console's per-user AI operations assistant graduates: the owner recorded Stellar as generally available on December 16, 2026, after all four criteria of the as-built review gate were met with evidence.
keywords:
  - stellar
  - ai operations assistant
  - kubestellar console
  - ga
---

# Stellar, the Console's AI Operations Assistant, Is GA

*December 2026*

Stellar, the AI operations assistant built into KubeStellar Console, is generally available. The project owner recorded the GA decision on December 16, 2026, closing the decision tracker and marking the milestone in the console's roadmap.

Stellar is a per-user, single-process assistant embedded in the console's Go backend: it watches cluster events, narrates them, answers an operator's quick-ask questions, and can recommend and execute remediation. It is not a separate service to deploy. If you run the console, you already have it: the `/stellar` route, its sidebar rail, and its 57-component frontend ship in every build.

---

## What GA means here

The decision did not come from a feature checklist. It followed an as-built architecture review that first corrected the record of what Stellar actually is, then set four measurable graduation criteria, all of which were met with evidence on December 16:

1. **Both event-ingress paths verified in a deployed environment.** The criterion-1 evidence run completed green the same day (GitHub Actions run 49801862578): the signed-admin-session arm verified HTTP ingest, the system-user notification row, the SSE broadcast, and a seeded live Warning event through the timeline-collector arm. Repairs for both paths landed ahead of the run.
2. **The threat-model row landed.** Stellar is the console's sixth and largest in-process LLM surface, and the one whose output can mutate cluster state. The AI automation threat model now walks Stellar through all six of its categories, including the auto-execute boundary for recommended remediation.
3. **Policy fields enforced or gone.** The behavioral policy surface that the review found half-enforced is either enforced by code or removed.
4. **The autonomous loop runs end to end without test-only injection.** Agent to backend to notification to solve, in a deployed environment, with no test-only shortcuts in the path.

The roadmap records the decision and its evidence; feature work on Stellar (the operator pattern, vector memory, provider chains) remains roadmap work outside the gate, exactly as the review scoped it.

## What the assistant does

Stellar's loop starts with cluster events. A Kubernetes Warning event arrives through one of the two verified ingress paths; Stellar's evaluator asks the configured LLM whether to show or hide the event, how severe it is, and whether an action is recommended. The operator sees the narrated event and the recommendation in the Stellar sidebar, and a recommended remediation (restart a deployment, scale it, delete a pod, cordon a node) can be auto-executed under the autonomy boundary the threat model documents.

Around that loop sit the pieces an operator lives in:

- **Quick-ask**: ask the assistant about your clusters in natural language, from the sidebar rail
- **Digests and observer nudges**: periodic summaries and proactive observations instead of raw event streams
- **Mission bridge**: Stellar hands structured work to Mission Control, so a recommended fix can become a tracked mission
- **Activity log and audit page**: every autonomous action is recorded and reviewable
- **19 LLM providers**: per-user provider configuration with AES-256-GCM-encrypted keys, from Ollama and llama.cpp locally to OpenAI, Anthropic, and Gemini hosted

## Why this matters for the project

The June 2026 architecture review that started this arc found three documents describing three different Stellars: a design sketch with six components, a roadmap that had lost its Stellar line entirely, and a threat model that did not mention the largest in-process LLM surface in the codebase. The GA decision closes that arc in the direction the review argued for: the docs now describe the system that actually ships, the security posture is documented at the surface where LLM output can touch cluster state, and the graduation criteria were written as things a reviewer could verify rather than believe.

The console's broader direction, an AI-native operations layer for multi-cluster Kubernetes, now has its assistant tier marked stable alongside the observability tier that v0.4.0 numbered this month.

## Get involved

- **Try it**: [console.kubestellar.io](https://console.kubestellar.io), zero install, demo data built in
- **Read the as-built review**: the Stellar architecture review and the corrected architecture map live in the [console repository](https://github.com/kubestellar/console)
- **Join the community**: [#kubestellar-dev on CNCF Slack](https://cloud-native.slack.com/channels/kubestellar-dev)
