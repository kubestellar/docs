---
title: "K8s Health"
description: "Check the health of all your Kubernetes clusters."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-health.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-health.md)

# K8s Health

Check the health of all your Kubernetes clusters.

## Usage

Ask for a fleet-wide health check. Works with no context (checks every discovered cluster) or with a cluster name to check just one.

## Examples

- "Check the health of all my clusters"
- "Is my production cluster healthy?"
- "Run a health check across the fleet"

## What it shows

- Every cluster discovered from kubeconfig and KubeStellar
- Health status per cluster, with issues and recommended actions summarized at the end

## MCP Tools Used

- `list_clusters` - Discover all available clusters first
- `get_cluster_health` - Check the health status of each cluster

## Implementation

Use the `list_clusters` tool with:
- `source`: Discovery source: `all`, `kubeconfig`, or `kubestellar`

Then use the `get_cluster_health` tool with:
- `cluster`: Name of the cluster to check (uses the current context if not specified)
