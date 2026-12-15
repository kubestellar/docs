---
title: "Architecture Overview"
description: "Repository layout and core architecture for kubestellar-mcp"
---

> Source: [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md) (the overview and repository-structure sections; Running locally, the request/response lifecycle, adding a tool, and testing each have their own page)

# Architecture Overview

## Overview

`kubestellar-mcp` ships two Go binaries that expose Kubernetes operations as MCP tools over stdio:

- `kubestellar-ops`: diagnostics, RBAC analysis, security checks, and upgrade helpers
- `kubestellar-deploy`: app-centric multi-cluster deployment, GitOps, Helm, kubectl, kustomize, and labeling workflows

Both binaries follow the same high-level pattern:

1. a Cobra root command parses flags
2. `--mcp-server` switches the process into MCP server mode
3. the MCP server reads JSON-RPC requests from stdin
4. a tool handler performs Kubernetes work through `client-go`
5. the server writes a JSON-RPC response to stdout

## Repository structure

### `cmd/`

`cmd/` contains the compiled entrypoints.

- `cmd/kubestellar-ops/main.go` starts the diagnostics binary
- `cmd/kubestellar-deploy/main.go` starts the deployment binary

The `main` packages stay intentionally thin and delegate almost immediately into `pkg/`.

### `pkg/`

`pkg/` contains the application logic.

#### Shared and diagnostics-oriented packages

- `pkg/cmd/`: Cobra command tree for `kubestellar-ops`
  - `root.go` wires global flags, natural-language query mode, and MCP mode
  - `clusters/`, `ai/`, and `upgrade/` provide subcommands
- `pkg/mcp/server/`: the `kubestellar-ops` MCP server
  - `server.go` defines MCP request/response types, the stdio loop, and dispatch; `tool_registry.go` owns the package-level `handlers.Registry` that fixes the `tools/list` order
  - `handlers/` is a leaf package holding `Deps`, the shared `ToolHandler`/`ToolDef` types, the argument helpers, and the `Registry`; it never imports the server or a domain sub-package, so domain packages can depend on it without an import cycle
  - `pkg/mcp/server/{cluster,diagnostics,drift,policy,rbac,workloads}/`: one sub-package per tool domain, each owning its schemas, handlers, and tests, and each exposing a `Register(*handlers.Registry)` (or `Tools()`) entry point
  - the remaining top-level `*_registry.go` files (plus `cluster_tools.go` and `upgrades.go`) are pure wiring: their `init()` registers a domain into the package registry in the fixed catalog order
  - the upgrade domain lives outside this tree in `pkg/mcp/tools/upgrades/`; `upgrades.go` only bridges its tool defs into the registry
- `pkg/cluster/`: kubeconfig-based cluster discovery and health checks
- `pkg/gitops/`: manifest reading, drift detection, and sync logic reused by MCP handlers
- `pkg/ai/claude/`: optional natural-language CLI query support for `kubestellar-ops query`
- `pkg/progress/`: CLI progress helpers

#### Deployment-oriented packages

- `pkg/deploy/cmd/`: Cobra root command for `kubestellar-deploy`
- `pkg/deploy/mcp/`: the `kubestellar-deploy` MCP server glue
  - `server.go` owns the MCP loop and dispatch; `registry.go` owns the ordered tool catalog, concatenating each domain's tool definitions in the fixed `tools/list` order
  - `tooldef/` is a leaf package holding the single `ToolDef` type (schema + handler) shared by the root package and every domain sub-package
  - `manifest_util.go` holds the cross-domain manifest guards (sensitive kinds, namespace kinds, YAML helpers)
  - `<domain>_adapter.go` files are pure wiring that bind each domain sub-package's `Tools(...)` to the root `Server`
  - `pkg/deploy/mcp/{app,deploy,gitops,helm,kubectl,kustomize,labels}/`: one sub-package per tool domain, each owning its schemas, handlers, and tests; each exposes a `Tools(...)` function that binds its dependencies at construction and returns `[]tooldef.ToolDef`
- `pkg/multicluster/`: kubeconfig-backed client management, cluster selection, and parallel execution across clusters

### `commands/`

`commands/` contains markdown command descriptions used by the Claude Code plugin/marketplace experience. These files explain user-facing workflows such as deploy, delete, app status, and GitOps operations. They are not compiled into the Go binaries, but they should stay aligned with the MCP tools exposed by the servers.
