---
title: "K8s Ownership"
description: "Set up and manage resource ownership tracking with OPA Gatekeeper."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-ownership.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-ownership.md)

# K8s Ownership

Set up and manage resource ownership tracking with OPA Gatekeeper.

## Usage

Ask to check, install, or manage the ownership policy. The command verifies Gatekeeper is running, installs the ownership-labels policy if you want it (defaulting to dryrun mode for safety), and lists resources missing owner/team labels.

## Examples

- "Set up ownership tracking on my cluster"
- "Show me resources without owner labels"
- "Switch the ownership policy to warn mode"

## What it does

1. Checks that OPA Gatekeeper is installed and running
2. Checks whether the ownership policy is already installed; installs it on request, defaulting to `dryrun` mode
3. Lists resources violating the policy (missing owner/team labels), grouped by namespace
4. Recommends next steps: fix violations while in dryrun, then move to `warn` before `enforce`

## MCP Tools Used

- `check_gatekeeper` - Verify OPA Gatekeeper is installed and running
- `get_ownership_policy_status` - See whether the ownership policy exists and its violation count
- `install_ownership_policy` - Install the ownership labels policy (ConstraintTemplate and Constraint)
- `list_ownership_violations` - List resources missing ownership labels
- `set_ownership_policy_mode` - Change enforcement mode
- `uninstall_ownership_policy` - Remove the ownership labels policy

These tools need RBAC on the `templates.gatekeeper.sh` and `constraints.gatekeeper.sh` API groups; see [Kubernetes RBAC](https://github.com/kubestellar/kubestellar-mcp/blob/main/README.md#kubernetes-rbac).

## Implementation

Use the `install_ownership_policy` tool with:
- `cluster`: Cluster to install on (uses the current context if not specified)
- `labels`: Required labels (default `["owner", "team"]`)
- `target_namespaces`: Optional namespaces to scope the policy to

Use the `set_ownership_policy_mode` tool with:
- `cluster`: Cluster to change mode on
- `mode`: Enforcement mode: `dryrun`, `warn`, or `enforce` (required)

Use the `list_ownership_violations` tool with:
- `cluster`: Cluster to check
- `namespace`: Optional filter violations by namespace
- `limit`: Maximum number of violations to return (default 50)
