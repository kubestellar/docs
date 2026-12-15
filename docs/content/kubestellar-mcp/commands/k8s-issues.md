---
title: "K8s Issues"
description: "Find pod, deployment, and warning-event issues across your clusters."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-issues.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-issues.md)

# K8s Issues

Find pod, deployment, and warning-event issues across your clusters.

## Usage

Ask for issues fleet-wide, per cluster, or scoped to a namespace. The command surfaces crashing, image-pulling, and pending pods, stuck rollouts, unavailable replicas, and warning events.

## Examples

- "Find all issues in my clusters"
- "What's wrong in the production namespace?"
- "Show me pod issues on cluster-2"

## What it shows

- Pods with issues: CrashLoopBackOff, ImagePullBackOff, OOMKilled, pending, high restarts
- Deployment issues: stuck rollouts, unavailable replicas, misconfigurations
- Warning events, organized by cluster with severity and recommended actions

## MCP Tools Used

- `list_clusters` - Discover all available clusters first
- `find_pod_issues` - Find pods in bad states (CrashLoopBackOff, ImagePullBackOff, Pending, OOMKilled, restarts)
- `find_deployment_issues` - Find deployments with unavailable replicas or stuck rollouts
- `get_warning_events` - Surface warning events

## Implementation

Use the `find_pod_issues` tool with:
- `cluster`: Cluster to check (uses the current context if not specified)
- `namespace`: Namespace to check (all namespaces if not specified)
- `include_completed`: Include completed/succeeded pods (true/false, default false)

Use the `find_deployment_issues` tool with:
- `cluster`: Cluster to check
- `namespace`: Namespace to check (all namespaces if not specified)

Use the `get_warning_events` tool with:
- `cluster`: Cluster to check
- `namespace`: Namespace to check (all namespaces if not specified)
- `involved_object`: Optional filter by involved object name
