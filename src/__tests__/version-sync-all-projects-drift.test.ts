/**
 * Drift invariants for the widened fast-forward loop (the folded
 * finding on docs#8313): `sync-console-release-versions.yml` must
 * fast-forward EVERY project's picker-routed version branch, not only
 * console releases.
 *
 * The console half landed as #7866: the workflow's
 * `Ensure console version branches exist` step iterates console
 * RELEASES (its `Discover stable console releases` step queries
 * `repos/kubestellar/console/releases`), so every other project's
 * picker-routed branches - enumerated in
 * `src/config/versions/data/{kubestellar,kubeflex,kubestellar-mcp,
 * multi-plugin,a2a}.ts` - were created once by
 * `create-version-branch.yml` and never touched again. Measured
 * 2026-12-31: the mcp branches were ancestors standing 482 commits
 * behind while picker-routed (fast-forwardable, but nothing
 * fast-forwarded them), the core 0.2x branches and kubeflex 0.7-0.9.3
 * were diverged with zero signal of any kind, and the multi-plugin and
 * a2a `latest` entries pointed at January-diverged branches.
 *
 * The fix: a `Fast-forward every picker-routed version branch (all
 * projects)` step that enumerates every `branch:` value in
 * `src/config/versions/data/*.ts` (the single source of truth for what
 * the picker serves) and applies the same fast-forward-only contract
 * the console loop applies. This suite pins that state in both
 * directions: the step and its enumeration source must stay, and the
 * fast-forward-only contract (merge-base check, ::warning:: on
 * divergence, never a force push) must stay with it.
 *
 * Pure filesystem reads; no network, no GitHub API calls. Mirrors the
 * doc-drift pattern of version-branch-freeze-doc-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "sync-console-release-versions.yml"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "version-branch-rollback.md");
const VERSIONS_DIR = join(REPO_ROOT, "src", "config", "versions", "data");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

/** Every branch: value named by the version config (the enumeration the
 *  widened loop must walk), excluding main and excluding entries that
 *  carry an externalUrl (they point off-repo; lookup.ts resolves them
 *  straight to the external URL without ever routing readers to a git
 *  ref). Mirrors the workflow step's own enumeration. */
function pickerRoutedBranches(): string[] {
  const branches: string[] = [];
  for (const f of readdirSync(VERSIONS_DIR).filter(n => n.endsWith(".ts"))) {
    const text = read(join(VERSIONS_DIR, f));
    // Split into entry blocks at each top-level `<key>: {` line so
    // externalUrl is tested against the same entry as the branch value.
    const entries = text.split(/^ {2}(?:"[^"]+"|[A-Za-z][\w.-]*): \{$/m);
    for (let i = 1; i < entries.length; i++) {
      if (entries[i].includes("externalUrl")) {
        continue;
      }
      const m = entries[i].match(/branch:\s*"([^"]+)"/);
      if (m) {
        branches.push(m[1]);
      }
    }
  }
  return [...new Set(branches)].filter(b => b !== "main");
}

/** The widened step's body: from its - name: line to the next - name: at
 *  the same indentation. */
function widenedStep(workflow: string): string {
  const start = workflow.indexOf(
    "Fast-forward every picker-routed version branch"
  );
  expect(start, "the widened fast-forward step exists").toBeGreaterThan(-1);
  const rest = workflow.slice(start);
  const nextStep = rest.indexOf("\n      - name:");
  return nextStep === -1 ? rest : rest.slice(0, nextStep);
}

describe("version-sync all-projects fast-forward drift (#8313 folded finding)", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const step = widenedStep(workflow);

  it("the widened step enumerates its branches from the version config on disk", () => {
    // The enumeration source must be src/config/versions/data/*.ts (the
    // picker's own source of truth), not a hand-maintained workflow-local
    // list that can drift from what the picker actually serves.
    expect(step).toContain("src/config/versions/data");
    expect(step).toMatch(/readdirSync|__dirname/);
  });

  it("the widened step keeps the fast-forward-only contract", () => {
    // The #7730 decision: never rewrite a published version branch. The
    // widened loop inherits the same three rails the console loop
    // carries: ancestry check before push, ::warning:: on divergence,
    // and no force flags anywhere.
    expect(step).toContain("merge-base --is-ancestor");
    expect(step).toContain("::warning::");
    expect(step).not.toMatch(/--force\b|push --force|push -f/);
  });

  it("the widened step skips the dev main entry and warns on a missing picker-routed branch", () => {
    // main tracks main by definition (skipped, not fast-forwarded against
    // itself); a picker-routed branch that does not exist on the remote
    // is its own defect (the picker routes readers to a dead ref) and
    // must be named, not passed silently.
    expect(step).toMatch(/b !== "main"|!== 'main'|!= "main"/);
    expect(step).toContain("does not exist on the remote");
  });

  it("the widened step excludes externalUrl entries from the enumeration", () => {
    // The PR-8316 review finding: the step's comment promised externalUrl
    // entries were excluded, but the filter only dropped main, so the
    // kubestellar table's `legacy` entry (branch "legacy", an externalUrl
    // pointing off-repo with no such ref on the remote) produced a false
    // missing-branch warning on EVERY daily run - degrading the only
    // signal the step has for genuinely dead refs, which runbook step 1a
    // tells on-call to read. The exclusion must be entry-scoped: an
    // externalUrl in one entry must not hide another entry's branch.
    expect(step).toContain("externalUrl");
    // The enumeration must split the config into entry blocks (not match
    // branch: lines against the whole file), so externalUrl is compared
    // within the same entry as the branch value.
    expect(step).toMatch(/split\(/);

    const branches = pickerRoutedBranches();
    // The known externalUrl entry: kubestellar's `legacy` "Older Versions"
    // entry points at https://kubestellar.github.io/kubestellar, and no
    // `legacy` ref exists on the remote - it must not be walked.
    expect(branches).not.toContain("legacy");
    // ...while its sibling entries in the same file stay walked: the
    // entry-scoped exclusion must not drop the whole kubestellar table.
    expect(branches.some(b => b.startsWith("docs/0."))).toBe(true);
  });

  it("the console release-enumeration loop still exists beside the widened step", () => {
    // The widened step supplements the console loop (which also CREATES
    // missing console branches from the release list); it does not
    // replace it. Dropping either half re-opens half the gap.
    expect(workflow).toContain("Ensure console version branches exist");
    expect(workflow).toContain("Discover stable console releases");
  });

  it("the runbook scopes the loop to every project and carries the all-projects detection arm", () => {
    // The runbook wraps at ~78 columns, so match the phrases on a
    // whitespace-normalized copy.
    const flat = runbook.replace(/\s+/g, " ");
    expect(flat).toContain("Fast-forward every picker-routed version branch");
    expect(flat).toContain("EVERY project");
    expect(runbook).toMatch(/1a\./);
  });

  it("the enumeration on disk covers the projects the finding measured", () => {
    // The five non-console projects each contribute picker-routed
    // branches to the walk. If a project's data file is renamed or its
    // branch entries change shape, this fails and the widened step's
    // enumeration must be re-checked in the same change.
    const branches = pickerRoutedBranches();
    for (const prefix of [
      "docs/console/",
      "docs/kubeflex/",
      "docs/kubestellar-mcp/",
    ]) {
      expect(
        branches.some(b => b.startsWith(prefix)),
        `the version config no longer names any ${prefix}* branch; the widened loop's enumeration and the picker disagree`
      ).toBe(true);
    }
    expect(branches.length).toBeGreaterThan(80);
  });
});
