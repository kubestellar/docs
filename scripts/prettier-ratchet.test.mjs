/**
 * Integration tests for scripts/prettier-ratchet.mjs (issue #8039) -
 * the runner's observable behavior the helpers cannot pin: the exit
 * codes, the PRETTIER_RATCHET_SUMMARY stdout line, the Markdown append
 * to $GITHUB_STEP_SUMMARY, and --regenerate's baseline rewrite.
 *
 * prettier itself is NOT run against the repository tree here (it
 * takes ~40s over 627 files); the runner is driven inside a temp
 * directory carrying a stubbed `npx` on PATH that emits a fixed
 * "[warn] <path>" set, a stubbed prettier-baseline.json, and a copy of
 * the runner (the runner resolves its helper import relative to its
 * own file, so the copy must sit beside a copy of the helpers module).
 * Same pattern as jscpd-ratchet.test.mjs's stubbed-npx runner tests.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

const RUNNER_SRC = fileURLToPath(
  new URL("./prettier-ratchet.mjs", import.meta.url)
);
const HELPERS_SRC = fileURLToPath(
  new URL("./prettier-ratchet-helpers.mjs", import.meta.url)
);

function makeStubNpx(dir, warnFiles, exitCode = 1) {
  const lines = warnFiles.map(f => `echo "[warn] ${f}"`).join("\n");
  const script = `#!/bin/sh\necho "Checking formatting..."\n${lines}\necho "[warn] Code style issues found in ${warnFiles.length} files."\nexit ${exitCode}\n`;
  writeFileSync(path.join(dir, "npx"), script);
  chmodSync(path.join(dir, "npx"), 0o755);
}

// The shape real prettier emits on a GitHub Actions runner: prettier
// 3.x force-enables stderr color when CI is truthy
// (isStderrColorSupported = ... || Boolean(env.CI)), and its logger
// colors the word inside the brackets, so every warn line arrives as
// "[\033[33mwarn\033[39m] <path>" rather than plain "[warn]". The
// ratchet guards this class two ways (the runner passes
// --no-color/NO_COLOR and the parser strips the escapes); this stub
// exercises the parser's half by emitting the colored bytes
// regardless of the stub's own environment.
function makeColoredStubNpx(dir, warnFiles, exitCode = 1) {
  const lines = warnFiles
    .map(f => `printf '[\\033[33mwarn\\033[39m] ${f}\\n'`)
    .join("\n");
  const script = `#!/bin/sh\necho "Checking formatting..."\n${lines}\nprintf '[\\033[33mwarn\\033[39m] Code style issues found in ${warnFiles.length} files.\\n'\nexit ${exitCode}\n`;
  writeFileSync(path.join(dir, "npx"), script);
  chmodSync(path.join(dir, "npx"), 0o755);
}

function makeWorkspace(warnFiles, baselineFiles) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "prettier-ratchet-"));
  mkdirSync(path.join(dir, "bin"));
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  copyFileSync(RUNNER_SRC, path.join(dir, "scripts", "prettier-ratchet.mjs"));
  copyFileSync(
    HELPERS_SRC,
    path.join(dir, "scripts", "prettier-ratchet-helpers.mjs")
  );
  writeFileSync(
    path.join(dir, "prettier-baseline.json"),
    JSON.stringify({ files: [...baselineFiles].sort() }, null, 2) + "\n"
  );
  makeStubNpx(path.join(dir, "bin"), warnFiles);
  return dir;
}

function runRunner(dir, args = [], env = {}) {
  return spawnSync(
    process.execPath,
    [path.join(dir, "scripts", "prettier-ratchet.mjs"), ...args],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH}`,
        GITHUB_STEP_SUMMARY: env.GITHUB_STEP_SUMMARY,
        // GitHub Actions sets CI=true on every runner; the runner test
        // below relies on it reaching the spawned runner so the
        // colored-output guard is exercised in the CI shape itself.
        CI: env.CI,
      },
    }
  );
}

/**
 * Shared assertion block for the regression verdict: exit 1, the
 * ::error:: annotation naming the regressed file, and the summary
 * record's regression status. Extracted so the plain-stub and the
 * CI-colored-stub regression tests assert the same contract without
 * duplicating the block (jscpd minTokens 50 catches the copy).
 */
function expectRegression(run, file) {
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("::error::Formatting regressed");
  expect(run.stderr).toContain(file);
  expect(run.stdout).toMatch(/"status":"regression"/);
}

