---
title: "Request and Response Lifecycle"
description: "How a kubestellar-mcp tool call flows through the MCP server"
---

> Source: the "Request/response lifecycle for an MCP tool call" section of [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md)

# Request and Response Lifecycle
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
`rpcloop.Dispatch` owns the shared method table (`initialized` / `notifications/initialized`, `ping`, and `-32601 Method not found: <method>`), so `pkg/mcp/server/server.go` and `pkg/deploy/mcp/server.go` each supply only their own `initialize`, `tools/list`, and `tools/call` handlers. Since kubestellar-mcp#1804 an id-less unrecognized method under the `notifications/` prefix (`notifications/cancelled`, `notifications/roots/list_changed`, ...) is swallowed with no reply and no protocol-error counter - an unrecognized notification, not an unknown method - while an id-bearing method on the same prefix keeps the counted `-32601` reply (a notification never carries an id, so one that does is a spec violation worth counting). Since kubestellar-mcp#1643 the `tools/call` body is shared too: `rpcloop.ToolsCall` owns the params-decode failure reply, the `InstrumentToolCall` wrap, the single `-32602` unknown-tool reply code (both binaries; `kubestellar-deploy` previously replied `-32601`), and the deprecated-alias record/log leg, so each server supplies only its decode, registry lookup plus handler invocation, and reply shaping.

### 3. Tool dispatch

When Claude Code invokes `tools/call`:

1. the server unmarshals the tool name and arguments
2. `handleToolsCall` / `handleToolCall` looks the tool up by name in its registry — `findToolHandler` over the package-level `handlers.Registry` in `pkg/mcp/server/server.go`, `findToolDef` over the server's once-built `toolDefs()` slice in `pkg/deploy/mcp/server.go`; there is no per-tool switch in either server (registration is the only dispatch wiring)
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

- `kubestellar-ops` handlers usually return `(string, bool, metrics.ErrorKind)` where the string is preformatted human-readable output, the boolean marks error state, and the third value is the handler's own classification of its failure into the closed `error_kind` enum (`kubestellar-mcp#1609`; see the `ToolHandler` doc in `pkg/mcp/server/handlers/registry.go`)
- `kubestellar-deploy` handlers usually return structured Go values that `server.go` marshals into formatted JSON text for the MCP response body
