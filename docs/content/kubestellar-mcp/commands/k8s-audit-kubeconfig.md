---
title: "K8s Audit Kubeconfig"
description: "Audit every cluster in your kubeconfig and recommend cleanup."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-audit-kubeconfig.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-audit-kubeconfig.md)

# K8s Audit Kubeconfig

Audit every cluster in your kubeconfig and recommend cleanup.

## Usage

Ask for a kubeconfig audit with no arguments. The command checks connectivity to all configured clusters and identifies stale entries.

## Examples

- "Audit my kubeconfig"
- "Which of my cluster entries are stale?"
- "Check connectivity to all my clusters"

## What it shows

- Which clusters are accessible, with their Kubernetes versions
- Which clusters are inaccessible, with error reasons
- Cleanup commands to remove stale contexts, clusters, and users

## MCP Tools Used

- `audit_kubeconfig` - Check connectivity to all configured clusters and recommend cleanup

## Implementation

Use the `audit_kubeconfig` tool with:
- `timeout_seconds`: Connection timeout in seconds per cluster (default 5)
