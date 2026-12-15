---
title: "K8s Upgrade Check"
description: "Check for available upgrades across your clusters: cluster version, OLM operators, and Helm releases."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-upgrade-check.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-upgrade-check.md)

# K8s Upgrade Check

Check for available upgrades across your clusters: cluster version, OLM operators, and Helm releases.

## Usage

Ask for an upgrade check fleet-wide or for a specific cluster. The command detects each cluster's distribution first, because the distribution determines which upgrade mechanisms apply.

## Examples

- "Check for available upgrades on all clusters"
- "What upgrades are available on cluster-1?"
- "Are any OLM operators or Helm releases out of date?"

## What it shows

- Cluster type (OpenShift, EKS, GKE, AKS, kubeadm, k3s, kind) and current version
- Cluster upgrade availability: upgrade paths for OpenShift, cloud-console guidance for managed clusters, upgrade guidance for kubeadm
- OLM operators with pending upgrades (current vs available versions, auto-update vs manual)
- Helm releases and their versions

## MCP Tools Used

- `list_clusters` - Discover all available clusters first
- `detect_cluster_type` - Identify the distribution, which determines the available upgrade mechanisms
- `get_cluster_version_info` - Get current version and available upgrades
- `check_olm_operator_upgrades` - Find operators with pending upgrades (requires OLM installed)
- `check_helm_release_upgrades` - List Helm releases and their versions

## Implementation

Use the `detect_cluster_type` tool with:
- `cluster`: Cluster to check (uses the current context if not specified)

Use the `get_cluster_version_info` tool with:
- `cluster`: Cluster to check

Use the `check_olm_operator_upgrades` tool with:
- `cluster`: Cluster to check
- `namespace`: Namespace to check (all namespaces if not specified)

Use the `check_helm_release_upgrades` tool with:
- `cluster`: Cluster to check
- `namespace`: Namespace to check (all namespaces if not specified)

Newer chart versions cannot be checked without the helm CLI configured against the cluster; the check reports the deployed release versions.
