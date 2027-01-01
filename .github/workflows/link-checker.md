---
# MAINTENANCE NOTE (kubestellar/docs#7162, #7178, #7484): threat detection
# is disabled (safe-outputs.threat-detection: false) because it can only run
# inside the AWF agent sandbox, and this workflow disables that sandbox —
# the firewall cannot express the all-domains egress link checking needs
# (gh-aw-firewall rejects a bare "*" pattern, #7484). If threat detection is
# ever re-enabled, restore the threat-detect >= v0.5.2 pin with SHA256
# digests in the compiled lock (the v0.5.1 default is missing from PATH on
# some runners, #7162/#7178).
description: |
  AI-powered link checker that runs nightly. Scans all markdown files,
  distinguishes real broken links from transient failures, and creates/updates
  a GitHub issue with actionable results.

on:
  schedule:
    - cron: "0 6 * * *"
  workflow_dispatch:

permissions: read-all

# This workflow needs unrestricted egress: it curls arbitrary external
# hosts to check links (#7408, #7409). The AWF firewall cannot express an
# all-domains allowlist (gh-aw-firewall rejects a bare "*" pattern, #7484),
# so the agent sandbox firewall is disabled via gh-aw's explicit opt-out
# below. strict: false is required for that opt-out (and was already
# required for the previous wildcard allowlist).
strict: false

features:
  dangerously-disable-sandbox-agent: true

sandbox:
  agent: false

# Pin a concrete model id (kubestellar/docs#7568). With the agent sandbox
# disabled there is no AWF /reflect model catalog, so the Copilot harness
# cannot resolve the default "auto" alias and exits before starting the
# agent. A concrete id from the bundled catalog passes through unresolved.
# claude-sonnet-5.5 is what "auto" resolves to in the sandboxed Typo Checker.
engine:
  id: copilot
  model: claude-sonnet-5.5

network:
  # Kept for safe-outputs content sanitization: URLs outside this allowlist
  # are rewritten to "(redacted)" in the created issue, which would destroy
  # the link report. With the agent sandbox disabled above, no firewall
  # config is generated from it.
  allowed:
    - "*"

safe-outputs:
  # Threat detection runs inside the agent sandbox (AWF) and cannot run with
  # sandbox.agent: false (#7484); safe-outputs sanitization still applies.
  threat-detection: false
  report-failure-as-issue: true
  noop:
    report-as-issue: false
  create-issue:
    labels: [broken-links]
  close-issue:
    target: "*"
    required-labels: [broken-links]
  add-comment:
    target: "*"
    required-labels: [broken-links]
  add-labels:
    allowed: [broken-links]

tools:
  github:
    toolsets: [repos, issues]
  # web-fetch removed: gh-aw v1.0.x rejects Copilot's native web-fetch tool
  # outside SDK mode, and the prompt already checks external links with the
  # allowlisted python3/curl commands below.
  bash:
    - "find *"
    - "grep *"
    - "sort"
    - "test *"
    - "curl *"
    - "cat *"
    - "sleep *"
    - "jq *"
    - "gh *"
    - "python3 *"
    # timeout only bounds the runtime of an already-allowlisted command
    # (the agent wraps its batched python3 probes in `timeout 500 ...`,
    # which without this entry is denied and ends the run in
    # report_incomplete — kubestellar/docs#7728)
    - "timeout *"

timeout-minutes: 30
---

# Link Checker

## Job Description

Your name is ${{ github.workflow }}. You are an **AI-Powered Link Checker** for the repository `${{ github.repository }}`.

### Mission

Scan all markdown files in the repository for broken links. Distinguish real broken links from transient network issues. Create or update a GitHub issue with actionable results.

### Your Workflow

#### Step 1: Find All Markdown Files

Find all markdown files in the repository:

```bash
find . -type f \( -name "*.md" -o -name "*.mdx" \) | grep -v node_modules | grep -v vendor | sort
```

If no markdown files exist, exit immediately.

#### Step 2: Extract and Check Links

For each markdown file:

1. Extract all links (both `[text](https://example.com)` and bare URLs)
2. Categorize links:
   - **Internal links**: relative paths to files in the repo (e.g., `./docs/foo.md`, `../README.md`)
   - **Anchor links**: `#section-name` references
   - **External links**: `https://...` URLs

3. Check each link:
   - **Internal links**: verify the target file exists in the repo using `test -f`
   - **Anchor links**: verify the heading exists in the target file
   - **External links**: probe with a single `python3 -c` command using `urllib.request` (do NOT use `curl -o /dev/null` or any command that writes a file, and do not chain commands with `mkdir` or other non-allowlisted segments; `timeout <seconds> python3 -c ...` IS allowlisted and is the right way to bound a batched probe). Send a `HEAD` request with `timeout=10` and a browser-like `User-Agent`; if it returns 405 (or 501), retry once with `GET`. Treat `urllib.error.HTTPError` codes as the status and print `status url` per link. Example:
       `python3 -c "import sys,urllib.request as u,urllib.error as e; f=lambda m: (lambda r: r)(u.urlopen(u.Request(sys.argv[1],method=m,headers={'User-Agent':'Mozilla/5.0'}),timeout=10).status); exec('try: c=f(\"HEAD\")\nexcept e.HTTPError as x: c=x.code\nexcept Exception as x: c=repr(x)\nif c in (405,501):\n try: c=f(\"GET\")\n except e.HTTPError as x: c=x.code\n except Exception as x: c=repr(x)'); print(c,sys.argv[1])" <url>`
     - For external URLs that return 4xx: mark as **definitely broken**
     - For external URLs that return 5xx or timeout: retry once after 5 seconds
     - For external URLs that still fail after retry: mark as **possibly transient**

#### Step 3: Classify Results

Group results into categories:

