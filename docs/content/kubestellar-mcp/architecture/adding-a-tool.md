---
title: "Adding a New Tool"
description: "Contributor workflow for adding a new kubestellar-mcp tool"
---

> Source: the "How to add a new tool" section of [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md)

# Adding a New Tool

## Overview

Start by deciding which MCP server owns the capability:

- add diagnostics, RBAC, security, and upgrade tools to `pkg/mcp/server/`
- add deployment and app-operation tools to `pkg/deploy/mcp/`

### Step 1: choose the domain sub-package

Every tool domain lives in its own sub-package, owning its schemas, handlers, and tests:

- add diagnostics logic to `pkg/mcp/server/diagnostics/` or a new domain-specific sub-package under `pkg/mcp/server/`
- add deploy/GitOps/Helm/kubectl logic to the matching `pkg/deploy/mcp/{app,deploy,gitops,helm,kubectl,kustomize,labels}/` sub-package

### Step 2: define the tool and add it to the domain's catalog

Expose the tool to MCP clients by adding it to your domain sub-package's catalog entry point:

- for `kubestellar-ops` domains, add the schema and handler to the package's `Register(reg *handlers.Registry)` (`pkg/mcp/server/drift/register.go`, `rbac/register.go`, `policy/register.go`, `workloads/register.go`, `diagnostics/register.go`) or its `Tools() []handlers.ToolDef` (`pkg/mcp/server/cluster/register.go`); a plain new domain may instead call the package-level `RegisterTool(schema, handler)` from `pkg/mcp/server/tool_registry.go` in a new `tools_<domain>_registry.go` wiring file, the way `upgrades.go` bridges `pkg/mcp/tools/upgrades`
- for `kubestellar-deploy` domains, add the `tooldef.ToolDef` to the package's `Tools(...)` constructor (`pkg/deploy/mcp/app/register.go` and its siblings), which binds the domain's dependencies at construction

At this stage define:

- the tool name
- a clear description
- the JSON input schema
- required fields

### Step 3: register the domain with the server

Registration is the only dispatch wiring; there is no per-tool switch in either server.

- for `kubestellar-ops`, the domain bridge files (`pkg/mcp/server/tools_<domain>_registry.go`, `cluster_tools.go`, `upgrades.go`) call the domain's `Register`/`Tools` from `init()`, which adds it to the package-level `handlers.Registry` that `handleToolsCall` looks the tool up in by name
- for `kubestellar-deploy`, the server's `toolDefs()` (`pkg/deploy/mcp/registry.go`) concatenates each domain's `Tools(...)` via the `<domain>_adapter.go` files; a new domain adds one adapter method and one `append` line there, and `handleToolCall` dispatches by looking the name up in that registry

This is what connects the public MCP tool name to your Go handler.

### Step 4: implement the handler

Implementation conventions differ slightly by binary:

#### `kubestellar-ops`

- implement a plain function with the `handlers.ToolHandler` signature: `func(ctx context.Context, d *handlers.Deps, args map[string]interface{}) (string, bool, metrics.ErrorKind)`; handlers never receive `*Server`
- use `d.GetClientForCluster`, `d.GetDynamicClientForCluster`, `d.GetRESTConfigForCluster`, `d.Discoverer`, or shared helpers
- return a readable text summary, whether the call should be marked as an error, and the handler's own `error_kind` classification of the failure ("" for a success, or when the cause cannot be classified; `metrics.ClassifyError` at typed failure points, hand-set kinds only where the classification is the point - see `pkg/mcp/server/handlers/registry.go`, kubestellar-mcp#1609)

#### `kubestellar-deploy`

- implement a plain function in the domain sub-package that receives the domain's `Deps` as an argument and returns a structured response object and an `error`
- unmarshal the raw arguments into a typed request struct
- the canonical dependency shape for multi-cluster domains is `fanout.Deps` (`pkg/deploy/mcp/fanout`): `DiscoverClusterNames()` plus `ExecuteOnSelected(ctx, clusterNames, fn)`, with `fanout.ResolveTargets(clusters, deps)` supplying the shared "default the target clusters to discovery when the caller passed none" prologue (kubestellar-mcp#1637-#1639). The struct-of-funcs `Deps` shapes in `kubectl`, `kustomize`, `deploy` and the `labels` alias satisfy it through an `AsFanout()` adapter; the `helm` and `gitops` `Server` shapes expose it as a method. `Executor`, `Selector`, and `ClientManager` remain what the root `*Server` wires underneath
- the domain's `Tools(...)` constructor binds the handler into the `tooldef.ToolDef`; handlers are not methods on `*Server`

### Step 5: add tests

Add focused unit tests beside the implementation, in the domain sub-package.

Examples already in the repo:

- `pkg/mcp/server/tools_test.go`
- `pkg/mcp/server/diagnostics/diagnostics_test.go`
- `pkg/deploy/mcp/app/app_test.go`
- `pkg/deploy/mcp/adapters_wiring_test.go` (pins every domain adapter the registry concatenates)

Favor the existing testing style:

- exercise the handler directly
- inject fakes/stubs for cluster discovery, kube clients, or manifest readers where supported
- assert both success output and error cases

### Step 6: update user-facing docs when needed

If the tool changes the user experience, update the relevant files:

- `README.md` or `docs/index.md` tool tables — `make docs-check` fails CI until every registered tool appears in them, so add the row in the same PR
- matching markdown in `commands/` if the Claude Code command descriptions should surface the new workflow (same check: every `commands/<name>.md` needs its slash-command table row)
