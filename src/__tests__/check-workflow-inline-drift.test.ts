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
 *
 * One PR-surface caveat (#7883, the folded finding on the telemetry
 * tracker): this suite is the gate's only CI surface, and the Vitest
 * workflow's path filter carries no `.github/workflows/**` entry - so
 * a workflow-file-only PR (the exact guarded class) skips the suite
 * and never runs the gate, even as a warning (merged #7707/#7684/
 * #7708, each editing netlify-error-reporter.yml, ran zero vitest).
 * The gate reaches such a PR only once the actionlint workflow (whose
 * paths do cover `.github/workflows/**`) carries the gate step
 * specced on the folded finding, or the vitest filter widens. The
 * both-directions pin at the end of this file holds this docstring
 * and the CHANGELOG entry to that truth.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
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

// ── Site-attribution calibrations (the landing-day warning-set audit) ────
//
// The gate's value is the SITE NAMES its warnings carry: a maintainer
// acting on "extract this block" goes to the named steps. Three
// defects in the landing-day shape made the names untrustworthy or
// the pairs meaningless, all caught by auditing the real warning set:
// statements after a workflow's first run block were attributed to
// the first step's name (the terminator-line skip), a step could be
// reported against itself (two sibling commands of one run block),
// and gh-aw compiled *.lock.yml artifacts were both scanned and
// double-scanned (glob("*.yml") already matches them).

describe("check_workflow_inline_drift site attribution", () => {
  // Three steps in one workflow; the drifted pair lives in the
  // SECOND and THIRD steps. The landing-day shape reported this pair
  // as "First step and First step" - the terminator-line skip meant
  // the - name: lines after the first run block were never matched.
  const THREE_STEP_WORKFLOW = `name: W
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Alpha step
        run: |
          echo "alpha body"
      - name: Beta step
        run: |
          gh label create "label-one" --color "ff0000" --description "First description here long enough" --repo "$REPOSITORY" 2>/dev/null || true
      - name: Gamma step
        run: |
          gh label create "label-two" --color "00ff00" --description "Second description here long enough" --repo "$REPOSITORY" 2>/dev/null || true
`;

  it("attributes a drifted pair to the steps that actually carry it", () => {
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-attrib-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(join(wfDir, "a.yml"), THREE_STEP_WORKFLOW);
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("Beta step and a.yml: Gamma step");
      // the landing-day misattribution shape: the same step named on
      // both sides of one pair
      expect(res.stdout).not.toContain("Alpha step and a.yml: Alpha step");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a step is never reported against itself (sibling commands of one run block)", () => {
    // healthz-monitor's Open-or-update step carries site-outage AND
    // kind/incident label creates side by side: two same-shaped
    // statements of ONE step, not copies at two sites. The
    // landing-day shape reported this as a drifted pair of the step
    // with itself.
    const SELF_WORKFLOW = `name: W
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Only step
        run: |
          gh label create "label-one" --color "ff0000" --description "First description here long enough" --repo "$REPOSITORY" 2>/dev/null || true
          gh label create "label-two" --color "00ff00" --description "Second description here long enough" --repo "$REPOSITORY" 2>/dev/null || true
`;
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-self-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      writeFileSync(join(wfDir, "a.yml"), SELF_WORKFLOW);
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("OK: no drifted inline");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gh-aw compiled *.lock.yml artifacts are out of scope", () => {
    // Lock files are compiled artifacts ("DO NOT EDIT", pinned to
    // their .md sources by check-aw-lock-drift): a divergence between
    // two locks is a compiler-version difference, never hand drift,
    // and the landing-day glob double-scanned them.
    const dir = mkdtempSync(join(tmpdir(), "inline-drift-lock-"));
    try {
      const wfDir = join(dir, ".github", "workflows");
      mkdirSync(wfDir, { recursive: true });
      const drifted = THREE_STEP_WORKFLOW.replace("Alpha step", "Real step");
      writeFileSync(join(wfDir, "a.yml"), drifted);
      writeFileSync(
        join(wfDir, "generated.lock.yml"),
        THREE_STEP_WORKFLOW.replace("name: W", "name: Generated"),
      );
      const res = runGate(dir);
      expect(res.status).toBe(0);
      // the hand-authored workflow's own pair is still reported; the
      // lock file contributes nothing (not compared, not double-counted)
      expect(res.stdout).toContain("Beta step and a.yml: Gamma step");
      expect(res.stdout).not.toContain("generated.lock.yml");
      expect(res.stdout).not.toMatch(/OK \(warning-only\): [2-9] drifted/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the real tree's warnings name real steps and never pair a step with itself", () => {
    // The audited real-tree contract: every warning's two sites are
    // different step names (no self-pairs), no warning names a
    // *.lock.yml file, and the count is the audited 5 pairs (the
    // landing-day 7 included one misattributed self-pair shape and
    // the double-scanned lock family; the count may shrink as pairs
    // are extracted, never silently grow).
    const res = runGate(REPO_ROOT);
    const warnings = res.stdout.match(/drifted inline copy: [^\n]*/g) || [];
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.length).toBeLessThanOrEqual(5);
    for (const w of warnings) {
      expect(w).not.toContain(".lock.yml:");
      const m = w.match(/drifted inline copy: (.+?) and (.+?) carry/);
      expect(m).not.toBeNull();
      expect(m![1]).not.toBe(m![2]);
    }
  });
});

// ── PR-surface drift pins (the folded #7883 finding, both directions) ────
//
// The gate's only CI surface is this suite, and the Vitest workflow's
// path filter carries no `.github/workflows/**` entry - so the PR
// class the gate judges (a workflow-file-only diff) never runs it.
// While that is true, this suite's docstring and the CHANGELOG's
// #7860 entry must carry the caveat; the moment either surface widens
// (the actionlint step lands, or the vitest filter covers workflow
// files), the caveat must come out in the same PR. The detection
// reads what the workflows actually list and invoke, not step names
// or prose (the wiring-state family's convention).

const VITEST_WORKFLOW = join(REPO_ROOT, ".github", "workflows", "vitest.yml");
const ACTIONLINT_WORKFLOW = join(REPO_ROOT, ".github", "workflows", "actionlint.yml");
const CHANGELOG = join(REPO_ROOT, "CHANGELOG.md");
const GATE_INVOCATION = "check_workflow_inline_drift.py";

/** True when some workflow runs the gate on a workflow-file-only PR. */
function gateReachesWorkflowOnlyPRs(): boolean {
  // The actionlint workflow's paths cover .github/workflows/**, so an
  // inline gate step there reaches the guarded class.
  if (existsSync(ACTIONLINT_WORKFLOW)) {
    if (readFileSync(ACTIONLINT_WORKFLOW, "utf8").includes(GATE_INVOCATION)) {
      return true;
    }
  }
  // The vitest workflow runs this suite; it reaches the class only if
  // its path filter matches a workflow-file-only diff (the catch-all
  // glob, not the workflow's own file).
  if (existsSync(VITEST_WORKFLOW)) {
    const wf = readFileSync(VITEST_WORKFLOW, "utf8");
    const pathsMatch = wf.match(/pull_request:[\s\S]*?paths:\n((?:\s*-\s*[^\n]+\n)+)/);
    if (pathsMatch) {
      const entries = Array.from(pathsMatch[1].matchAll(/-\s*"?([^"\n]+)"?/g), (m) => m[1].trim());
      if (entries.some((e) => e === ".github/workflows/**")) {
        return true;
      }
    }
  }
  return false;
}

describe("PR-surface drift pins (folded #7883)", () => {
  const covered = gateReachesWorkflowOnlyPRs();
  const suiteDocstring = readFileSync(
    join(REPO_ROOT, "src", "__tests__", "check-workflow-inline-drift.test.ts"),
    "utf8",
  );
  const changelog = readFileSync(CHANGELOG, "utf8");

  it("the suite docstring and the CHANGELOG entry carry the caveat exactly while the gate cannot reach a workflow-only PR", () => {
    const caveat = /PR-surface caveat.*#7883/s;
    if (covered) return; // flips when a surface widens
    expect(
      suiteDocstring,
      "this suite is the gate's only CI surface and the Vitest workflow's path filter omits .github/workflows/**, so the docstring must carry the #7883 PR-surface caveat naming where the gate actually runs"
    ).toMatch(caveat);
    expect(
      changelog,
      "the CHANGELOG's #7860 entry describes the gate's landing; while a workflow-file-only PR cannot run it, the entry must carry the #7883 PR-surface caveat"
    ).toMatch(/PR-surface caveat[\s\S]*?#7883/);
  });

  it("the caveat comes out once a surface covers workflow-only PRs", () => {
    if (!covered) return; // pins only after a surface widens
    expect(suiteDocstring).not.toMatch(/PR-surface caveat.*#7883/s);
    expect(changelog).not.toMatch(/PR-surface caveat[\s\S]*?#7883/);
  });
});
