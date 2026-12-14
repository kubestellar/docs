# GitHub Action Reference Discipline

For the sake of supply chain security, every reference from a workflow to an action identifies the action's version by a commit hash rather than a tag or branch name. This ensures reproducibility and prevents supply chain attacks through action tampering.

## How Action References Are Kept Current

[Dependabot](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/keeping-your-actions-up-to-date-with-dependabot) maintains the hashes. This repository's `.github/dependabot.yml` configures a `github-actions` ecosystem check that opens a weekly pull request (Monday) bumping every `uses:` reference whose action published a new commit. There is no reversemap file and no `hack/` script to run; the discipline itself is the only manual part - every action reference stays pinned to a 40-character commit hash, and Dependabot is the only mechanism that moves the pins.

## Responding to a Dependabot PR to update an Action

1. Wait until at least a week after that new version was released, to allow time for vulnerabilities to be discovered and reported.

1. Do a web search on the Action; examine the results to see if any look like reports of a vulnerability.

1. Consult [github.com/advisories](https://github.com/advisories) about the Action.

1. If the above turns up a vulnerability, skip this upgrade. Otherwise, verify that the new commit hash in the PR names the release you expect (open the action's repository at the tagged release and confirm the commit), then get the PR reviewed and merged.

## Why Commit Hashes?

Using commit hashes instead of tags provides several security benefits:

- **Immutability**: Commit hashes cannot be changed, while tags can be moved to point to different commits.
- **Verification**: You can verify exactly what code will run by inspecting the specific commit.
- **Supply Chain Security**: Prevents attacks where a malicious actor compromises an action and moves a tag to point to malicious code.
- **Reproducibility**: Builds are reproducible because the exact same action code runs every time.
