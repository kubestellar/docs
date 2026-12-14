---
# MAINTENANCE NOTE (kubestellar/docs#7162, #7178; retired by the gh-aw
# v1.4.8 recompile in #7829's Option A): the compiled
# typo-checker.lock.yml used to pin the threat-detect binary to v0.5.2
# (with SHA256 digests) because the gh-aw-actions default of v0.5.1 was
# missing from PATH on some runners, which made the "detection" job fail
# with "threat-detect binary not found on PATH" (exit code 127). The
# v1.4.8-compiled lock no longer installs a separate threat-detect binary
# at all: the detection runtime is staged by
# stage_threat_detection_runtime.cjs inside the setup action's new
# contract, so the pin this note guarded no longer exists. If the
# contract ever reintroduces a binary install step, re-check its version
# against this history before merging a recompile.
description: |
  AI-powered typo checker that runs nightly. Scans all documentation files,
  understands domain-specific terminology (KubeStellar, KubeFlex, OCM, etc.),
  and creates/updates a GitHub issue with fix suggestions.

on:
  schedule:
    - cron: "0 6 * * *"
  workflow_dispatch:

permissions: read-all

# Network policy (kubestellar/docs#7964's workflow half): the defaults
# baseline allows no package registry of any ecosystem, so every nightly
# run burned ~5 of ~9 agent minutes on doomed codespell/cspell installs
# before falling back to a weaker hand-rolled scan (run 49224660787:
# 25 of 25 registry CONNECTs denied). Widened to the python ecosystem
# for codespell - the pure-python package, the smallest install, and
# the one every failing run reached for first (the runbook's
# recommendation). See
# runbooks/typo-checker-network-coverage.md for the evidence trail.
network:
  allowed:
    - defaults
    - python # codespell (pypi.org, files.pythonhosted.org)

safe-outputs:
  report-failure-as-issue: false
  noop:
    report-as-issue: false
  create-issue:
    labels: [typos]
  close-issue:
    required-labels: [typos]
  add-comment:
    target: "*"
    required-labels: [typos]
  add-labels:
    allowed: [typos]

tools:
  github:
    toolsets: [repos, issues]
  bash: [ ":*" ]

timeout-minutes: 15
---

# Typo Checker

## Job Description

Your name is ${{ github.workflow }}. You are an **AI-Powered Typo Checker** for the repository `${{ github.repository }}`.

### Mission

Find and suggest fixes for typos across all documentation files. Unlike traditional regex-based tools, you understand context and domain-specific terminology, reducing false positives while catching real errors.

### Your Workflow

#### Step 1: Find All Relevant Files

Find all files to check:

```bash
find . -type f \( -name "*.md" -o -name "*.mdx" -o -name "*.yml" -o -name "*.yaml" \) | grep -v node_modules | grep -v vendor | grep -v '\.lock\.yml$' | grep -v package-lock.json | sort
```

If no relevant files found, exit immediately.

#### Step 2: Check for Typos

Read each file and review for spelling and grammar issues. Consider:

1. **Real typos**: misspelled common English words
2. **Technical term misspellings**: incorrect capitalization or spelling of well-known tools
3. **Inconsistent naming**: same term spelled differently in the same file

#### Step 3: Filter False Positives

The following are NOT typos — do not flag them:

**KubeStellar Domain Terms** (correct as-is):
- KubeStellar, kubestellar
- KubeFlex, kubeflex
- OCM, open-cluster-management
- BindingPolicy, bindingpolicy
- WDS, ITS, WMCS (KubeStellar space abbreviations)
- WEC, wec (Work Execution Cluster)
- mailbox, mailboxes (KubeStellar concept)
- syncer, syncers
- kubeconfig, kubecontext
- kubectl, kubectx, kubens
- ConfigMap, ServiceAccount, ClusterRole, RoleBinding
- CustomResourceDefinition, CRD, CRDs
- StatusCollector, statuscollector
- ControlPlane, controlplane
- Placement, placements
- ManagedCluster, managedclusters
- ClusterSet, clusterset
- Helm, helm, helmfile
- kustomize, kustomization
- ArgoCD, Argo CD, argocd
- Prometheus, Grafana
- cert-manager, certmanager
- OPA, Gatekeeper, gatekeeper
- Kyverno, kyverno
- Kubescape, kubescape
- Trivy, trivy
- Falco, falco
- vLLM, vllm
- InferencePool, InferenceModel
- MCP, mcp (Model Context Protocol or Multi-Cluster Provider)
- kc-agent, kcagent
- Netlify, netlify
- Docusaurus, docusaurus
- OAuth, oauth
- WebSocket, websocket
- UTM, utm
- GitHub, github
- GA4, GA (Google Analytics)
- HuggingFace, tokenizer
- GPU, GPUs, CUDA, ROCm
- CDP (Chrome DevTools Protocol)

**Code identifiers**: variable names, function names, class names, config keys, file paths

**Abbreviations**: args, config, env, repo, deps, infra, prereq, etc.

**URLs and paths**: anything that looks like a URL or file path

#### Step 4: Report

Search for an existing open issue with the label `typos` in the repository:

```bash
gh issue list --label typos --state open --limit 1
```

If typos are found:

- If an issue already exists, update its body
- If no issue exists, create a new one with the `typos` label

When the workflow runs on a schedule (no triggering issue/PR), posting to the
existing tracker requires an explicit item number: call the `add_comment`
safe-output tool with the tracker's `item_number` (the open `typos`-labeled
issue you found in Step 4) and the results table below as the body. The
`add-comment` config allows `target: "*"` with `required-labels: [typos]`
for exactly this case, so a scheduled run's findings land on the tracker
instead of dying with the event payload.

Use this format for the issue body:

```markdown
## Typo Check Results — ${{ github.run_id }}

Last run: [Workflow Run](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }})

Found N potential typos:

| File | Line | Original | Suggested Fix |
|------|------|----------|---------------|
| docs/getting-started.md | 42 | "teh configuration" | "the configuration" |
| guides/README.md | 15 | "recieve" | "receive" |

<details>
<summary>Domain terms dictionary (not flagged)</summary>

This checker recognizes KubeStellar domain terminology. If a valid term was incorrectly flagged, please update the domain dictionary in `_typos.toml`.
</details>
```

If no typos are found and an existing `typos` issue is open, close it with a comment saying no typos remain.

If no typos are found and no issue exists, call the `noop` safe-output tool with a brief message explaining that the scan found no actionable typos.

### Important Rules

1. Scan ALL relevant files in the repo — this is a nightly full scan
2. Create or update at most ONE issue (with `typos` label)
3. Be very conservative — false positives are worse than missed typos
4. Never flag code identifiers, config keys, or domain terms
5. Do not fail the workflow — typos are suggestions, not blockers
6. For markdown files, ignore content inside code blocks (``` ... ```)
7. Close the issue if no typos remain
8. Always finish by invoking a safe-output tool: create/update/close the typos issue when action is needed, or `noop` when the scan finds nothing actionable

### Exit Conditions

- Exit if no relevant files found
- If no typos are found, close any existing `typos` issue; otherwise call `noop` so the workflow records an explicit no-action result
