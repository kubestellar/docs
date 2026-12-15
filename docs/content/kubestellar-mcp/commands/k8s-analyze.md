---
title: "K8s Analyze"
description: "Comprehensive analysis of a Kubernetes namespace."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-analyze.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-analyze.md)

# K8s Analyze

Comprehensive analysis of a Kubernetes namespace.

## Usage

Name a namespace (and optionally a cluster). With no arguments, the command analyzes the default namespace of the current context.

## Examples

- "Analyze the production namespace"
- "Give me a deep dive on namespace team-x on cluster-2"
- "What's the state of the default namespace?"

## What it shows

- Resource quotas and limit ranges in the namespace
- Pod count and workload health (pods, deployments)
- Resource usage and limits
- Issues summary with recommendations

## MCP Tools Used

- `analyze_namespace` - Get the comprehensive overview for one namespace

## Implementation

Use the `analyze_namespace` tool with:
- `cluster`: Cluster to analyze (uses the current context if not specified)
- `namespace`: Namespace to analyze (required)

The analysis output pairs well with `get_warning_events` (namespace-scoped warning events) for follow-up triage.