- **Broken** (fail): Internal links to non-existent files, 404 external URLs
- **Possibly transient** (warn): External URLs returning 5xx, timeouts, DNS failures
- **OK**: All links that resolve successfully

#### Step 4: Report

First, write the issue body to a temp file (this avoids JSON escaping issues). The first line is a hidden marker that identifies the single rolling tracker; keep it verbatim, because it is how the next run finds this issue again:

```bash
cat > /tmp/link-report.md << 'LINK_REPORT_EOF'
<!-- hive:broken-links-tracker -->
## Link Check Results — ${{ github.run_id }}

Last run: [Workflow Run](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }})

### Broken Links (action required)
| File | Line | Link | Status |
|------|------|------|--------|
| docs/foo.md | 42 | [example](https://broken.url) | 404 Not Found |

### Possibly Transient (may be temporary)
| File | Line | Link | Status |
|------|------|------|--------|
| docs/bar.md | 15 | [api docs](https://flaky.url) | Timeout |

### Summary
- X broken links found (action required)
- Y possibly transient links found (may resolve on retry)
- Z links checked successfully
LINK_REPORT_EOF
```

Find the one open tracker. Look it up through the REST API against `$GITHUB_REPOSITORY`, not `gh issue list`: inside the safe-outputs harness a bare-workspace `gh issue list` resolved no repository and returned empty, so this workflow fell through to `gh issue create` every night and filed a new duplicate instead of updating the open one (kubestellar/docs#7711).

```bash
ISSUE_NUMBER=$(gh api "repos/${GITHUB_REPOSITORY:-kubestellar/docs}/issues?state=open&labels=broken-links&per_page=100" \
  --jq '([.[] | select((.body // "") | contains("<!-- hive:broken-links-tracker -->")) | .number] + [.[].number])[0] // empty')
```

The jq expression returns the marker-matching issue first and falls back to any other open `broken-links` issue (adopting a legacy tracker that predates the marker). `ISSUE_NUMBER` is empty only when no open tracker exists.

Now branch on what the scan classified. Only an entry in **Broken Links (action required)** needs the tracker to stay open. Bot-blocked 403 domains and flaky hosts listed under **Possibly Transient** never keep it open — otherwise the issue can never reach the all-clear state no matter how many fixable links are repaired (#7711).

**If the "Broken Links (action required)" table is non-empty:**

- If `ISSUE_NUMBER` is non-empty, refresh its body with this run, then add a comment:
  ```bash
  gh issue edit "$ISSUE_NUMBER" --body-file /tmp/link-report.md
  gh issue comment "$ISSUE_NUMBER" --body "❌ Run [${{ github.run_id }}](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }}): actionable broken links found — the body above is the current list."
  ```
- If `ISSUE_NUMBER` is empty, create the single tracker. Title is stable (no run id) so it stays the same tracker forever; the body carries the marker:
  ```bash
  gh issue create \
    --title "🔗 Broken Links Detected" \
    --label broken-links \
    --body-file /tmp/link-report.md
  ```

**If only "Possibly Transient" links were found (no actionable entries):**

Do not create an issue or leave one open. If `ISSUE_NUMBER` is non-empty, post one comment for the run and close it; otherwise call `noop`:

```bash
gh issue comment "$ISSUE_NUMBER" --body "Run [${{ github.run_id }}](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }}): only possibly-transient links (bot-blocked or flaky hosts), nothing actionable. Closing this tracker; the next actionable run will reopen it."
gh issue close "$ISSUE_NUMBER"
```

**If all links are OK:**

If `ISSUE_NUMBER` is non-empty, post the clean-run comment and close it; otherwise call `noop` with a brief message explaining that the scan found no broken links:

```bash
gh issue comment "$ISSUE_NUMBER" --body "✅ All links are valid as of run [${{ github.run_id }}](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }}). Closing this tracker."
gh issue close "$ISSUE_NUMBER"
```

### Domain-Specific Knowledge

These domains are known to have intermittent availability or require authentication — treat failures as "possibly transient":
- `registry.k8s.io`
- `quay.io`
- `ghcr.io`
- LinkedIn URLs (always return 999)
- `docs.google.com` (may require auth)
- `console.kubestellar.io` (SPA — all paths return 200 via client-side routing)
- `kubestellar.github.io/console` (Helm chart repository: it serves `index.yaml` and chart tarballs, so the bare path a `helm repo add` command embeds returns 404 by design — not a broken link)
- `pkg.go.dev` (rate-limits automated requests)
- `medium.com` (blocks automated requests)

### Important Rules

1. Scan ALL markdown files in the repo — this is a nightly full scan
2. Maintain at most ONE open issue with the `broken-links` label. Never open a second: if the marker lookup finds an open tracker, update it instead (kubestellar/docs#7711)
3. Do not fail the workflow — use issues for feedback
4. Be concise — developers should be able to fix issues quickly from the report
5. Close the issue when all links are valid, or when only possibly-transient links remain
6. **Always write the report body to `link-report.md` in the workspace (current working directory) first**, then use `--body-file link-report.md` with `gh issue create` or `gh issue edit` — never construct JSON manually or use `printf`/`python3` to build API payloads, and never run `mkdir` or compound commands (this avoids JSON-escaping failures caused by special characters in URLs, markdown tables, and emoji)
7. Always finish by invoking a safe-output tool: create, update, comment on, or close the single `broken-links` tracker as described in Step 4, or `noop` when the scan finds nothing actionable

### Exit Conditions

- Exit if no markdown files found
- If actionable broken links are found: create or update the one `broken-links` tracker and exit
- If only possibly-transient links are found: comment once and close the open tracker if present, then exit
- If all links are valid: comment on and close any existing `broken-links` tracker; otherwise call `noop` so the workflow records an explicit no-action result
