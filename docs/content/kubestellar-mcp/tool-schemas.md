---
title: "MCP Tool Schemas"
description: "Every kubestellar-mcp tool's input contract, generated from the Go registration sites."
---

> Source: [`kubestellar/kubestellar-mcp/docs/tool-schemas.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/tool-schemas.md)

This page is a snapshot of the generated source. The source repository's
`make docs-check` drift gate is the live contract (it fails when the page
drifts from the Go tool registration sites); refresh this copy when the
tool count or a tool's parameters change.

# MCP Tool Schemas

Every MCP tool's input contract, generated from the Go registration
sites by `scripts/generate_tool_schemas.py` (`make docs-check` fails if
this page drifts from them). Do not edit by hand; re-run the generator.

The same schemas are what a live `tools/list` call returns; see
`docs/ARCHITECTURE.md` for how the two servers register tools.

## kubestellar-ops

38 tools.

### `get_cluster_health`

Check the health status of a Kubernetes cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Name of the cluster to check (uses current context if not specified) |

### `list_clusters`

List all discovered Kubernetes clusters from kubeconfig and KubeStellar

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | string (`all`, `kubeconfig`, `kubestellar`) | no | Discovery source: all, kubeconfig, or kubestellar (not yet implemented) |

### `analyze_namespace`

Comprehensive namespace analysis: resource quotas, limit ranges, pod count, issues summary

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | yes | Namespace to analyze |

### `check_resource_limits`

Find pods/containers without CPU or memory limits/requests configured

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `check_security_issues`

Find security misconfigurations: privileged containers, running as root, host network/PID, missing security context

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `find_deployment_issues`

Find deployments with issues like unavailable replicas, stuck rollouts, or misconfigurations

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `find_pod_issues`

Find pods with issues like CrashLoopBackOff, ImagePullBackOff, Pending, OOMKilled, or restarts

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `include_completed` | string | no | Include completed/succeeded pods (true/false, default false) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `get_warning_events`

Get only Warning events, filtered by namespace or resource

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `involved_object` | string | no | Filter by involved object name |
| `limit` | integer | no | Maximum number of events (default 50) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `detect_drift`

Detect configuration drift between Git repository manifests and cluster state. Shows which resources differ.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `branch` | string | no | Git branch to use (default: main) |
| `cluster` | string | no | Target cluster to check (uses current context if not specified) |
| `namespace` | string | no | Override namespace for all resources |
| `path` | string | no | Path within repository to YAML manifests (e.g., production/) |
| `repo_url` | string | yes | Git repository URL (e.g., `https://github.com/<org>/manifests`) |

### `check_gatekeeper`

Check if OPA Gatekeeper is installed and running in the cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `get_ownership_policy_status`

Get the status of the ownership labels policy including violation count

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `install_ownership_policy`

Install the ownership labels policy (ConstraintTemplate and Constraint) for OPA Gatekeeper

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `exclude_namespaces` | array of strings | no | Namespaces to exclude (default: kube-*, openshift-*, gatekeeper-system) |
| `labels` | array of strings | no | Required labels (default: ["owner", "team"]) |
| `mode` | string (`dryrun`, `warn`, `enforce`) | no | Enforcement mode: dryrun, warn, or enforce (default: dryrun) |
| `target_namespaces` | array of strings | no | Namespaces to enforce (empty means all non-system namespaces) |

### `list_ownership_violations`

List resources that violate the ownership labels policy (missing owner/team labels)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `limit` | integer | no | Maximum number of violations to return (default 50) |
| `namespace` | string | no | Filter violations by namespace |

### `set_ownership_policy_mode`

Change the enforcement mode of the ownership labels policy

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `mode` | string (`dryrun`, `warn`, `enforce`) | yes | Enforcement mode: dryrun, warn, or enforce |

### `uninstall_ownership_policy`

Remove the ownership labels policy from the cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `analyze_subject_permissions`

Analyze all RBAC permissions for a specific subject (user, group, or service account)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace for ServiceAccount subjects |
| `subject_kind` | string (`User`, `Group`, `ServiceAccount`) | yes | Kind of subject: User, Group, or ServiceAccount |
| `subject_name` | string | yes | Name of the subject |

### `audit_kubeconfig`

Audit all clusters in kubeconfig: check connectivity, identify stale/inaccessible clusters, and recommend cleanup

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `timeout_seconds` | integer | no | Connection timeout in seconds per cluster (default 5) |

### `can_i`

Check if a subject can perform an action on a resource (similar to kubectl auth can-i)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `name` | string | no | Specific resource name to check |
| `namespace` | string | no | Namespace for the check (empty for cluster-scoped) |
| `resource` | string | yes | The resource type (pods, deployments, secrets, etc.) |
| `subresource` | string | no | Subresource (e.g., logs, status) |
| `verb` | string | yes | The action verb (get, list, create, update, delete, watch, etc.) |

### `describe_role`

Get detailed information about a Role or ClusterRole including all rules

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `name` | string | yes | Name of the Role or ClusterRole |
| `namespace` | string | no | Namespace for Role (omit for ClusterRole) |

### `find_resource_owners`

Find who owns/manages resources by checking managedFields, ownership labels, and annotations

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | yes | Namespace to check (required) |
| `resource_type` | string | no | Resource type to check: pods, deployments, services, all (default: all) |

### `get_cluster_role_bindings`

List ClusterRoleBindings in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `include_system` | string | no | Include system ClusterRoleBindings (true/false, default false) |

### `get_cluster_roles`

List ClusterRoles in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `include_system` | string | no | Include system ClusterRoles (true/false, default false) |

### `get_role_bindings`

List RoleBindings in a namespace

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to list role bindings from (all namespaces if not specified) |

### `get_roles`

List Roles in a namespace

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to list roles from (all namespaces if not specified) |

### `check_helm_release_upgrades`

Check Helm releases for available chart version upgrades

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `check_olm_operator_upgrades`

Check OLM-managed operators for available upgrades (requires OLM installed)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to check (all namespaces if not specified) |

### `detect_cluster_type`

Detect the Kubernetes distribution type (OpenShift, EKS, GKE, AKS, kubeadm, k3s, kind, etc.)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `get_cluster_version_info`

Get current Kubernetes/OpenShift version and check for available upgrades

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `get_upgrade_prerequisites`

Check upgrade prerequisites: node health, pod issues, ClusterOperators (OpenShift), MachineConfigPools

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `get_upgrade_status`

Get the current upgrade status for a cluster (progress, ClusterOperators, MachineConfigPools)

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `trigger_openshift_upgrade`

Trigger an OpenShift cluster upgrade to a specific version (REQUIRES CONFIRMATION: pass confirm='yes-upgrade-now')

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `confirm` | string | yes | Must be 'yes-upgrade-now' to proceed with the upgrade |
| `target_version` | string | yes | Target OpenShift version to upgrade to (e.g., 4.14.5) |

### `describe_pod`

Get detailed information about a specific pod

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `name` | string | yes | Name of the pod |
| `namespace` | string | no | Namespace of the pod |

### `get_deployments`

List deployments in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to list deployments from (all namespaces if not specified) |

### `get_events`

Get recent events from a cluster, useful for troubleshooting

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `limit` | integer | no | Maximum number of events to return (default 50) |
| `namespace` | string | no | Namespace to get events from (all namespaces if not specified) |

### `get_nodes`

List nodes in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |

### `get_pod_logs`

Get logs from a pod

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `container` | string | no | Container name (required if pod has multiple containers) |
| `name` | string | yes | Name of the pod |
| `namespace` | string | no | Namespace of the pod |
| `tail_lines` | integer | no | Number of lines from the end to return (default 100) |

### `get_pods`

List pods in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `label_selector` | string | no | Label selector to filter pods (e.g., app=nginx) |
| `namespace` | string | no | Namespace to list pods from (all namespaces if not specified) |

### `get_services`

List services in a cluster

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Cluster name (uses current context if not specified) |
| `namespace` | string | no | Namespace to list services from (all namespaces if not specified) |

## kubestellar-deploy

23 tools.

### `get_app_instances`

Find all instances of an app across all clusters. Returns where the app is running, replica counts, and health status.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `app` | string | yes | App name |
| `namespace` | string | no | Namespace to search in (all namespaces if not specified) |

### `get_app_logs`

Get aggregated logs from an app across all clusters. Logs are labeled with cluster name for easy identification.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `app` | string | yes | App name |
| `namespace` | string | no | Namespace (all namespaces if not specified) |
| `since` | string | no | Only return logs newer than duration (e.g., 1h, 30m) |
| `tail` | integer | no | Number of lines from end (default 100) |

### `get_app_status`

Get unified status of an app across all clusters. Shows health (healthy/degraded/failed), replica counts, and any issues.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `app` | string | yes | App name |
| `namespace` | string | no | Namespace (all namespaces if not specified) |

### `deploy_app`

Deploy an app to clusters. Can specify clusters explicitly or let kubestellar find matching clusters based on requirements.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all matching clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `gpu_type` | string | no | Deploy to clusters with this GPU type |
| `manifest` | string | yes | Kubernetes manifest (YAML) |
| `min_gpu` | integer | no | Deploy to clusters with at least this many GPUs |

### `find_clusters_for_workload`

Find clusters that can run a workload with specific requirements (GPU, memory, CPU, labels).

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `gpu_type` | string | no | GPU type required (e.g., nvidia.com/gpu) |
| `labels` | object | no | Required node labels |
| `min_cpu` | string | no | Minimum CPU required (e.g., 4) |
| `min_gpu` | integer | no | Minimum number of GPUs required |
| `min_memory` | string | no | Minimum memory required (e.g., 16Gi) |

### `list_cluster_capabilities`

List what each cluster can run: GPU availability, CPU/memory capacity, node labels. Use this to understand cluster resources.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `cluster` | string | no | Specific cluster (all clusters if not specified) |

### `patch_app`

Apply a patch to an app across clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `app` | string | yes | App name |
| `clusters` | array of strings | no | Target clusters |
| `namespace` | string | no | Namespace |
| `patch` | string | yes | JSON or strategic merge patch |
| `patch_type` | string | no | Patch type: strategic, merge, or json (default: strategic) |

### `scale_app`

Scale an app across clusters. Can target specific clusters or all clusters where app runs.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `app` | string | yes | App name |
| `clusters` | array of strings | no | Target clusters (all clusters where app runs if not specified) |
| `namespace` | string | no | Namespace |
| `replicas` | integer | yes | Target replica count |

### `detect_drift`

Detect drift between git manifests and cluster state. Shows which resources differ between git and what's deployed.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `branch` | string | no | Git branch (default: main) |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `path` | string | no | Path within repo to manifests |
| `repo` | string | yes | Git repository URL |

### `preview_changes`

Preview what would change if manifests were synced from git. Dry-run mode.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `branch` | string | no | Git branch (default: main) |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `path` | string | no | Path within repo to manifests |
| `repo` | string | yes | Git repository URL |

### `reconcile`

Bring clusters back in sync with git. Same as sync_from_git but always applies changes.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `branch` | string | no | Git branch (default: main) |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `path` | string | no | Path within repo to manifests |
| `repo` | string | yes | Git repository URL |

### `sync_from_git`

Sync manifests from a git repository to clusters. Applies all manifests found in the specified path.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `branch` | string | no | Git branch (default: main) |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `namespace` | string | no | Override namespace for all resources |
| `path` | string | no | Path within repo to manifests |
| `repo` | string | yes | Git repository URL |

### `helm_install`

Install or upgrade a Helm chart to clusters. Supports values overrides and targeting specific clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `chart` | string | yes | Chart name or path (e.g., nginx, ./mychart, oci://registry/chart) |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `namespace` | string | no | Target namespace (default: default) |
| `release_name` | string | yes | Name for the Helm release |
| `repo` | string | no | Chart repository URL |
| `timeout` | string | no | Timeout for wait (e.g., 5m, 300s) |
| `values` | object | no | Values to set (key-value pairs for --set) |
| `values_yaml` | string | no | Values in YAML format (equivalent to -f values.yaml) |
| `version` | string | no | Chart version to install |
| `wait` | boolean | no | Wait for resources to be ready |

### `helm_list`

List Helm releases across clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `all_namespaces` | boolean | no | List releases in all namespaces |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `filter` | string | no | Filter releases by name regex |
| `namespace` | string | no | Filter by namespace |

### `helm_rollback`

Rollback a Helm release to a previous revision.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (clusters where release exists if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `namespace` | string | no | Namespace of the release (default: default) |
| `release_name` | string | yes | Name of the Helm release |
| `revision` | integer | no | Revision to rollback to (previous if not specified) |

### `helm_uninstall`

Uninstall a Helm release from clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (clusters where release exists if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `namespace` | string | no | Namespace of the release (default: default) |
| `release_name` | string | yes | Name of the Helm release to uninstall |

### `delete_resource`

Delete a Kubernetes resource from clusters. Supports all common resource types.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `kind` | string | yes | Resource kind (e.g., Deployment, Service, Pod, ConfigMap, Secret, StatefulSet, DaemonSet, Job, CronJob, Ingress, PVC, Namespace, ServiceAccount, Role, RoleBinding, ClusterRole, ClusterRoleBinding) |
| `name` | string | yes | Resource name |
| `namespace` | string | no | Namespace (default: default, ignored for cluster-scoped) |

### `kubectl_apply`

Apply any Kubernetes manifest to clusters. Supports all resource types using dynamic client.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `manifest` | string | yes | Kubernetes manifest (YAML or JSON) |

### `kustomize_apply`

Build and apply kustomize output to clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `path` | string | yes | Path to directory containing kustomization.yaml |

### `kustomize_build`

Build kustomize output from a directory containing kustomization.yaml. Returns the rendered manifests.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | string | yes | Path to directory containing kustomization.yaml |

### `kustomize_delete`

Build kustomize output and delete those resources from clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `path` | string | yes | Path to directory containing kustomization.yaml |

### `add_labels`

Add labels to a Kubernetes resource across clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `kind` | string | yes | Resource kind (e.g., Deployment, Service, Pod, Node) |
| `labels` | object | yes | Labels to add (key-value pairs) |
| `name` | string | yes | Resource name |
| `namespace` | string | no | Namespace (default: default, ignored for cluster-scoped) |

### `remove_labels`

Remove labels from a Kubernetes resource across clusters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `clusters` | array of strings | no | Target clusters (all clusters if not specified) |
| `dry_run` | boolean | no | Preview changes without applying |
| `kind` | string | yes | Resource kind (e.g., Deployment, Service, Pod, Node) |
| `labels` | array of strings | yes | Label keys to remove |
| `name` | string | yes | Resource name |
| `namespace` | string | no | Namespace (default: default, ignored for cluster-scoped) |

<!-- generated: scripts/generate_tool_schemas.py -->
