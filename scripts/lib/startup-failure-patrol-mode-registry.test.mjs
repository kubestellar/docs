/**
 * The mode-registry derivation gate for the docs-side startup-failure
 * patrol (issue #8025, the port of the accepted console-marketplace
 * #1379 ruling whose Option A landed there as merged PR #1383; the
 * kb and tap siblings landed theirs as console-kb#4260 and
 * homebrew-tap#1044 — this file is the docs instance, the family's
 * last).
 *
 * `scripts/startup-failure-patrol.mjs`'s dispatch is its public
 * contract (`node scripts/startup-failure-patrol.mjs <mode>`), so
 * every new detector lands as one more `case` arm in the 1977-line
 * dispatch file plus one more name in the unknown-mode error string
 * plus one more invocation section in the 4862-line suite — three
 * lockstep sites per landing, none derived from the others.
 *
 * The gap this closes, verified at main e7e34ad: the suite's only
 * unknown-mode test (scripts/lib/startup-failure-patrol.test.mjs,
 * "unknown mode exits 1") passes 'nonsense' and greps
 * `unknown mode 'nonsense'` without asserting a single mode name, so
 * a 12th `case` arm that forgets its error-string name passes every
 * existing test: dispatchable and invisible. The arm set and the
 * error string agree today (11 and 11, set equality verified), but
 * nothing holds that agreement in either direction.
 *
 * This suite derives the arm set from the script's own text and
 * holds the other two lockstep sites to it in BOTH directions (the
 * #1383 / #4260 shape): a mode missing from the error string fails
 * here, a name with no case arm fails here, and a mode the suite
 * corpus never invokes fails here. The next mode landing costs one
 * arm, one name, one suite section — and this gate fails the PR if
 * any of the three is missed.
 *
 * Pure filesystem reads: no network, no GitHub API calls, no
 * workflow changes.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, "..", "startup-failure-patrol.mjs");
const MAIN_SUITE = join(__dirname, "startup-failure-patrol.test.mjs");
const STEP_SUMMARY_SUITE = join(
  __dirname,
  "startup-failure-patrol-step-summary.test.mjs"
);

const script = readFileSync(SCRIPT, "utf8");
// The suite corpus after the step-summary extraction: the main
// in-process/CLI suite plus the step-summary variant suite spawned
// off it. A mode exercised by either counts as covered.
const suiteCorpus =
  readFileSync(MAIN_SUITE, "utf8") + readFileSync(STEP_SUMMARY_SUITE, "utf8");

/**
 * Derivation 1: the arm set from the dispatch block.
 *
 * `export function main(mode, ...)`'s `switch (mode)` block; the mode
 * arms are exactly the four-space-indented `case 'name': {` lines
 * inside it (the same indentation the kb #4260 gate keys on — this
 * file's dispatch sits at four spaces under `export function main`).
 * Nested vocabularies inside mode bodies (the status/action word
 * sets) are data arrays and regex literals, not `case` statements, so
 * they cannot satisfy the arm match.
 */