describe("prettier-ratchet runner", () => {
  it("exits 0 and emits the summary line when the set matches the baseline", () => {
    const dir = makeWorkspace(
      ["src/a.ts", "src/b.ts"],
      ["src/a.ts", "src/b.ts"]
    );
    try {
      const run = runRunner(dir);
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(
        /PRETTIER_RATCHET_SUMMARY \{"event":"prettier_ratchet_summary","success":true,"unformatted":2,"baseline":2,"status":"pass"\}/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 and names the new file when a file regresses", () => {
    const dir = makeWorkspace(["src/a.ts", "src/new.ts"], ["src/a.ts"]);
    try {
      const run = runRunner(dir);
      expectRegression(run, "src/new.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 with a ratchet_down notice when files were formatted", () => {
    const dir = makeWorkspace(["src/a.ts"], ["src/a.ts", "src/old.ts"]);
    try {
      const run = runRunner(dir);
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(/"status":"ratchet_down"/);
      expect(run.stdout).toMatch(/Formatting improved/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 when the stubbed prettier itself fails (not a formatting verdict)", () => {
    const dir = makeWorkspace(["src/a.ts"], ["src/a.ts"]);
    // rewrite the stub to exit 3 (a real prettier error, not "unformatted")
    writeFileSync(
      path.join(dir, "bin", "npx"),
      '#!/bin/sh\necho "boom" >&2\nexit 3\n'
    );
    chmodSync(path.join(dir, "bin", "npx"), 0o755);
    try {
      const run = runRunner(dir);
      expect(run.status).toBe(2);
      expect(run.stderr).toMatch(/prettier --check failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 when the baseline file has no files array", () => {
    const dir = makeWorkspace(["src/a.ts"], ["src/a.ts"]);
    writeFileSync(path.join(dir, "prettier-baseline.json"), "{}");
    try {
      const run = runRunner(dir);
      expect(run.status).toBe(2);
      expect(run.stderr).toMatch(/has no "files" array/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("--regenerate rewrites the baseline from the current set and exits 0", () => {
    const dir = makeWorkspace(["src/a.ts", "src/b.ts"], ["src/a.ts"]);
    try {
      const run = runRunner(dir, ["--regenerate"]);
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(/baseline regenerated with 2 file\(s\)/);
      const baseline = JSON.parse(
        readFileSync(path.join(dir, "prettier-baseline.json"), "utf8")
      );
      expect(baseline.files).toEqual(["src/a.ts", "src/b.ts"]);
      expect(baseline._comment).toMatch(/never hand-edit/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("appends the Markdown table to $GITHUB_STEP_SUMMARY when set", () => {
    const dir = makeWorkspace(["src/a.ts"], ["src/a.ts"]);
    const summaryPath = path.join(dir, "step-summary.md");
    try {
      const run = runRunner(dir, [], { GITHUB_STEP_SUMMARY: summaryPath });
      expect(run.status).toBe(0);
      const table = readFileSync(summaryPath, "utf8");
      expect(table).toContain("### Prettier Ratchet");
      expect(table).toContain("| Unformatted files | 1 |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The CI fail-open class (issue #8039 shape, found in review):
  // prettier 3.x turns color ON when CI is truthy - and GitHub Actions
  // sets CI=true on every runner - so an unguarded ratchet received
  // "\x1b[33mwarn\x1b[39m <path>" lines, matched none of them, and
  // reported zero unformatted files while exiting 0 regardless of
  // regressions. The runner now pins the plain shape with --no-color
  // (plus NO_COLOR in the child env) and the parser strips a colored
  // prefix as well; these cases drive both halves under CI=true.
  it("reads the unformatted set under CI=true with a color-emitting stub (no false all-clear)", () => {
    const dir = makeWorkspace(
      ["src/a.ts", "src/b.ts"],
      ["src/a.ts", "src/b.ts"]
    );
    makeColoredStubNpx(path.join(dir, "bin"), ["src/a.ts", "src/b.ts"]);
    try {
      const run = runRunner(dir, [], { CI: "true" });
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(/"unformatted":2,"baseline":2/);
      expect(run.stdout).not.toMatch(/"unformatted":0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails on a new unformatted file under CI=true even when the stub emits colored warn lines", () => {
    const dir = makeWorkspace(["src/a.ts", "src/new.ts"], ["src/a.ts"]);
    makeColoredStubNpx(path.join(dir, "bin"), ["src/a.ts", "src/new.ts"]);
    try {
      const run = runRunner(dir, [], { CI: "true" });
      expectRegression(run, "src/new.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes the real prettier argv through with --no-color so CI runners cannot recolor the output", () => {
    // The runner's own guard: the spawned npx must carry --no-color
    // (prettier's isStderrColorSupported honors it even with CI=true),
    // so the plain-shape contract holds at the source, not only in
    // the parser. The stub records its argv and the runner must
    // succeed with the recorded shape.
    const dir = makeWorkspace(["src/a.ts"], ["src/a.ts"]);
    writeFileSync(
      path.join(dir, "bin", "npx"),
      '#!/bin/sh\nfor arg in "$@"; do printf "%s\\n" "$arg" >> ./argv.log; done\necho "[warn] src/a.ts"\nexit 1\n'
    );
    chmodSync(path.join(dir, "bin", "npx"), 0o755);
    try {
      const run = runRunner(dir, [], { CI: "true" });
      expect(run.status).toBe(0);
      const argv = readFileSync(path.join(dir, "argv.log"), "utf8")
        .split("\n")
        .filter(Boolean);
      expect(argv).toContain("--no-color");
      expect(argv).toContain("prettier");
      expect(argv).toContain("--check");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
