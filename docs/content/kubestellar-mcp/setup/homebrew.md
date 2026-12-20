---
title: "Homebrew Installation"
description: "Install and migrate kubestellar-mcp binaries with Homebrew"
---

> Source: [`kubestellar/kubestellar-mcp/docs/HOMEBREW.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/HOMEBREW.md)

# Homebrew Support for KubeStellar MCP

## Current Status

The **KubeStellar MCP** project ships **two Homebrew formulas**:

```bash

brew tap kubestellar/tap

# Install diagnostics tools
brew install kubestellar-ops

# Install deployment tools
brew install kubestellar-deploy

# Or install both
brew install kubestellar-ops kubestellar-deploy

```

## kubectl-claude → kubestellar-ops/deploy Migration

If you are looking for **kubectl-claude**, it has been **split into two focused tools**:

| Old Name | New Tool | Purpose | Homebrew Formula |
|----------|----------|---------|------------------|
| `kubectl-claude` | **kubestellar-ops** | Multi-cluster diagnostics, RBAC analysis, security checks | `brew install kubestellar-ops` |
| `kubectl-claude` | **kubestellar-deploy** | App-centric deployment, GitOps, smart workload placement | `brew install kubestellar-deploy` |

**There will NEVER be a dedicated `kubectl-claude` Homebrew formula.** The name was retired to reflect the project's evolution from a single monolithic tool to two specialized, focused tools.

## Why Two Tools?

The original `kubectl-claude` tried to do too much in one binary:

- **Diagnostics** (logs, events, RBAC, security checks)
- **Deployment** (GitOps, workload placement, rollouts)
- **Observability** (metrics, traces, dashboards)

This led to:
- A large single binary
- Conflicting dependencies
- Complex CLI surface

Splitting into `kubestellar-ops` (diagnostics) and `kubestellar-deploy` (deployment) provides:

- **Smaller binaries** than the monolith (the v0.9.28 linux/amd64 binaries are 29-31 MB uncompressed, ~10 MB compressed in the release tarballs)
- **Clearer purpose** — you install only what you need
- **Independent release cycles**

## Installation Recommendations

| Use Case | Install |
|----------|---------|
| Debugging, troubleshooting, security audits | `brew install kubestellar-ops` |
| Deploying apps, GitOps workflows, multi-cluster rollouts | `brew install kubestellar-deploy` |
| Full-stack Kubernetes management | `brew install kubestellar-ops kubestellar-deploy` |

## For kubectl-claude Users

If you previously used `kubectl-claude`, you should:

1. **Uninstall the old binary** (if installed from source or releases):

   ```bash

   rm -f /usr/local/bin/kubectl-claude

   ```

2. **Install the new tools**:

   ```bash

   brew tap kubestellar/tap
   brew install kubestellar-ops kubestellar-deploy

   ```

3. **Update your scripts/aliases**:
   - Replace `kubectl-claude diagnose` → `kubestellar-ops clusters health` (diagnostics moved into the MCP tools and the `clusters` subcommands)
   - Replace `kubectl-claude deploy` → `kubestellar-deploy --mcp-server` used through an MCP client (deployment workflows are MCP tools, not CLI subcommands)

## Migration Guide

### Command Mapping

The old `kubectl-claude` CLI subcommands have no one-to-one CLI equivalents. Both replacement tools expose their functionality as MCP tools over `--mcp-server`, plus a small set of standalone CLI commands:

- `kubestellar-ops` standalone commands: `clusters list`, `clusters health`, `query`, `watch-upgrade`, `version`, `completion`
- `kubestellar-deploy` standalone commands: `version`, `completion` (everything else is MCP-only via `--mcp-server`)

| kubectl-claude workflow | Where it lives now |
|-------------------------|--------------------|
| `diagnose`, `rbac`, `security` | MCP tools on `kubestellar-ops --mcp-server`: `find_pod_issues`, `find_deployment_issues`, `get_roles`, `analyze_subject_permissions`, `can_i`, `check_security_issues`, and neighbors (see the README feature tables) |
| `deploy`, `rollout` | MCP tools on `kubestellar-deploy --mcp-server`: `deploy_app`, `scale_app`, `patch_app` |
| `gitops` | MCP tools on `kubestellar-deploy --mcp-server`: `sync_from_git`, `detect_drift`, `reconcile`, `preview_changes` |
| Natural-language cluster questions | `kubestellar-ops query "<question>"` (requires `ANTHROPIC_API_KEY`) |

### Config Migration

Both tools read cluster access from your kubeconfig (the `KUBECONFIG` environment variable or the default Kubernetes lookup path). There is no `~/.kubestellar/` configuration directory.

## Related Issues

- Original request: kubestellar/homebrew-tap#46
- Tracking issue: kubestellar/kubestellar-mcp#142
- Companion fix: kubestellar/console#16351

## Need Help?

- See the [README](https://github.com/kubestellar/kubestellar-mcp/blob/main/README.md) for installation and usage instructions
- Read the [Introduction](../overview/intro.md) for expanded setup and operational guidance
- Open an issue at https://github.com/kubestellar/kubestellar-mcp/issues
