/**
 * Behavior tests for scripts/check_workflow_inline_drift.py - the
 * copy-identity gate ported from console-marketplace#1247 (via
 * console#25601) as this repository's half of issue #7860.
 *
 * The gate exists because the same shell/jq logic pasted inline at
 * multiple .github/workflows/*.yml sites drifts silently: .jscpd.json
 * covers src/ and scripts/ with typescript/tsx/javascript formats (no
 * YAML, no .github/), and the mjs suites pin one copy's behavior from
 * a fixture, not the identity of the copies. The founding instance
 * (#7860) is the search-then-reduce dedup block pasted at the two
 * startup-failure-patrol sites, byte-identical at filing time - the
 * sibling repos already lived the failure mode (console-marketplace
 * #1244: four copies drifted between the two commits of one PR).
 *
 * The gate itself is python (the marketplace/console precedent shape);
 * this suite drives it as a subprocess from vitest, the same way the
 * patrol CLI cases spawn node children. Synthetic trees are written
 * under a tempdir; the real-repo arm runs the gate against this
 * repository's own workflows (warning-only on landing, per the
 * console-marketplace#1200 owner-ruling shape).
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const GATE = join(REPO_ROOT, "scripts", "check_workflow_inline_drift.py");

function runGate(root: string) {
  return spawnSync("python3", [GATE, "--root", root], {
    encoding: "utf8",
  });
}

// The founding shape: the dedup block the two patrol sites pasted.
const DEDUP_BLOCK = `          TITLE="Some stable tracker title"
          EXISTING=$(gh issue list --repo "$REPOSITORY" --state open \\
            --search "in:title \\"$TITLE\\"" --json number,title \\
            | jq -r --arg t "$TITLE" '[.[] | select(.title == $t)] | sort_by(.number) | .[0].number // empty')
`;

const DEDUP_BLOCK_DRIFTED = DEDUP_BLOCK.replace(
  "sort_by(.number)",
  "sort_by(.number) | reverse",
);

function workflowWith(body: string): string {
  return (
    "name: W\non: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n" +
    "    steps:\n      - name: Step one\n        run: |\n" +
    body
  );
}

describe("check_workflow_inline_drift (issue #7860)", () => {
  it("a drifted pair is reported as a warning and exits 0 (warning-only landing)", () => {
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(join(wfDir, "a.yml"), workflowWith(DEDUP_BLOCK));
      writeFileSync(join(wfDir, "b.yml"), workflowWith(DEDUP_BLOCK_DRIFTED));
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("::warning::check_workflow_inline_drift");
      expect(res.stdout).toContain("drifted inline copy");
      expect(res.stdout).not.toContain("::error::");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("identical copies pass clean", () => {
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-clean-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(join(wfDir, "a.yml"), workflowWith(DEDUP_BLOCK));
      writeFileSync(join(wfDir, "b.yml"), workflowWith(DEDUP_BLOCK));
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("OK: no drifted inline");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("variable-name differences are not drift", () => {
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-var-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(join(wfDir, "a.yml"), workflowWith(DEDUP_BLOCK));
      writeFileSync(
        join(wfDir, "b.yml"),
        workflowWith(DEDUP_BLOCK.replaceAll("$REPOSITORY", "$REPO")),
      );
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("OK: no drifted inline");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("echo output vocabulary is out of scope", () => {
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-echo-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(
        join(wfDir, "a.yml"),
        workflowWith(
          '          echo " - Magic numbers: use named constants (e.g., const RETRY_DELAY_MS = 5000)"\n',
        ),
      );
      writeFileSync(
        join(wfDir, "b.yml"),
        workflowWith(
          "          echo \" - No-op assertions: fix the test, don't weaken the assertion\"\n",
        ),
      );
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("OK: no drifted inline");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the real tree scans green under warning-only with its drifted pairs reported", () => {
    const res = runGate(REPO_ROOT);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("OK (warning-only)");
    // the landing-day count was 6; the count may shrink as pairs are
    // extracted, never silently grow past the warning-only ceiling -
    // this asserts warnings ARE emitted and never ::error::
    expect(res.stdout).toContain("::warning::check_workflow_inline_drift");
    expect(res.stdout).not.toContain("::error::");
  });

  it("the founding two patrol sites remain identical (the drift pin the patrol suite also carries)", () => {
    // Defense in depth beside the patrol suite's own pin: the gate's
    // real-tree run must not report the two dedup sites as drifted
    // while they are byte-identical.
    const res = runGate(REPO_ROOT);
    expect(res.stdout).not.toMatch(
      /drifted inline copy: startup-failure-patrol\.yml[^\n]*startup-failure-patrol\.yml/,
    );
  });
});
