---
title: "Request and Response Lifecycle"
description: "How a kubestellar-mcp tool call flows through the MCP server"
---

> Source: the "Request/response lifecycle for an MCP tool call" section of [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md)

# Request and Response Lifecycle

## Overview

The two binaries implement the same lifecycle, with slightly different internal helper packages.

### 1. Process startup

- `cmd/kubestellar-ops/main.go` calls `pkg/cmd.Execute()`
- `cmd/kubestellar-deploy/main.go` calls `pkg/deploy/cmd.Execute()`
- the root Cobra command checks `--mcp-server`
- MCP mode creates a server instance (`pkg/mcp/server.NewServer` or `pkg/deploy/mcp.NewServer`)

### 2. MCP handshake

Once started, the server reads JSON-RPC messages from stdin.

- `initialize` returns protocol version, server name/version, and tool capability metadata
- `tools/list` returns the tool catalog and JSON schema for each tool
- `initialized` / `notifications/initialized` is accepted as a notification without a response

Both servers share one stdio loop: `pkg/mcp/rpcloop` owns newline-delimited framing (`bufio.Scanner`, bounded by `rpcloop.DefaultMaxFrameSize`, 1 MiB), parse-error replies, context cancellation, EOF-as-clean-shutdown, and mutex-serialized response writes.
`rpcloop.Dispatch` owns the shared method table (`initialized` / `notifications/initialized`, `ping`, and `-32601 Method not found: <method>`), so `pkg/mcp/server/server.go` and `pkg/deploy/mcp/server.go` each supply only their own `initialize`, `tools/list`, and `tools/call` handlers.

### 3. Tool dispatch

When Claude Code invokes `tools/call`:

1. the server unmarshals the tool name and arguments
2. `handleToolsCall` / `handleToolCall` switches on the tool name
3. the selected handler validates input and performs the operation

Examples:

- ops handlers receive a `*handlers.Deps` (`pkg/mcp/server/handlers`) and call `deps.GetClientForCluster()` or `deps.Discoverer`
- deploy handlers commonly use `multicluster.ClientManager`, `Executor`, and `Selector`
- GitOps handlers call into `pkg/gitops`

### 4. Kubernetes work

Handlers then execute the real operation:

- read-only diagnostics call Kubernetes list/get APIs
- multi-cluster operations fan out across all discovered contexts
- deploy workflows aggregate per-cluster results
- GitOps workflows load manifests, compare desired state, and optionally apply changes

### 5. Response encoding

Finally the server wraps the result into an MCP `tools/call` response and writes one JSON line to stdout.

There is one important implementation difference:

- `kubestellar-ops` handlers usually return `(string, bool)` where the string is preformatted human-readable output and the boolean marks error state
- `kubestellar-deploy` handlers usually return structured Go values that `server.go` marshals into formatted JSON text for the MCP response body

