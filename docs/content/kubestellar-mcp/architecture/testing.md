---
title: "Testing"
description: "Recommended tests and local checks for kubestellar-mcp contributors"
---

> Source: the "Testing approach" section of [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md)

# Testing

## Overview

The repository is mostly covered by Go unit tests colocated with the implementation.

### What is tested

- Cobra command behavior in `pkg/cmd/...` and `pkg/deploy/cmd/...`
- kubeconfig and cluster discovery logic in `pkg/cluster/` and `pkg/multicluster/`
- MCP request handling and tool execution in `pkg/mcp/server/` and `pkg/deploy/mcp/`
- GitOps helpers in `pkg/gitops/`
- Claude prompt/client helpers in `pkg/ai/claude/`

### Recommended local checks

Run these before sending changes for review:

```bash
go test ./...
go vet ./...
```

The GitHub Actions workflow in `.github/workflows/build-test.yml` also runs `go build -v ./...`, `go test -v -race -coverprofile=coverage.out ./...`, and `golangci-lint` - plus many more enforcement gates before and after the tests (a new-file gofmt ratchet, `make shell-lint`, the total and per-package coverage ratchets, the G204 exec-site ledger, the `scripts/__tests__/` shell suites, the inline workflow-logic drift check, and the `dashboard-alert-lint.yml` docs gates). Every gate names the file it enforces and is local-runnable; see [`CONTRIBUTING.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/CONTRIBUTING.md)'s "PR gates beyond `go test`" section for the full list with the local command for each, so a red check you did not expect is diagnosable before your first push rather than after it.

That combination keeps command wiring, MCP protocol handling, and Kubernetes helper logic from drifting out of sync.
