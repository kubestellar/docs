/**
 * Subprocess-style tests for scripts/update-version.js — the release-automation
 * script called by sync-console-release-versions.yml. The script is a top-level
 * Node program (no exported functions), so each test:
 *
 *   1. Builds a temp directory shaped like the docs repo — scripts/,
 *      src/config/versions/data/{project}.ts, src/config/versions/lookup.ts,
 *      public/config/shared.json — with fixture content.
 *   2. Copies scripts/update-version.js into that temp scripts/ dir so the
 *      script's `path.join(__dirname, '../src/config/versions/...')` paths
 *      resolve against the fixture, not the real docs checkout.
 *   3. Spawns `node scripts/update-version.js …` inside that dir.
 *   4. Asserts on the transformed files.
 *
 * Same pattern used by scripts/check-leaderboard-regression.test.ts.
 *
 * Filed under kubestellar/docs#6842.
 */
import { describe, test, expect, beforeAll, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  copyFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_ROOT = join(__dirname, "..");
const SCRIPT_SRC = join(REPO_ROOT, "scripts", "update-version.js");
// The runner requires the CI-observability record builders
// (scripts/lib/update-version-summary.cjs) relative to its own __dirname,
// so the fixture tree must carry the lib module beside the copied script
// or every spawn dies at require time.
const SUMMARY_LIB_SRC = join(REPO_ROOT, "scripts", "lib", "update-version-summary.cjs");

// Every test here spawns real child processes (`runScript` calls
// `spawnSync(process.execPath, ...)`, up to four per test against a
// freshly built temp fixture tree), which is cheap on an idle box but
// can exceed vitest's 5000ms default under the full-suite worker
// contention CI runs (isolate mode spawns ~222 workers on the prow
// `pull-kubestellar-docs-test` container's 1 CPU). Prow build
// 2132608202108309504 (PR #7987, 2026-12-14) failed this file's
// "re-running for an existing non-latest version..." test on exactly
// that timeout — `TestTimeoutError: Test timed out in 5000ms` with the
// other 2465 tests green — while the PR touched nothing here. Same
// remedy as src/__tests__/AcmmLeaderboardPage.test.tsx (the #6923
// class): raise this file's timeout above the default rather than the
// global vitest.config.ts, so no other test's timeout is softened.
// Tracked in #8002.
vi.setConfig({ testTimeout: 30000 });

// Minimal per-project data-file fixtures: the {PROJECT}_VERSIONS table that
// update-version.js reads/writes for a given project.
function fixtureKubestellarDataTs(): string {
  return `import type { VersionInfo } from "../types"

export const KUBESTELLAR_VERSIONS: Record<string, VersionInfo> = {
  latest: {
    label: "v0.30.0 (Latest)",
    branch: "docs/0.30.0",
    isDefault: true,
  },
  main: {
    label: "main (dev)",
    branch: "main",
    isDefault: false,
  },
  "0.29.0": {
    label: "v0.29.0",
    branch: "docs/0.29.0",
    isDefault: false,
  },
}
`;
}

function fixtureA2aDataTs(): string {
  return `import type { VersionInfo } from "../types"

export const A2A_VERSIONS: Record<string, VersionInfo> = {
  latest: {
    label: "v0.1.0 (Latest)",
    branch: "docs/a2a/0.1.0",
    isDefault: true,
  },
  main: {
    label: "main (dev)",
    branch: "main",
    isDefault: false,
  },
}
`;
}

// Minimal lookup.ts fixture: the PROJECTS registry only update-version.js
// reads/writes the currentVersion field of.
function fixtureLookupTs(): string {
  return `import type { ProjectConfig } from "./types"
import { KUBESTELLAR_VERSIONS } from "./data/kubestellar"
import { A2A_VERSIONS } from "./data/a2a"

export const PROJECTS: Record<string, ProjectConfig> = {
  kubestellar: {
    id: "kubestellar",
    name: "KubeStellar",
    basePath: "",
    currentVersion: "0.30.0",
    contentPath: "docs/content",
    versions: KUBESTELLAR_VERSIONS,
  },
  "a2a": {
    id: "a2a",
    name: "A2A",
    basePath: "a2a",
    currentVersion: "0.1.0",
    contentPath: "a2a-docs/content",
    versions: A2A_VERSIONS,
  },
}
`;
}

function fixtureSharedJson(): string {
  return JSON.stringify(
    {
      versions: {
        kubestellar: {
          latest: { label: "v0.30.0 (Latest)", branch: "docs/0.30.0", isDefault: true },
          main: { label: "main (dev)", branch: "main", isDefault: false },
          "0.29.0": { label: "v0.29.0", branch: "docs/0.29.0", isDefault: false },
        },
        a2a: {
          latest: { label: "v0.1.0 (Latest)", branch: "docs/a2a/0.1.0", isDefault: true },
          main: { label: "main (dev)", branch: "main", isDefault: false },
        },
      },
      projects: {
        kubestellar: { currentVersion: "0.30.0" },
        a2a: { currentVersion: "0.1.0" },
      },
      editBaseUrls: {
        kubestellar: "https://github.com/kubestellar/docs/edit/main/docs/content",
      },
      updatedAt: "2020-01-01T00:00:00.000Z",
    },
    null,
    2
  ) + "\n";
}

function makeFixtureDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "update-version-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "src", "config", "versions", "data"), { recursive: true });
  mkdirSync(join(dir, "public", "config"), { recursive: true });
  copyFileSync(SCRIPT_SRC, join(dir, "scripts", "update-version.js"));
  mkdirSync(join(dir, "scripts", "lib"), { recursive: true });
  copyFileSync(SUMMARY_LIB_SRC, join(dir, "scripts", "lib", "update-version-summary.cjs"));
  writeFileSync(join(dir, "src", "config", "versions", "data", "kubestellar.ts"), fixtureKubestellarDataTs());
  writeFileSync(join(dir, "src", "config", "versions", "data", "a2a.ts"), fixtureA2aDataTs());
  writeFileSync(join(dir, "src", "config", "versions", "lookup.ts"), fixtureLookupTs());
  writeFileSync(join(dir, "public", "config", "shared.json"), fixtureSharedJson());
  return dir;
}

