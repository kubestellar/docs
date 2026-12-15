---
title: "K8s Upgrade"
description: "Upgrade a cluster (master and nodes) with safety checks."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-upgrade.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-upgrade.md)

# K8s Upgrade

Upgrade a cluster (master and nodes) with safety checks.

## Usage

Name a cluster to upgrade. The command identifies the cluster's distribution, checks the current version and upgrade paths, runs prerequisite checks, and only then triggers the upgrade with your explicit confirmation. For managed clusters (EKS/GKE/AKS) it provides guidance rather than triggering an upgrade.

## Examples

- "Upgrade cluster-1 to the next version"
- "Upgrade my OpenShift cluster to 4.14.5"
- "What do I need to do before upgrading EKS cluster prod?"

## What it does

1. Identifies the target cluster and its distribution
2. Checks the current version and available upgrades; stops if none are available
3. For OpenShift, presents the upgrade graph and asks you to confirm the target version
4. Runs prerequisite checks: all nodes Ready, no pods in CrashLoopBackOff or ImagePullBackOff, no degraded ClusterOperators or updating MachineConfigPools (OpenShift)
5. Warns about expected impact (rolling restarts, temporary API unavailability, workload disruptions during node drains) and requires explicit confirmation (`yes-upgrade-now`)
6. Triggers the upgrade and monitors progress

## MCP Tools Used

- `list_clusters` - Show available clusters when picking a target
- `detect_cluster_type` - Determine the distribution and its upgrade path
- `get_cluster_version_info` - Show current version and available upgrades
- `get_upgrade_prerequisites` - Verify nodes, pods, ClusterOperators, and MachineConfigPools are ready
- `trigger_openshift_upgrade` - Trigger an OpenShift upgrade (requires confirmation)
- `get_upgrade_status` - Monitor upgrade progress

## Implementation

Use the `get_upgrade_prerequisites` tool with:
- `cluster`: Cluster to check (uses the current context if not specified)

Use the `trigger_openshift_upgrade` tool with:
- `cluster`: Cluster to upgrade
- `target_version`: Target OpenShift version to upgrade to (e.g., `4.14.5`)
- `confirm`: Must be `yes-upgrade-now` to proceed

Use the `get_upgrade_status` tool with:
- `cluster`: Cluster to watch
