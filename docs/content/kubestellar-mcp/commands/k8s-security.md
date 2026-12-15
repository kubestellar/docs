---
title: "K8s Security"
description: "Check for security misconfigurations across your clusters."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-security.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-security.md)

# K8s Security

Check for security misconfigurations across your clusters.

## Usage

Ask for a security audit fleet-wide, per cluster, or scoped to a namespace. The command looks for privileged containers, root users, host namespace usage, and missing security contexts, plus pods without resource limits.

## Examples

- "Run a security audit on my clusters"
- "Check for security issues in the payments namespace"
- "Are any containers running as root on cluster-1?"

## What it shows

- Security misconfigurations organized by severity (Critical, High, Medium, Low)
- Affected workloads
- Pods without CPU/memory limits (resource exhaustion risk)
- Remediation recommendations

## MCP Tools Used

- `list_clusters` - Discover all available clusters first
- `check_security_issues` - Find privileged containers, root users, host network/PID/IPC usage, missing security contexts
- `check_resource_limits` - Find pods without CPU/memory limits or requests

## Implementation

Use the `check_security_issues` tool with:
- `cluster`: Cluster to check (uses the current context if not specified)
- `namespace`: Namespace to check (all namespaces if not specified)

Use the `check_resource_limits` tool with:
- `cluster`: Cluster to check
- `namespace`: Namespace to check (all namespaces if not specified)