// Minimal src/__tests__/version-branch-freeze-doc-drift.test.ts fixture:
// the latest-pair pin's regex literal plus a plain runbook-assertion line,
// the two shapes update-version.js's --set-latest pin-rewrite arm
// (docs#7880) must distinguish between — the escaped pair inside the pin
// moves with the repoint, the plain historical pair does not. The pair
// matches the kubestellar fixture above (v0.30.0 / docs/0.30.0).
function fixtureDriftTestTs(): string {
  return `import { describe, it, expect } from "vitest";

describe("version-branch-freeze runbook drift", () => {
  it("runbook's 0.30.0 example matches the version config's default branch", () => {
    expect(versions).toMatch(
      /label:\\s*"v0\\.30\\.0 \\(Latest\\)"[\\s\\S]*?branch:\\s*"docs\\/0\\.30\\.0"[\\s\\S]*?isDefault:\\s*true/
    );
    expect(runbook).toContain("\`docs/0.30.0\`");
  });
});
`;
}

const dataTsPath = (dir: string, project: string) =>
  join(dir, "src", "config", "versions", "data", `${project}.ts`);
const lookupTsPath = (dir: string) => join(dir, "src", "config", "versions", "lookup.ts");
const driftTestPath = (dir: string) =>
  join(dir, "src", "__tests__", "version-branch-freeze-doc-drift.test.ts");

type RunResult = {
  status: number | null;
  stdout: string;
  stderr: string;
  dataTs: string;
  lookupTs: string;
  sharedJson: any;
};

function runScript(dir: string, args: string[], project = "kubestellar"): RunResult {
  const res = spawnSync(
    process.execPath,
    [join(dir, "scripts", "update-version.js"), ...args],
    { cwd: dir, encoding: "utf8" }
  );
  const dataTs = readFileSync(dataTsPath(dir, project), "utf8");
  const lookupTs = readFileSync(lookupTsPath(dir), "utf8");
  const sharedJson = JSON.parse(
    readFileSync(join(dir, "public", "config", "shared.json"), "utf8")
  );
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    dataTs,
    lookupTs,
    sharedJson,
  };
}

