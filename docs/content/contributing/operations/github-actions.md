# GitHub Action Reference Discipline

For the sake of supply chain security, every reference from a workflow to an action identifies the action's version by a commit hash rather than a tag or branch name. This ensures reproducibility and prevents supply chain attacks through action tampering.

## How References Stay Pinned

This repository has no central mapping file or helper script for action references. Every `uses:` line in `.github/workflows/` pins its action directly to a 40-character commit hash, usually with a trailing comment naming the version it corresponds to (for example `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`).

Updates arrive as [Dependabot](https://docs.github.com/en/code-security/dependabot/working-with-dependabot) pull requests: `.github/dependabot.yml` configures the `github-actions` ecosystem on a weekly schedule, and each bump PR rewrites the hash in every workflow that references the action it covers.

> **History note:** an earlier process maintained `.gha-reversemap.yml` and `hack/gha-reversemap.sh` in the [`kubestellar/kubestellar`](https://github.com/kubestellar/kubestellar) repository to manage these references centrally. It was retired on 2026-04-30 ([PR #3767](https://github.com/kubestellar/kubestellar/pull/3767)) in favor of Dependabot, and neither the file nor the script exists in any KubeStellar repository today.

### Reviewing a Dependabot PR that updates an Action

1. Wait until at least a week after that new version was released, to allow time for vulnerabilities to be discovered and reported.

1. Do a web search on the Action; examine the results to see if any look like reports of a vulnerability.

1. Consult [github.com/advisories](https://github.com/advisories) about the Action.

1. If the above turns up a vulnerability, skip this upgrade. Otherwise, verify the commit hash the PR pins matches the tag Dependabot names in the PR body (the PR's diff shows the old and new hashes; the release page for the action lists the commit each tag points at), and approve the PR.

1. Get the PR reviewed and merged.

### Adding a New Action Reference

When you add a new `uses:` line to a workflow, pin it to the commit hash of the release you want, not a tag: find the release on the action's GitHub releases page, copy the commit SHA it was tagged at, and reference it as `owner/action@<full-sha>` with a `# <version>` comment. Dependabot will pick the reference up and keep it current from then on.

## Why Commit Hashes?

Using commit hashes instead of tags provides several security benefits:

- **Immutability**: Commit hashes cannot be changed, while tags can be moved to point to different commits.
- **Verification**: You can verify exactly what code will run by inspecting the specific commit.
- **Supply Chain Security**: Prevents attacks where a malicious actor compromises an action and moves a tag to point to malicious code.
- **Reproducibility**: Builds are reproducible because the exact same action code runs every time.