function modeArms() {
  const dispatch = script.split(/^export function main\(/m, 2)[1] ?? "";
  const arms = [];
  for (const line of dispatch.split("\n")) {
    const match = line.match(/^ {4}case '([a-z0-9-]+)': \{$/);
    if (match) arms.push(match[1]);
  }
  return arms;
}

/**
 * Derivation 2: the name list from the unknown-mode error string.
 *
 * The default arm's message:
 * `unknown mode '${mode}' (expected a|b|c)`. The parenthesized list
 * is the second lockstep site; nothing but this gate compares it to
 * the arms.
 */
function errorStringModes() {
  // The template literal's ${mode} interpolation is matched loosely
  // (any two characters between the quotes) so the regex stays
  // readable while still anchoring on the message's own shape (the
  // #4260 form).
  const match = script.match(
    /unknown mode '..mode.' \(expected ([a-z0-9|-]+)\)/
  );
  return match ? match[1].split("|") : [];
}

/**
 * Derivation 3: per-mode invocation coverage in the suite corpus.
 *
 * The third lockstep site: every mode must be exercised by at least
 * one CLI invocation. The docs suite spawns the CLI in three shapes
 * (the kb gate's single `main('<mode>'` in-process shape does not
 * appear here): the runCli helper's argument array `["<mode>"]`, the
 * direct spawnSync form `[CLI, "<mode>"]`, and the liveness helper's
 * `runLivenessCliWithMode("<mode>"` wrapper. The character class
 * after each closing quote keeps a mode name that prefixes another
 * from satisfying its neighbor's pin.
 */
function suiteInvokes(mode) {
  const esc = mode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    new RegExp(`\\["${esc}"\\]`).test(suiteCorpus) ||
    new RegExp(`\\[CLI, "${esc}"\\]`).test(suiteCorpus) ||
    new RegExp(`runLivenessCliWithMode\\("${esc}"`).test(suiteCorpus)
  );
}

describe("startup-failure-patrol.mjs mode registry (issue #8025)", () => {
  it("the derivations found the dispatch, the error string and the arms", () => {
    // The regex-rot guard: if the script's dispatch shape changes, these
    // assertions fail loudly here first instead of every pin below
    // quietly vacuously passing on an empty set — the empty-derivation
    // shape that reads as a green gate over nothing.
    const arms = modeArms();
    expect(
      arms.length,
      "the case-arm derivation found no arms: the dispatch block moved or its indentation changed - update modeArms() in the same change"
    ).toBeGreaterThan(0);
    expect(
      new Set(arms).size,
      "the dispatch block has duplicate mode arms"
    ).toBe(arms.length);
    const names = errorStringModes();
    expect(
      names.length,
      "the unknown-mode error string's (expected ...) name list was not found - update errorStringModes() in the same change"
    ).toBeGreaterThan(0);
    expect(
      new Set(names).size,
      "the unknown-mode error string lists a mode name twice"
    ).toBe(names.length);
  });

  it("every case arm is named in the unknown-mode error string", () => {
    // Lockstep site 2, forward direction: a new mode is dispatchable
    // but its name is absent from the message a caller sees on a
    // typo — the gap the suite's zero-name-assertion unknown-mode
    // test cannot catch.
    const arms = modeArms();
    const names = errorStringModes();
    const missing = arms.filter(arm => !names.includes(arm));
    expect(
      missing,
      `case arm(s) missing from the unknown-mode error string: ${missing.join(", ")} - a new mode is dispatchable but its name is absent from the message a caller sees on a typo (the #1379 class)`
    ).toEqual([]);
  });

  it("every error-string name is a real case arm", () => {
    // Lockstep site 2, reverse direction: a removed or renamed mode
    // left a dead name in the message.
    const arms = modeArms();
    const stale = errorStringModes().filter(name => !arms.includes(name));
    expect(
      stale,
      `the unknown-mode error string names mode(s) with no case arm: ${stale.join(", ")} - a removed or renamed mode left a dead name in the message (the mirror direction of the #1379 class)`
    ).toEqual([]);
  });

  it("every case arm is invoked by the suite corpus", () => {
    // Lockstep site 3: a mode that lands without its suite section is
    // dispatchable and untested. The corpus is both suite files (the
    // step-summary suite spawns the CLI too), and the three
    // invocation shapes are the ones this repository's helpers
    // actually use.
    const unexercised = modeArms().filter(mode => !suiteInvokes(mode));
    expect(
      unexercised,
      `mode(s) never invoked by startup-failure-patrol.test.mjs or startup-failure-patrol-step-summary.test.mjs in any of the three invocation shapes (runCli argument array, spawnSync [CLI, mode], runLivenessCliWithMode): ${unexercised.join(", ")} - a mode that lands without its suite section is dispatchable and untested (the third lockstep site of the #1379 class)`
    ).toEqual([]);
  });
});