describe("update-version.js — argument validation", () => {
  let dir: string;
  beforeAll(() => { dir = makeFixtureDir(); });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  test("exits 1 and prints usage when --project/--version/--branch are all missing", () => {
    const res = runScript(dir, []);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Usage:");
    expect(res.stderr).toContain("--project");
  });

  test("exits 1 when --version is missing", () => {
    const res = runScript(dir, ["--project", "kubestellar", "--branch", "docs/0.31.0"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Usage:");
  });

  test("exits 1 when --project is unknown", () => {
    const res = runScript(dir, [
      "--project", "notarealproject",
      "--version", "0.31.0",
      "--branch", "docs/0.31.0",
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Unknown project: notarealproject");
    expect(res.stderr).toContain("kubestellar");
  });
});

describe("update-version.js — non-latest release (per-project data file)", () => {
  test("inserts a new version entry after the main entry in KUBESTELLAR_VERSIONS", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      // New entry exists, right after main.
      expect(res.dataTs).toContain(`"0.31.0": {`);
      expect(res.dataTs).toContain(`label: "v0.31.0"`);
      expect(res.dataTs).toContain(`branch: "docs/0.31.0"`);
      // main entry still present and precedes the new one.
      const mainIdx = res.dataTs.indexOf(`main: {`);
      const newIdx = res.dataTs.indexOf(`"0.31.0": {`);
      expect(mainIdx).toBeGreaterThan(-1);
      expect(newIdx).toBeGreaterThan(mainIdx);
      // Latest label untouched (no --set-latest).
      expect(res.dataTs).toContain(`label: "v0.30.0 (Latest)"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("is idempotent — a second run with the same version reports 'already exists' and does not double-insert", () => {
    const dir = makeFixtureDir();
    try {
      runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("already exists");
      // Only one occurrence of the new key.
      const matches = res.dataTs.match(/"0\.31\.0":\s*\{/g) || [];
      expect(matches.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("update-version.js — --set-latest promotes and preserves previous latest", () => {
  test("updates latest label + branch, sets PROJECTS.currentVersion, and preserves v0.30.0 as historical entry", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      // Latest bumped.
      expect(res.dataTs).toContain(`label: "v0.31.0 (Latest)"`);
      expect(res.dataTs).toContain(`branch: "docs/0.31.0"`);
      // PROJECTS.currentVersion updated for kubestellar (in lookup.ts).
      expect(res.lookupTs).toMatch(/kubestellar:\s*\{[^}]*currentVersion:\s*"0\.31\.0"/s);
      // Previous latest preserved as a historical entry (label without "(Latest)").
      expect(res.dataTs).toContain(`"0.30.0": {`);
      expect(res.dataTs).toContain(`label: "v0.30.0"`);
      expect(res.dataTs).toContain(`branch: "docs/0.30.0"`);
      // The old "(Latest)" label must no longer be present anywhere for v0.30.0.
      expect(res.dataTs).not.toContain(`"v0.30.0 (Latest)"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("does not preserve previous latest when it was still pointing at main", () => {
    const dir = makeFixtureDir();
    try {
      // First promote v0.31.0. Now v0.30.0 is a historical entry. Then repoint
      // "latest" at main by editing the fixture — simulating the pre-first-release
      // state — and confirm we do NOT synthesize a historical entry for main.
      runScript(dir, [
        "--project", "a2a",
        "--version", "0.2.0",
        "--branch", "docs/a2a/0.2.0",
        "--set-latest",
      ], "a2a");
      // Sanity: previous a2a latest (v0.1.0) got preserved.
      const first = readFileSync(dataTsPath(dir, "a2a"), "utf8");
      expect(first).toContain(`"0.1.0": {`);

      // Now overwrite the a2a latest branch back to "main" so the "was pointing
      // to main" branch of the script fires on the next call.
      const overwrite = first.replace(
        /latest:\s*\{[^}]*label:\s*"v0\.2\.0 \(Latest\)"[^}]*branch:\s*"docs\/a2a\/0\.2\.0"/s,
        `latest: {\n    label: "v0.2.0 (Latest)",\n    isDefault: true,\n    branch: "main"`
      );
      writeFileSync(dataTsPath(dir, "a2a"), overwrite);

      const res = runScript(dir, [
        "--project", "a2a",
        "--version", "0.3.0",
        "--branch", "docs/a2a/0.3.0",
        "--set-latest",
      ], "a2a");
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("No previous latest to preserve (was pointing to main)");
      // No historical entry synthesized for "main".
      expect(res.dataTs).not.toContain(`"main":`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("update-version.js — --set-latest rewrites the drift test's latest-pair pin (docs#7880)", () => {
  // The sync-console-release-versions workflow commits only the version
  // config and shared.json, but the doc-drift test pins the config's
  // `latest` entry to a literal branch/banner pair — so before docs#7880
  // every --set-latest sync PR was permanently red on "Run unit tests"
  // until a human bumped the pin by hand (fired live on the 0.4.1 sync,
  // #7877). The pin must travel with the repoint, inside this script.

  test("rewrites the pin's escaped label and branch pair to the new pair, leaving the plain runbook assertions alone", () => {
    const dir = makeFixtureDir();
    try {
      mkdirSync(join(dir, "src", "__tests__"), { recursive: true });
      writeFileSync(driftTestPath(dir), fixtureDriftTestTs());

      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("Updated drift test's latest-pair pin label to v0.31.0");
      expect(res.stdout).toContain("Updated drift test's latest-pair pin branch to docs/0.31.0");

      const driftTest = readFileSync(driftTestPath(dir), "utf8");
      // The pin now names the NEW pair, regex-escaped the way the real
      // pin's literal is written.
      expect(driftTest).toContain(`v0\\.31\\.0 \\(Latest\\)`);
      expect(driftTest).toContain(`"docs\\/0\\.31\\.0"`);
      // The old pair is gone from the pin...
      expect(driftTest).not.toContain(`v0\\.30\\.0 \\(Latest\\)`);
      expect(driftTest).not.toContain(`"docs\\/0\\.30\\.0"`);
      // ...while the plain runbook assertion (deliberately historical
      // facts, unescaped) is untouched.
      expect(driftTest).toContain("`docs/0.30.0`");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a tree without the drift test file still exits 0, warning rather than failing the sync", () => {
    const dir = makeFixtureDir();
    try {
      // No src/__tests__/ fixture written at all.
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      // Warn-and-continue (console.warn lands on stderr, matching the
      // script's other regex arms): a missing pin must not fail the
      // sync; the drift test stays the gate.
      expect(res.stderr).toContain("skipping drift-test pin update");
      // The config repoint itself still happened.
      expect(res.dataTs).toContain(`label: "v0.31.0 (Latest)"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("is idempotent — a re-run against the already-repointed tree leaves the drift test byte-for-byte unchanged", () => {
    const dir = makeFixtureDir();
    try {
      mkdirSync(join(dir, "src", "__tests__"), { recursive: true });
      writeFileSync(driftTestPath(dir), fixtureDriftTestTs());

      const first = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(first.status).toBe(0);
      const afterFirst = readFileSync(driftTestPath(dir), "utf8");
      expect(afterFirst).toContain(`v0\\.31\\.0 \\(Latest\\)`);

      // Same invocation again: the previous latest is now 0.31.0 itself,
      // so the pin forms already match and nothing may move — otherwise
      // the daily sync opens a pin-churn PR.
      const second = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(second.status).toBe(0);
      expect(readFileSync(driftTestPath(dir), "utf8")).toBe(afterFirst);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("update-version.js — shared.json is kept in sync", () => {
  test("non-latest release adds a versions entry without changing latest or currentVersion", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      expect(res.sharedJson.versions.kubestellar["0.31.0"]).toEqual({
        label: "v0.31.0",
        branch: "docs/0.31.0",
        isDefault: false,
      });
      expect(res.sharedJson.versions.kubestellar.latest.label).toBe("v0.30.0 (Latest)");
      expect(res.sharedJson.projects.kubestellar.currentVersion).toBe("0.30.0");
      expect(typeof res.sharedJson.updatedAt).toBe("string");
      expect(res.sharedJson.updatedAt).not.toBe("2020-01-01T00:00:00.000Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--set-latest bumps latest, currentVersion, and editBaseUrls (for kubestellar only)", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      expect(res.sharedJson.versions.kubestellar.latest).toMatchObject({
        label: "v0.31.0 (Latest)",
        branch: "docs/0.31.0",
      });
      expect(res.sharedJson.projects.kubestellar.currentVersion).toBe("0.31.0");
      // Historical entry for the previous latest.
      expect(res.sharedJson.versions.kubestellar["0.30.0"]).toEqual({
        label: "v0.30.0",
        branch: "docs/0.30.0",
        isDefault: false,
      });
      // editBaseUrls.kubestellar was rewritten to point at the new frozen branch.
      expect(res.sharedJson.editBaseUrls.kubestellar).toBe(
        "https://github.com/kubestellar/docs/edit/docs/0.31.0/docs/content"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("re-running with versions already present leaves shared.json byte-for-byte unchanged", () => {
    const dir = makeFixtureDir();
    try {
      const sharedPath = join(dir, "public", "config", "shared.json");
      // The drift test's pin-rewrite arm (docs#7880) must obey the same
      // no-op stability rule: present, already re-pinned, still unchanged.
      mkdirSync(join(dir, "src", "__tests__"), { recursive: true });
      const driftPath = driftTestPath(dir);
      writeFileSync(driftPath, fixtureDriftTestTs());
      const first = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(first.status).toBe(0);
      const afterFirst = readFileSync(sharedPath, "utf8");
      const driftAfterFirst = readFileSync(driftPath, "utf8");
      expect(JSON.parse(afterFirst).updatedAt).not.toBe("2020-01-01T00:00:00.000Z");
      expect(driftAfterFirst).toContain(`v0\\.31\\.0 \\(Latest\\)`);

      // Same invocation again: nothing to add, so the generated timestamp must
      // not move either — otherwise the daily sync opens a timestamp-only PR.
      const second = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(second.status).toBe(0);
      expect(second.stdout).toContain("No changes needed for");
      expect(readFileSync(sharedPath, "utf8")).toBe(afterFirst);
      expect(readFileSync(driftPath, "utf8")).toBe(driftAfterFirst);

      // A different project whose latest already matches is also a no-op
      // (and does not touch kubestellar's pin).
      const third = runScript(dir, [
        "--project", "a2a",
        "--version", "0.1.0",
        "--branch", "docs/a2a/0.1.0",
        "--set-latest",
      ], "a2a");
      expect(third.status).toBe(0);
      expect(readFileSync(sharedPath, "utf8")).toBe(afterFirst);
      expect(readFileSync(driftPath, "utf8")).toBe(driftAfterFirst);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("re-running for an existing non-latest version without --set-latest leaves shared.json unchanged", () => {
    const dir = makeFixtureDir();
    try {
      const sharedPath = join(dir, "public", "config", "shared.json");

      // kubestellar: 0.29.0 already has a historical entry in the fixture. The
      // first run still rewrites editBaseUrls.kubestellar to the 0.29.0 branch
      // (existing behaviour), so it is a real change and must be stamped.
      const first = runScript(dir, ["--project", "kubestellar", "--version", "0.29.0", "--branch", "docs/0.29.0"]);
      expect(first.status).toBe(0);
      expect(first.stdout).not.toContain("Added version entry for 0.29.0");
      expect(first.stdout).toContain("Updated editBaseUrls.kubestellar to https://github.com/kubestellar/docs/edit/docs/0.29.0/docs/content");
      const afterFirst = readFileSync(sharedPath, "utf8");
      expect(JSON.parse(afterFirst).updatedAt).not.toBe("2020-01-01T00:00:00.000Z");
      expect(JSON.parse(afterFirst).versions.kubestellar.latest.label).toBe("v0.30.0 (Latest)");

      // Same non-latest invocation again: entry present, editBaseUrls already
      // points at the branch, no --set-latest — nothing may move, including updatedAt.
      const second = runScript(dir, ["--project", "kubestellar", "--version", "0.29.0", "--branch", "docs/0.29.0"]);
      expect(second.status).toBe(0);
      expect(second.stdout).toContain("No changes needed for");
      expect(second.stdout).not.toContain("Updated editBaseUrls.kubestellar");
      expect(readFileSync(sharedPath, "utf8")).toBe(afterFirst);

      // a2a has no editBaseUrls, so the no-op path is reached purely through the
      // "version entry already exists" branch: add 0.0.9 once, then re-run.
      const third = runScript(dir, ["--project", "a2a", "--version", "0.0.9", "--branch", "docs/a2a/0.0.9"], "a2a");
      expect(third.status).toBe(0);
      expect(third.stdout).toContain("Added version entry for 0.0.9");
      const afterThird = readFileSync(sharedPath, "utf8");
      expect(afterThird).not.toBe(afterFirst);
      expect(JSON.parse(afterThird).versions.a2a["0.0.9"]).toEqual({ label: "v0.0.9", branch: "docs/a2a/0.0.9", isDefault: false });
      expect(JSON.parse(afterThird).versions.a2a.latest.label).toBe("v0.1.0 (Latest)");

      const fourth = runScript(dir, ["--project", "a2a", "--version", "0.0.9", "--branch", "docs/a2a/0.0.9"], "a2a");
      expect(fourth.status).toBe(0);
      expect(fourth.stdout).toContain("No changes needed for");
      expect(readFileSync(sharedPath, "utf8")).toBe(afterThird);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--set-latest for a non-kubestellar project does NOT rewrite editBaseUrls.kubestellar", () => {
    const dir = makeFixtureDir();
    try {
      const before = JSON.parse(
        readFileSync(join(dir, "public", "config", "shared.json"), "utf8")
      ).editBaseUrls.kubestellar;
      const res = runScript(dir, [
        "--project", "a2a",
        "--version", "0.2.0",
        "--branch", "docs/a2a/0.2.0",
        "--set-latest",
      ], "a2a");
      expect(res.status).toBe(0);
      expect(res.sharedJson.editBaseUrls.kubestellar).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("update-version.js — shared.json emits the canonical key order (docs#7776)", () => {
  // The sync-console-release-versions workflow calls only update-version.js,
  // never the canonical generator, then commits src/config/versions/** (which
  // triggers vitest.yml) — so the shared.json this script writes must already
  // match generate-shared-config.ts's output, key order included. Before this
  // fix, new keys landed at the map's end while the TS source (and therefore
  // the canonical render) orders them after `main`: the sync PR went red on
  // the drift gate with content matching and only key order differing.

  test("non-latest addition lands the new version key in TS-source position, not at map end", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      // Canonical order from the fixture TS table after the TS edit: the new
      // version is inserted right after `main` (the TS edit's insertion
      // point), so the canonical sequence is latest, main, 0.31.0, 0.29.0.
      expect(Object.keys(res.sharedJson.versions.kubestellar)).toEqual([
        "latest",
        "main",
        "0.31.0",
        "0.29.0",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--set-latest preserves the demoted latest in TS-source position, not at map end", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      // The demoted previous latest (0.30.0) is inserted after main in the
      // TS table; the shared.json map must follow, not append.
      expect(Object.keys(res.sharedJson.versions.kubestellar)).toEqual([
        "latest",
        "main",
        "0.30.0",
        "0.29.0",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a hand-maintained shared.json key absent from the TS table keeps its position after the TS-ordered keys", () => {
    const dir = makeFixtureDir();
    try {
      // A key that exists only in shared.json (the generator's merge would
      // preserve it; the reorder must not drop or relocate it ahead of the
      // TS-ordered keys).
      const sharedPath = join(dir, "public", "config", "shared.json");
      const shared = JSON.parse(readFileSync(sharedPath, "utf8"));
      shared.versions.kubestellar["0.28.0"] = {
        label: "v0.28.0",
        branch: "docs/0.28.0",
        isDefault: false,
      };
      writeFileSync(sharedPath, JSON.stringify(shared, null, 2) + "\n");

      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      expect(Object.keys(res.sharedJson.versions.kubestellar)).toEqual([
        "latest",
        "main",
        "0.31.0",
        "0.29.0",
        // Extra-TS keys keep their relative order after the canonical keys.
        "0.28.0",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the written shared.json matches the canonical generator's render for the same TS state", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);

      // The canonical order is the TS table's key order (the input the
      // generator reads): mirror the drift gate's assertion by extracting
      // the post-run dataTs keys and requiring the shared.json map to
      // carry them in the same sequence.
      const dataTs = res.dataTs;
      const keyRe = /^ {2}(["](?:[^"\\]|\\.)+["]|['](?:[^'\\]|\\.)+[']|[A-Za-z0-9_-]+):\s*\{/gm;
      const bodyMatch = dataTs.match(
        /(?:export\s+)?const KUBESTELLAR_VERSIONS[^=]*=\s*\{/
      );
      if (!bodyMatch || bodyMatch.index === undefined) {
        throw new Error("fixture dataTs lost its version table");
      }
      const bodyStart = bodyMatch.index + bodyMatch[0].length;
      let i = bodyStart, depth = 1;
      while (depth > 0 && i < dataTs.length) {
        if (dataTs[i] === "{") depth++;
        else if (dataTs[i] === "}") depth--;
        i++;
      }
      const body = dataTs.slice(bodyStart, i - 1);
      const tsKeys: string[] = [];
      let k: RegExpExecArray | null;
      while ((k = keyRe.exec(body)) !== null) tsKeys.push(k[1].replace(/^["']|["']$/g, ""));
      expect(Object.keys(res.sharedJson.versions.kubestellar)).toEqual(tsKeys);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("update-version.js — regex-metacharacter safety", () => {
  test("a version containing regex metacharacters ('0.30.0.*') is escaped, not injected", () => {
    const dir = makeFixtureDir();
    try {
      // The dangerous input. If escapeRegex is broken, `versionEntryRegex`
      // would match "0.30.0" (which exists as latest label 'v0.30.0 (Latest)'
      // — but not as a "\"0.30.0\":" key, so we specifically test that the
      // metacharacter version STILL gets added because it wasn't confused
      // with an existing key.
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.30.0.*",
        "--branch", "docs/malicious",
      ]);
      expect(res.status).toBe(0);
      // The literal key, safely quoted, appears.
      expect(res.dataTs).toContain(`"0.30.0.*": {`);
      // No wholesale corruption of the existing 0.29.0 entry.
      expect(res.dataTs).toContain(`"0.29.0": {`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The pruned diverged console versions (docs#8314): the sync's own
 * refusal not to re-add them. The daily sync's historical loop calls
 * this script once per still-released console version, and the seven
 * pruned versions remain released, so without this arm the first run
 * after the prune re-adds all seven entries — the review finding on
 * the prune PR (#8315). The blocklist is pinned against the picker
 * config by src/__tests__/version-picker-diverged-branch-drift.test.ts;
 * these cases pin the runner's BEHAVIOR (the list member moves only in
 * a change that also states why the branch is safe to serve again).
 */
describe("update-version.js — pruned diverged console versions are not re-added (docs#8314)", () => {
  // A console-shaped fixture: the prune guard is console-only, so the
  // project must be console and its data file console.ts, with a
  // non-pruned latest the refusal must leave untouched.
  function makeConsoleFixtureDir(): string {
    const dir = makeFixtureDir();
    writeFileSync(
      dataTsPath(dir, "console"),
      `import type { VersionInfo } from "../types"

export const CONSOLE_VERSIONS: Record<string, VersionInfo> = {
  latest: {
    label: "v0.4.3 (Latest)",
    branch: "docs/console/0.4.3",
    isDefault: true,
  },
  main: {
    label: "main (dev)",
    branch: "main",
    isDefault: false,
  },
  "0.3.26": {
    label: "v0.3.26",
    branch: "docs/console/0.3.26",
    isDefault: false,
  },
}
`
    );
    const shared = JSON.parse(readFileSync(join(dir, "public", "config", "shared.json"), "utf8"));
    shared.versions.console = {
      latest: { label: "v0.4.3 (Latest)", branch: "docs/console/0.4.3", isDefault: true },
      main: { label: "main (dev)", branch: "main", isDefault: false },
      "0.3.26": { label: "v0.3.26", branch: "docs/console/0.3.26", isDefault: false },
    };
    writeFileSync(
      join(dir, "public", "config", "shared.json"),
      JSON.stringify(shared, null, 2) + "\n"
    );
    return dir;
  }

  test("a pruned version is refused on both surfaces: warned, not added to the TS table or shared.json, exit 0", () => {
    const dir = makeConsoleFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "console",
        "--version", "0.3.19",
        "--branch", "docs/console/0.3.19",
      ], "console");
      // Warn-and-continue, never a failed sync: the run keeps every
      // other version in the same invocation.
      expect(res.status).toBe(0);
      expect(res.stderr).toContain(
        "pruned diverged console branches (docs#8314)"
      );
      expect(res.dataTs).not.toContain(`"0.3.19": {`);
      expect(res.sharedJson.versions.console).not.toHaveProperty("0.3.19");
      // The refusal leaves the rest of the table untouched.
      expect(res.dataTs).toContain(`"0.3.26": {`);
      expect(res.dataTs).toContain(`v0.4.3 (Latest)`);
      // The record reports the refusal as warnings, status=partial.
      expect(res.stdout).toMatch(/"status":"partial"/);
      expect(res.stdout).toMatch(/"warnings":2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("every member of the pruned set is refused (the whole seven, on both surfaces)", () => {
    const dir = makeConsoleFixtureDir();
    try {
      for (const v of ["0.1.0", "0.3.6", "0.3.19", "0.3.20", "0.3.23", "0.3.24", "0.3.25"]) {
        const res = runScript(dir, [
          "--project", "console",
          "--version", v,
          "--branch", `docs/console/${v}`,
        ], "console");
        expect(res.status, `v${v} run must exit 0`).toBe(0);
        expect(res.dataTs, `v${v} must not enter the TS table`).not.toContain(`"${v}": {`);
        expect(
          res.sharedJson.versions.console,
          `v${v} must not enter shared.json`
        ).not.toHaveProperty(v);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the refusal is console-scoped: a non-pruned console version is still added normally", () => {
    const dir = makeConsoleFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "console",
        "--version", "0.4.4",
        "--branch", "docs/console/0.4.4",
      ], "console");
      expect(res.status).toBe(0);
      expect(res.dataTs).toContain(`"0.4.4": {`);
      expect(res.sharedJson.versions.console).toHaveProperty("0.4.4");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the refusal is version-scoped, not project-wide: kubestellar 0.3.19 would still be added", () => {
    const dir = makeConsoleFixtureDir();
    try {
      // The guard keys on (project, version) — a kubestellar release
      // that happens to share a version string with a pruned console
      // branch must not be caught by the console prune.
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.3.19",
        "--branch", "docs/0.3.19",
      ]);
      expect(res.status).toBe(0);
      expect(res.dataTs).toContain(`"0.3.19": {`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--set-latest away from a pruned outgoing latest does not preserve its historical entry", () => {
    const dir = makeConsoleFixtureDir();
    try {
      // Point latest at a pruned version first (by hand, the state a
      // hypothetical rollback would leave), then repoint: the arm that
      // preserves the outgoing latest as a historical entry must
      // refuse it for a pruned version, on both surfaces.
      const dataTs = readFileSync(dataTsPath(dir, "console"), "utf8");
      writeFileSync(
        dataTsPath(dir, "console"),
        dataTs
          .replace('label: "v0.4.3 (Latest)"', 'label: "v0.3.25 (Latest)"')
          .replace('branch: "docs/console/0.4.3"', 'branch: "docs/console/0.3.25"')
      );
      const shared = JSON.parse(readFileSync(join(dir, "public", "config", "shared.json"), "utf8"));
      shared.versions.console.latest = {
        label: "v0.3.25 (Latest)",
        branch: "docs/console/0.3.25",
        isDefault: true,
      };
      writeFileSync(
        join(dir, "public", "config", "shared.json"),
        JSON.stringify(shared, null, 2) + "\n"
      );
      const res = runScript(dir, [
        "--project", "console",
        "--version", "0.4.4",
        "--branch", "docs/console/0.4.4",
        "--set-latest",
      ], "console");
      expect(res.status).toBe(0);
      // The repoint happened...
      expect(res.dataTs).toContain(`label: "v0.4.4 (Latest)"`);
      expect(res.dataTs).toContain(`branch: "docs/console/0.4.4"`);
      expect(res.sharedJson.versions.console.latest.label).toBe("v0.4.4 (Latest)");
      // ...but the outgoing pruned latest was NOT preserved as a
      // historical entry on either surface.
      expect(res.dataTs).not.toMatch(/"0\.3\.25":\s*\{/);
      expect(res.sharedJson.versions.console).not.toHaveProperty("0.3.25");
      // And the refusal is visible in the warnings (console.warn goes
      // to stderr; the record's warnings leg carries it on stdout).
      expect(res.stderr).toMatch(/previous latest v0\.3\.25 is one of the pruned diverged console branches/);
      expect(res.stdout).toMatch(/"warnings":[1-9]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


/**
 * CI-observability record (UPDATE_VERSION_SUMMARY): the runner emits one
 * bounded JSON line on stdout on every exit path — validation failures,
 * successful updates, and idempotent no-ops — plus the step-summary
 * table when $GITHUB_STEP_SUMMARY is set. The builders are unit-tested
 * separately (scripts/lib/update-version-summary.test.mjs); these
 * subprocess cases pin the runner's wiring: the line appears, it parses,
 * its legs match what the run actually did, and a step-summary path
 * failure never changes the exit code.
 */
describe("update-version.js — UPDATE_VERSION_SUMMARY record", () => {
  test("a successful non-latest addition emits status=updated with the two rewritten surfaces", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      const line = res.stdout
        .split("\n")
        .find((l) => l.startsWith("UPDATE_VERSION_SUMMARY "));
      expect(line).toBeDefined();
      const record = JSON.parse(line!.slice("UPDATE_VERSION_SUMMARY ".length));
      expect(record).toEqual({
        event: "update_version_summary",
        success: true,
        status: "updated",
        data_changed: 1,
        lookup_changed: 0,
        shared_changed: 1,
        drift_pin_changed: 0,
        warnings: 0,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an idempotent re-run emits status=noop with all surfaces at zero", () => {
    const dir = makeFixtureDir();
    try {
      runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
      ]);
      expect(res.status).toBe(0);
      const line = res.stdout
        .split("\n")
        .find((l) => l.startsWith("UPDATE_VERSION_SUMMARY "));
      expect(line).toBeDefined();
      const record = JSON.parse(line!.slice("UPDATE_VERSION_SUMMARY ".length));
      expect(record.status).toBe("noop");
      expect(record.data_changed).toBe(0);
      expect(record.lookup_changed).toBe(0);
      expect(record.shared_changed).toBe(0);
      expect(record.warnings).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a usage-validation exit still emits the record (all-zero legs, exit 1 unchanged)", () => {
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, []);
      expect(res.status).toBe(1);
      const line = res.stdout
        .split("\n")
        .find((l) => l.startsWith("UPDATE_VERSION_SUMMARY "));
      expect(line).toBeDefined();
      const record = JSON.parse(line!.slice("UPDATE_VERSION_SUMMARY ".length));
      expect(record.status).toBe("noop");
      expect(record.success).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the --set-latest pin-arm miss emits status=partial with the warning count (the 2026-12-13 live shape)", () => {
    // No src/__tests__ fixture written: the --set-latest run repoints
    // every config surface while the pin arm warns that the drift test
    // file is missing — the same warned-and-updated shape the live
    // kubestellar-mcp v0.9.27 run carried (run 49070716842) when the pin
    // was console-scoped and held no v0.9.26 pair to rewrite. The
    // existing suite pins that this warns rather than fails; this case
    // pins that the record says partial instead of updated.
    const dir = makeFixtureDir();
    try {
      const res = runScript(dir, [
        "--project", "kubestellar",
        "--version", "0.31.0",
        "--branch", "docs/0.31.0",
        "--set-latest",
      ]);
      expect(res.status).toBe(0);
      expect(res.stderr).toContain("skipping drift-test pin update");
      const line = res.stdout
        .split("\n")
        .find((l) => l.startsWith("UPDATE_VERSION_SUMMARY "));
      expect(line).toBeDefined();
      const record = JSON.parse(line!.slice("UPDATE_VERSION_SUMMARY ".length));
      // Surfaces rewritten AND a warn-and-continue arm fired: partial.
      expect(record.status).toBe("partial");
      expect(record.warnings).toBeGreaterThanOrEqual(1);
      expect(record.data_changed).toBe(1);
      expect(record.lookup_changed).toBe(1);
      expect(record.shared_changed).toBe(1);
      // The record reports; it never changes the outcome.
      expect(record.success).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a step-summary path under GITHUB_STEP_SUMMARY receives the appended table", () => {
    const dir = makeFixtureDir();
    try {
      const summaryPath = join(dir, "step-summary.md");
      writeFileSync(summaryPath, "existing content\n");
      const res = spawnSync(
        process.execPath,
        [
          join(dir, "scripts", "update-version.js"),
          "--project", "kubestellar",
          "--version", "0.31.0",
          "--branch", "docs/0.31.0",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
        }
      );
      expect(res.status).toBe(0);
      const md = readFileSync(summaryPath, "utf8");
      expect(md).toContain("existing content\n");
      expect(md).toContain("### Version Config Update");
      expect(md).toContain("| ✏️ | — | ✏️ | — | 0 |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unwritable step-summary path does not fail the run (append-only is observability, never a gate)", () => {
    const dir = makeFixtureDir();
    try {
      const res = spawnSync(
        process.execPath,
        [
          join(dir, "scripts", "update-version.js"),
          "--project", "kubestellar",
          "--version", "0.31.0",
          "--branch", "docs/0.31.0",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, "no", "such", "dir", "s.md") },
        }
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("UPDATE_VERSION_SUMMARY ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
