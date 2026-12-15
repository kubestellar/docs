---
title: "K8s RBAC"
description: "Analyze RBAC permissions for a user, group, or service account."
---

> Source: [`kubestellar/kubestellar-mcp/commands/k8s-rbac.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/k8s-rbac.md)

# K8s RBAC

Analyze RBAC permissions for a user, group, or service account.

## Usage

Name a subject (user, group, or service account) and optionally a cluster and namespace. The command reports every binding the subject holds and the permissions they grant.

## Examples

- "What can dev-alice do in the cluster?"
- "Analyze RBAC for the serviceaccount ci-bot in namespace build"
- "Show permissions for group platform-team on cluster-1"

## What it shows

- All RoleBindings and ClusterRoleBindings for the subject
- Effective permissions (what actions the subject can perform)
- Overly permissive access (cluster-admin, wildcards)
- Security recommendations

## MCP Tools Used

- `analyze_subject_permissions` - Get all roles, bindings, and effective permissions for a subject

## Implementation

Use the `analyze_subject_permissions` tool with:
- `cluster`: Cluster to check (uses the current context if not specified)
- `subject_kind`: Kind of subject: `User`, `Group`, or `ServiceAccount`
- `subject_name`: Name of the subject
- `namespace`: Namespace (required for ServiceAccount subjects)

For drilling into what a discovered binding grants, the report can follow up with `describe_role` (describe a role's rules), `get_roles` / `get_cluster_roles` (list Roles or ClusterRoles), `get_role_bindings` / `get_cluster_role_bindings` (list bindings), `can_i` (check a specific permission), and `find_resource_owners` (find who owns a resource).
