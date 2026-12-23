---
title: "llm-d Inference Monitoring"
linkTitle: "llm-d Monitoring"
weight: 17
description: >
  Monitor llm-d inference serving from the KubeStellar Console: stack discovery, EPP routing, KV cache, prefill/decode disaggregation, live vLLM metrics, and nightly deployment-guide results.
keywords:
  - llm-d
  - inference serving
  - EPP routing
  - KV cache
  - vLLM
  - kubernetes LLM monitoring
---

# llm-d Inference Monitoring

The KubeStellar Console ships a monitoring suite for [llm-d](https://llm-d.ai) inference serving. In one browser tab you can see how the Endpoint Picker (EPP) routes requests, whether model endpoints are healthy, what the KV cache and autoscaler are doing, and how serving hardware compares on published benchmarks.

This page is the guide for the suite. For the card-by-card catalog see [All Cards](all-cards.md), and for the dashboards that host the cards see [Dashboards](dashboards.md).

## Getting started

### Demo mode (no llm-d install required)

Without a cluster, the cards run on built-in demo data: realistic stacks, KV cache statistics, EPP routing distributions, and benchmark results. The cards show a demo badge while they do. The hosted console at [console.kubestellar.io](https://console.kubestellar.io) shows the same experience.

### Live mode (real llm-d deployment)

You need:

- An llm-d deployment, or vLLM/TGI serving pods, in a cluster reachable from your kubeconfig.
- The console running locally (`./start.sh`) or self-hosted. The hosted console at [console.kubestellar.io](https://console.kubestellar.io) is demo-only and does not connect to local `kc-agent` instances.
- `kc-agent` running and connected to your kubeconfig. It provides live cluster data and the Prometheus query proxy that the KV cache and flow cards use.

No llm-d-specific credentials are needed. The console reads cluster state through the same kubectl-proxy path as every other card.

## Stack discovery

The console discovers llm-d stacks in two phases for each connected cluster.

1. **Fast discovery**, run in parallel:
   - pods carrying an `llm-d.ai/role` label (prefill, decode, or both)
   - `InferencePool` custom resources
   - services and gateways, for the EPP and gateway components
   - autoscaler objects: HPA, VPA, and `VariantAutoscaling` (the workload-variant autoscaler)
2. **Broad discovery**: deployments whose name, labels, or namespace match llm-d patterns.

Each stack is identified as `namespace@cluster`. It carries its components (prefill, decode, both, EPP, gateway), an overall `healthy`, `degraded`, or `unhealthy` status, whether it is disaggregated (separate prefill and decode deployments), and the detected autoscaler.

Use the **Stack Selector** at the top of the AI/ML dashboard to pick the stack that every card focuses on. The selection is kept in your browser's local storage, so it is still there on your next visit.

## Cards

The monitoring cards are available on the AI/ML dashboard (`/ai-ml`) and are grouped on the **llm-d Monitoring** dashboard (`/llm-d-monitoring`). You can also add any of them to another dashboard with **+ Add Card**.

| Card | What it shows |
|---|---|
| **llm-d Stack** | Stack health with AI diagnosis: pods, EPP, gateway, and autoscaler state per stack |
| **EPP Health** | Health rollup of the Endpoint Picker deployments (`healthy`, `degraded`, `unavailable`) |
| **EPP Routing** | Request routing between the gateway, EPP, prefill, and decode servers, with per-link requests per second and latency |
| **Model Endpoint Health** | Readiness and replica counts of every model-serving endpoint |
| **KV Cache Monitor** | Per-pod KV cache utilization, hit rate, and eviction rate, with gauges and trend sparklines |
| **Request Flow** | Animated request flow diagram with per-server load, queue, and throughput |
| **P/D Disaggregation** | Split prefill and decode serving, with animated token transfer between the stages |
| **AI Insights** | Optimization suggestions, warnings, and anomaly detection based on the selected stack's state |
| **Configurator** | Interactive showcase of llm-d tuning options (scheduling, disaggregation, parallelism, autoscaling) with preset configurations |

The benchmark cards (Hardware Leaderboard, Latest Benchmark, Performance Explorer, Latency Breakdown, Throughput Comparison, Performance Timeline, Resource Utilization) live on the **llm-d Benchmarks** dashboard (`/llm-d-benchmarks`). The llm-d Benchmarks section of [Dashboards](dashboards.md) describes them.

## Live metrics

The KV cache, request flow, and P/D disaggregation views read vLLM Prometheus metrics through the `kc-agent` `/prometheus/query` proxy. By default the console polls every 5 seconds for:

- `vllm:kv_cache_usage_perc`: KV cache utilization
- `vllm:num_requests_running` and `vllm:num_requests_waiting`: running and queued requests
- token throughput, from the rate of `vllm:generation_tokens_total`
- time to first token (TTFT), p50
- inter-token latency, p50

When no Prometheus metrics are available for a stack, the cards fall back to simulated values instead of showing an error. The Real Prometheus Metrics section of [Console Features](console-features.md) lists the cards that do this.

## Nightly deployment-guide results

The console's own CI runs eight llm-d deployment guides every night on OpenShift runners: `basic-inference`, `multi-model`, `gateway`, `epp-config`, `autoscaler`, `model-mesh`, `custom-metrics`, and `workload-variant-autoscaler`.

The **Nightly E2E Status** card shows per-guide pass and fail history from the upstream `llm-d/llm-d` nightly workflows, grouped by platform (OCP, GKE, and CKS). Check it before following a guide, to see which guide paths are currently green.

## Related

- [llm-d project](https://llm-d.ai): official llm-d documentation
- [Console llm-d integration guide](https://github.com/kubestellar/console/blob/main/docs/integrations/llm-d.md): the same suite described for llm-d contributors, with the source layout
- [Kagenti LLM Provider Setup](kagenti-llm-provider-setup.md): configure Kagenti with Gemini, Anthropic, or OpenAI
- [Local LLM Strategy](local-llm-strategy.md): run console chat against a local or in-cluster LLM runner
