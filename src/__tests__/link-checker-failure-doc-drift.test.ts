/**
 * Documentation-drift invariants for
 * runbooks/link-checker-failure-monitoring.md and the runbooks/README.md
 * index row pointing at it.
 *
 * The runbook records the nightly Link Checker's silent-failure surface.
 * The #7738 edit 1 landed: both gh-aw sources now carry
 * `report-failure-as-issue: true` (the gh-aw failure issue fires when the
 * agent ran and reported failure), while the workflow still has no
 * `if: failure()` step of its own (the activation-class half, edit 2,
 * stays open). Without a guard, any of these claims can rot silently and
 * the runbook goes back to misstating the signal surface:
 *
 *   1. The workflow sources really do enable failure-as-issue today
 *      (`report-failure-as-issue: true` in link-checker.md and
 *      typo-checker.md, and still no `if: failure()` step in the compiled
 *      lock). If someone regresses the flag to false, this test forces
 *      the runbook's "Known gap" framing to flip back in the same change;
 *      the runbook must not keep describing as landed what regressed.
 *      The lock mirror must also be compiler-faithful in its derived
 *      env: GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS is 168 when the
 *      flag is true (the compiler zeroes it only for flag false), the
 *      pair that makes the runbook's bounded-noise claim true at
 *      runtime (0 disables the gh-aw-expires stamp, so the daily
 *      maintenance job would never close the filed issues).
 *      The pre-landing log-quote guard is whitespace-normalized so it
 *      cannot pass vacuously on a line-wrapped quote again.
 *   2. The measured failure claims (November 2026: 29 of 30 runs
 *      failed; the 2026-07-30..2026-09-14 unregistered window opened by
 *      PR #6468 and closed by PR #6956) stay anchored to the issues and
 *      PRs that document them, so a future edit cannot soften the
 *      numbers without also removing their citations.
 *   3. The runbook's guidance names the two file-level triage entry
 *      points a reader needs (the offline lock-drift script and the
 *      agent artifact's failureCause field), and the README index row
 *      exists and states the same headline fact (failures file no
 *      issue), so the index cannot drift into advertising a runbook
 *      whose subject changed.
 *   4. While the outage record describes the engine-side outage as
 *      open, its dated writing is fresh: the "**2026-12-NN writing**"
 *      the record hangs its counts on is within RECORD_FRESHNESS_DAYS
 *      of the test clock. This is the one arm that is NOT a
 *      filesystem-identity pin - it compares the record against the
 *      wall clock, because the event that makes the record stale
 *      (another engine-side red night) produces no repository event
 *      this suite could ever be triggered by. When the outage closes,
 *      the closed-shape arm (the last-green boundary moving forward)
 *      takes over and this arm is satisfied by the closing change
 *      itself.
 *
 * All other claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift test pattern
 * this repository already uses (netlify-freshness-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const LINK_MD = join(REPO_ROOT, ".github", "workflows", "link-checker.md");
const TYPO_MD = join(REPO_ROOT, ".github", "workflows", "typo-checker.md");
const LOCK = join(REPO_ROOT, ".github", "workflows", "link-checker.lock.yml");
const TYPO_LOCK = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "typo-checker.lock.yml"
);
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "link-checker-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

/**
 * Whitespace-normalized text: the runbook is hard-wrapped at ~72
 * columns, so a phrase broken across a line break does not match a
 * plain substring test. The negative guards below must match the
 * phrase the runbook actually carries regardless of where prettier
 * wraps it - the not.toContain("skipping failure issue creation")
 * guard once passed only because the historical log quote it existed
 * to catch was wrapped mid-phrase, giving false assurance that the
 * pre-landing framing was gone (review on #8239). Every plain-text
 * containment assertion in this suite that names a runbook phrase
 * the wrapping could split uses this instead of raw text.
 */
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}

/**
 * The record-freshness bound (issue #8236): while the outage record
 * still describes the engine-side outage as open, its dated writing
 * may lag the wall clock by at most this many days. Not a deadline on
 * the engine - a staleness bound on the record (see the runbook's
 * "Keeping the outage record current" section for why three days and
 * not one: the counts move daily, but the contract must not demand a
 * record edit on every single red night).
 */
const RECORD_FRESHNESS_DAYS = 3;

/**
 * All dated writings carried by a text slice, in order. The outage
 * record states its writing date more than once and in two shapes:
 * the bolded "**2026-12-26 writing**" that opens the night-count
 * sentence, and the unbolded "the same 2026-12-26 writing" that ties
 * the stale-coverage paragraph to it. Both shapes are extracted,
 * because a record that updates one and forgets the other is
 * exactly the half-moved state the freshness arm exists to refuse.
 */
function extractWritingDates(text: string): string[] {
  const bolded = [...text.matchAll(/\*\*(\d{4}-\d{2}-\d{2}) writing\*\*/g)].map(
    m => m[1]
  );
  const tied = [...text.matchAll(/the same (\d{4}-\d{2}-\d{2}) writing/g)].map(
    m => m[1]
  );
  return [...bolded, ...tied];
}

/** UTC calendar-day index of a date (the record's dates are UTC). */
function utcDayIndex(d: Date): number {
  return Math.floor(d.getTime() / 86_400_000);
}

/**
 * Calendar-day age of a dated writing at `now`, in UTC days. Zero on
 * the writing's own day; negative for a future-dated writing (which
 * the freshness arm rejects separately).
 */
function writingAgeDays(writing: Date, now: Date): number {
  return utcDayIndex(now) - utcDayIndex(writing);
}

/** The outage record slice: from the Dec-19-onward bullet to the next
 * top-level heading (the continuation-contract subsection sits inside
 * this slice, so its own dated-writing template is covered too). */
function outageSection(text: string): string {
  const start = text.indexOf("2026-12-19 onward");
  expect(start).toBeGreaterThan(-1);
  const end = text.indexOf("\n## ", start);
  return text.slice(start, end === -1 ? undefined : end);
}

describe("link-checker-failure-monitoring runbook drift", () => {
  const linkMd = read(LINK_MD);
  const typoMd = read(TYPO_MD);
  const lock = read(LOCK);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflows it documents", () => {
    expect(linkMd).toContain("Link Checker");
    expect(lock).toContain('name: "Link Checker"');
  });

  it("runbook's failure-signal state matches the workflow sources (report-failure-as-issue true since #7738 landed)", () => {
    // Claim 1, post-landing direction: both gh-aw sources now enable the
    // gh-aw failure issue (the #7738 edit 1), so a regression back to
    // false fails here and the runbook's "Known gap" section must not
    // regain the pre-landing framing. The activation-class gap (no
    // if: failure() step) is what the closing section still records.
    expect(linkMd).toContain("report-failure-as-issue: true");
    expect(typoMd).toContain("report-failure-as-issue: true");
    // Claim 1c, post-landing direction for edit 2: the self-alert step
    // landed 2026-12-29 in the compiled lock as the conclusion job's
    // `Create issue on link-checker failure` step. A removal of that
    // step (or of the job-condition widening that lets it fire on the
    // activation class) fails here and the runbook's "Known gap"
    // section must not regain the pre-landing "still open" framing.
    expect(lock).toMatch(/name: Create issue on link-checker failure/);
    expect(lock).toMatch(
      /if: failure\(\) \|\| needs\.activation\.result == 'failure'/
    );
    expect(lock).toMatch(
      /needs\.activation\.result == 'failure' \|\| needs\.activation\.outputs\.lockdown_check_failed/
    );
    expect(lock).toContain("label:link-checker-failure");
    // The step must live in the conclusion job, not a job whose own
    // condition excludes activation failures (the safe_outputs job's
    // `if: ... needs.agent.result != 'skipped'` would skip exactly the
    // class this step exists to catch).
    const conclusionStart = lock.indexOf("  conclusion:");
    const safeOutputsStart = lock.indexOf("  safe_outputs:");
    const stepIdx = lock.indexOf("name: Create issue on link-checker failure");
    expect(conclusionStart).toBeGreaterThan(-1);
    expect(safeOutputsStart).toBeGreaterThan(conclusionStart);
    expect(stepIdx).toBeGreaterThan(conclusionStart);
    expect(stepIdx).toBeLessThan(safeOutputsStart);
    // And the runbook must be the one saying so.
    expect(runbook).toContain("report-failure-as-issue: true");
    // Wrapping-insensitive: the guard once passed vacuously because the
    // historical log quote it names was wrapped mid-phrase across
    // lines; normalizing whitespace makes the guard test the framing
    // it actually names, in any reflow prettier produces.
    expect(unwrapped(runbook)).not.toContain("skipping failure issue creation");
    // Claim 1b, the lock mirror is compiler-faithful: the gh-aw
    // compiler derives GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS from
    // the same flag (zeroed only when the flag is false; 168
    // otherwise - the value all four sibling locks compiled with the
    // flag true carry). A flag=true/expires=0 pair is a state
    // `gh aw compile` cannot produce, and at runtime it disables the
    // `gh-aw-expires` stamp (the handler guards the expiration node
    // on expiresHours > 0), so the issues would never auto-close and
    // the runbook's bounded-noise claim would be false. The
    // check-aw-lock-drift gate cannot catch this class - it verifies
    // only the .md frontmatter/body hashes, and the env line is lock
    // body - so this arm is the only guard on the pairing.
    expect(lock).toContain('GH_AW_FAILURE_REPORT_AS_ISSUE: "true"');
    expect(lock).toContain('GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS: "168"');
    expect(lock).not.toContain('GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS: "0"');
    // The typo-checker's compiled lock mirrors the same pair (its own
    // conclusion job), pinned by the same compiler-faithfulness rule.
    const typoLock = read(TYPO_LOCK);
    expect(typoLock).toContain('GH_AW_FAILURE_REPORT_AS_ISSUE: "true"');
    expect(typoLock).toContain(
      'GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS: "168"'
    );
    expect(typoLock).not.toContain(
      'GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS: "0"'
    );
  });

  it("runbook's measured-failure claims keep their issue/PR citations and numbers", () => {
    // Claim 2: the blackout record stays anchored. November 2026 is
    // 29 failed runs of 30; the unregistered window is PR #6468
    // (deletion) through PR #6956 (recompile). If any number is
    // re-measured, the citation moves with it.
    expect(runbook).toContain("29 failures out of 30");
    expect(runbook).toContain("#6468");
    expect(runbook).toContain("#6956");
    expect(runbook).toContain("2026-07-30");
    expect(runbook).toContain("2026-09-14");
    // The single November success is named by its run id.
    expect(runbook).toContain("43166733363");
    // The Dec 5 report_incomplete instance cites its tracker.
    expect(runbook).toContain("#7728");
    expect(runbook).toContain("#7729");
    // The gap itself has its own tracker, cited from both the runbook
    // and the README row.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7738"
    );
  });

  it("runbook's December record carries the post-#7867 calendar, not the frozen Dec-5 writing", () => {
    // Claim 2c: the record section's closing summary is a measured
    // calendar claim, and it froze once already - "The December 1-4
    // successes are the only consecutive green streak since
    // mid-October" stayed current in this file for fourteen days
    // after #7867 (Dec 9) opened a ten-night streak, because nothing
    // pinned the summary to the events it summarizes. The summary now
    // dates its own writing and names the three post-writing windows
    // (the Dec 5-8 permission-denial nights, the Dec 9-18 green
    // streak, the Dec 19 quota failure); these anchors fire in the
    // same change as the next calendar update instead of a fortnight
    // later.
    expect(runbook).toContain("at the 2026-12-05 writing");
    expect(runbook).toContain("3 failures in 4 nights");
    expect(runbook).toContain("47487765157");
    expect(runbook).toContain("47616815045");
    expect(runbook).toContain("48000496706");
    expect(runbook).toContain("ten consecutive green nights");
    expect(runbook).toContain("48242435579");
    expect(runbook).toContain("50238081377");
    expect(runbook).toContain("#7867");
    expect(runbook).toContain("50452808923");
    expect(runbook).toContain("You have exceeded your monthly quota");
    // The frozen pre-update sentence must not come back.
    expect(runbook).not.toMatch(
      /December 1-4 successes are the only consecutive green streak/
    );
  });

  it("runbook's December record carries the open outage window, not the Dec-19 one-night shape (issue #8227)", () => {
    // Claim 2d: the Dec-19 entry PR #8098 wrote ("quota, again", one
    // night, "the last recorded green scan for each is its Dec 18
    // run" as the closing word) described the outage's FIRST night.
    // The record then froze on it for six more failing nights because
    // the existing arms pinned the calendar as a fixed string, so the
    // suite stayed green on a six-day-stale record - the same rot
    // #8098 was merged to stop, protected this time by its own test.
    // The entry must now describe the outage as a window (dated
    // writing, run-per-night evidence, the November comparison, and
    // the stale-coverage count), and the one-night shape must not
    // come back as the section's last word.
    expect(runbook).toContain("#8227");
    expect(runbook).toContain("**2027-01-01 writing**");
    expect(runbook).toContain("thirteen consecutive nights completed red");
    expect(runbook).toContain("26\n  of 26 runs");
    // The closed shape's recovery boundary: the Jan 1 pair and what
    // each half of it proved. The Typo Checker's green is a full scan;
    // the Link Checker's agent completed its scan while the run's red
    // is the #8321 close-side transport class, not the engine.
    expect(runbook).toContain("53098215335");
    expect(runbook).toContain("53099097334");
    expect(unwrapped(runbook)).toContain("outage closed at the Jan 1 pair");
    expect(runbook).toContain("#8321");
    // Every night's Link Checker run id stays named (the per-run
    // evidence the table cites).
    expect(runbook).toContain("50452808923");
    expect(runbook).toContain("50589722738");
    expect(runbook).toContain("50741700126");
    expect(runbook).toContain("50988084386");
    expect(runbook).toContain("51263464485");
    expect(runbook).toContain("51524449482");
    expect(runbook).toContain("51737646042");
    expect(runbook).toContain("51907467098");
    expect(runbook).toContain("52067219562");
    expect(runbook).toContain("52238217259");
    expect(runbook).toContain("52462490437");
    expect(runbook).toContain("52692735569");
    expect(runbook).toContain("52914068087");
    // The typo sibling's boundary runs stay named on both ends.
    expect(runbook).toContain("50452217715");
    expect(runbook).toContain("51736555240");
    expect(runbook).toContain("51906702485");
    expect(runbook).toContain("52066421467");
    expect(runbook).toContain("52236642282");
    expect(runbook).toContain("52461364273");
    expect(runbook).toContain("52691640118");
    expect(runbook).toContain("52913027174");
    // The last-green pair and the stale-coverage measurement.
    expect(runbook).toContain("50238081377");
    expect(runbook).toContain("50237014395");
    expect(runbook).toContain("128 PRs had merged");
    expect(runbook).toContain("81 of them touching markdown");
    // Night 9 was the flag's first firing: the record names both
    // issues the night-9 pair filed (the prediction is now a record).
    expect(runbook).toContain("#8254");
    expect(runbook).toContain("#8253");
    // Night 10 was the flag's first recurrence: the record states the
    // observed recurrence behavior (comment on the standing issue,
    // not a new issue), the fact that falsified the per-run noise
    // prediction the closing section carried.
    expect(runbook).toContain("Occurrences: 2");
    expect(unwrapped(runbook)).toContain("appended a recurrence comment");
    // Night 11 split the recurrence shape: the link side recurred a
    // second time while the typo side's classification was renamed by
    // the v1.5.6 setup bump, so the dedupe opened #8279 beside #8253.
    // The record states both halves and pins the renamed bound the
    // split falsified ("one standing issue per failing class" is now
    // per-classification).
    expect(runbook).toContain("Occurrences: 3");
    expect(runbook).toContain("#8279");
    expect(runbook).toContain("#8275");
    expect(unwrapped(runbook)).toContain(
      "a classification rename splits one standing outage into two issues"
    );
    expect(runbook).toContain("issue-per-distinct-classification count");
    // Night 12 (Dec 30) added the repo-side double-tracker class: the
    // #7738 edit 2 self-alert's `if: failure()` disjunct fired on an
    // agent-ran quota night (the class edit 1 already alerts on), and
    // its label search cannot see edit 1's gh-aw failure issues, so
    // the night carries two open trackers - #8254 and #8292. The
    // record states the overlap, the discriminator a responder reads
    // (#8254 for the class and recurrence history), and that the typo
    // sibling is unaffected (no self-alert step in its lock).
    expect(runbook).toContain("Occurrences: 4");
    expect(runbook).toContain("#8292");
    expect(runbook).toContain("#8293");
    expect(runbook).toContain("double-tracker class");
    expect(unwrapped(runbook)).toContain(
      "read #8254 for the class and the recurrence history"
    );
    expect(unwrapped(runbook)).toContain("its lock has no self-alert step");
    // The pre-landing "no issue is filed" prediction must not come
    // back as the record's statement of the signal state.
    expect(unwrapped(runbook)).not.toContain(
      "the first post-landing run had not yet fired at this writing"
    );
    // The stale-coverage paragraph's writing statement stays tied to
    // the record's dated writing, not stranded at an older one.
    expect(runbook).toContain("the same 2027-01-01 writing");
    // The November precedent comparison and the quota-month
    // correction: the outage falsified "top of a new quota month" as
    // a calendar event.
    expect(runbook).toContain("passes the November window this runbook was");
    expect(runbook).toContain("engine-side refusal of unknown");
    // The typo half is cross-referenced to its own runbook.
    expect(runbook).toContain("](typo-checker-network-coverage.md)");
    // The frozen one-night closing shape must not come back: the
    // Dec-18 sentence as the section's final calendar word.
    expect(runbook).not.toMatch(
      /last recorded green scan for each is its Dec 18 run\n\n## /
    );
    // And the count-of-record moves: "moved twice" was the pre-outage
    // tally.
    expect(runbook).not.toMatch(/record has since moved twice/);
    // The eight-nights shape must not come back either: the record's
    // night count moves with every reddening night, so the night-8
    // phrasing is the stale shape this arm refuses.
    expect(runbook).not.toMatch(/eight consecutive nights completed/);
    expect(runbook).not.toContain("16 of 16");
    // Nor the night-9 shape: nine nights and 18 of 18 were the
    // Dec-27 writing's count, superseded by the Dec-28 movement.
    expect(runbook).not.toMatch(/nine consecutive nights completed/);
    expect(runbook).not.toContain("18 of 18");
    // Nor the night-10 shape: ten nights and 20 of 20 were the
    // Dec-28 writing's count, superseded by the Dec-29 movement.
    expect(runbook).not.toMatch(/ten consecutive nights completed/);
    expect(runbook).not.toContain("20 of 20");
    // Nor the night-11 shape: eleven nights and 22 of 22 were the
    // Dec-29 writing's count, superseded by the Dec-30 movement.
    expect(runbook).not.toMatch(/eleven consecutive nights completed/);
    expect(runbook).not.toContain("22 of 22");
    // Nor the night-12 shape: twelve nights and 24 of 24 were the
    // Dec-30 writing's count, superseded by the 2027-01-01 closing
    // movement (the closed shape counts thirteen red nights through
    // Dec 31 and names the recovery pair).
    expect(runbook).not.toMatch(/twelve consecutive nights\s+completed/);
    expect(runbook).not.toContain("24 of 24 runs red");
    // And the still-open framing must not come back: the outage is
    // closed, so "outage itself is unchanged" (the Dec-30 record's
    // wording) is the stale shape now.
    expect(unwrapped(runbook)).not.toContain(
      "The outage itself is unchanged and the"
    );
  });

  it("runbook's spec does not claim gh-aw dedupes failure issues (the July record proves it does not)", () => {
    // Claim 2b: the closing-the-gap spec must stay honest about what
    // enabling report-failure-as-issue does. Before PR #6430
    // suppressed it, every failing nightly run opened its own issue
    // (one per night: #6374 through #6429), and #6435 was created
    // while byte-identical #6433 was still open - so the failure-issue
    // path WAS per-run, not deduped. The flag's first recurrence
    // (night 10, Dec 28) added the other half a reader needs: under
    // the current handler a same-class recurrence comments on the
    // standing issue (`Occurrences: 2`) instead of stacking a new one,
    // so the bounded cost is one standing issue per failing
    // classification. Night 11 (Dec 29) sharpened that bound: the
    // v1.5.6 setup bump renamed the typo checker's exit-78 class, the
    // dedupe keyed on the renamed metadata opened #8279 beside #8253,
    // so the classification the bound counts is itself
    // version-dependent - the July per-run record, the Dec-28
    // recurrence, and the Dec-29 split are all stated, none alone.
    // The label-scoped dedupe still belongs to
    // the self-alert step (it covers the activation class the
    // recurrence behavior cannot reach), which is why the runbook must
    // say so. This assertion pins the corrected framing: the runbook
    // names the per-run evidence, the recurrence correction, the
    // split sharpening, and attributes the activation-class dedupe to
    // the step.
    expect(runbook).toContain("#6430");
    expect(runbook).toContain("**not deduped**");
    expect(runbook).toContain("one issue per failing nightly run");
    // The night-10 recurrence correction is pinned on both legs: the
    // observed comment-on-the-same-issue behavior, and the correction
    // of the noise prediction it falsified.
    expect(runbook).toContain("Occurrences: 2");
    expect(runbook).toContain("52238217259");
    expect(unwrapped(runbook)).toContain("no new issue");
    // The night-11 split sharpening is pinned: the classification
    // rename and the re-counted bound it forces.
    expect(unwrapped(runbook)).toContain(
      "one issue per distinct classification *as the then-pinned collector emits it*"
    );
    // The dedupe is attributed to the self-alert step's search, not to
    // gh-aw's failure-issue path.
    expect(runbook).toContain("this step, not");
    // And the disproven sentence shape is gone: no claim that gh-aw
    // dedupes the failure issue or that failures comment on one issue
    // via the flag.
    expect(runbook).not.toMatch(
      /failure issue is deduped by\s+gh-aw|comments on one issue rather than opening/
    );
    // The stale prediction shape must not come back either: the
    // "~29 issues with ~4 overlapping" extrapolation was written from
    // the July per-run shape and is superseded by the Dec-28
    // recurrence observation.
    expect(runbook).not.toContain("~29 issues");
  });

  it("runbook's spec does not claim a conclusion-job step covers activation failures (the conclusion job is skipped there)", () => {
    // Claim 2c: on runs 41279909119 and 44029738139 the activation job
    // failed on ordinary steps, no activation-failure flag tripped, and
    // the compiled conclusion job - whose `if` requires the agent to
    // have run - was skipped entirely. No step inside a skipped job can
    // fire, so the spec must require widening the job condition, not
    // merely adding a step. This assertion pins that requirement.
    expect(runbook).toContain("needs.activation.result == 'failure'");
    expect(runbook).toContain("the conclusion job was **skipped**");
    expect(runbook).toContain("41279909119");
    expect(runbook).toContain("44029738139");
    // The disproven placement claim is gone.
    expect(runbook).not.toMatch(
      /before the safe-outputs handling so it also fires/
    );
  });

  it("runbook's triage guidance names the offline lock-drift script and the artifact field", () => {
    // Claim 3a: the manual steps point at the two file-level entry
    // points a reader needs when a run is red. If the drift script is
    // renamed or the artifact shape changes, this runbook's step 2
    // must be updated alongside.
    expect(runbook).toContain("scripts/check-aw-lock-drift.mjs");
    expect(runbook).toContain("agent_output.json");
    expect(runbook).toContain("failureCause");
    expect(runbook).toContain("request_rejection");
    expect(runbook).toContain("driver_crash");
  });

  it("the outage record's continuation contract is written into the section it governs (issue #8236)", () => {
    // Claim 4 prelude: the record moved once already on its own
    // numbers (81/47 went stale within a day of the 2026-12-25
    // writing) because nothing in the repository moves it - the
    // outage is engine-side and produces no repository event any
    // guard could be triggered by. The contract must therefore be
    // stated in the runbook itself, not left as a convention: the
    // section names its own freshness bound, its re-measurement
    // procedure, and its closed shape.
    const section = outageSection(runbook);
    expect(section).toContain("Keeping the outage record current");
    expect(section).toContain("the continuation contract");
    // The bound is stated, and it is the staleness bound the test
    // enforces - not a different number the section invented.
    expect(section).toContain("within three days");
    // The re-measurement procedure names both halves of the count:
    // the run history for nights, the last-green boundary for the
    // merged-PR counts.
    expect(section).toContain("merged-PR and markdown counts");
    // And the closed shape is specified: when a nightly goes green,
    // the section moves in the same change, not at the next sweep.
    expect(section).toContain("the outage is closing");
    // The contract must teach the failure mode it exists to prevent,
    // in the section a future editor reads first.
    expect(section).toContain("goes stale behind a green");
  });

  it("while the outage is open, the record's dated writing is fresh within RECORD_FRESHNESS_DAYS (issue #8236)", () => {
    // Claim 4, the wall-clock leg: every other arm in this suite is a
    // filesystem-identity pin, which is exactly why the record could
    // rot - the event that makes it stale (another engine-side red
    // night) fires no repository event, so the suite stays green on a
    // stale record between repo changes. This arm compares the
    // record against the test clock instead.
    const section = outageSection(runbook);
    // The outage section is still describing an open outage (when it
    // closes, this arm's sibling - the closed-shape requirement in
    // the contract section - governs instead, and the closing change
    // carries a fresh dated writing by construction).
    expect(section).toContain("2026-12-19 onward");
    expect(section).not.toMatch(/outage (closed|ended) on/);
    const dates = extractWritingDates(section);
    // The record states its writing date, and every statement of it
    // in the section agrees (the night-count sentence and the
    // stale-coverage paragraph are tied by "the same ... writing").
    expect(dates.length).toBeGreaterThan(0);
    expect(new Set(dates).size).toBe(1);
    const writing = new Date(`${dates[0]}T00:00:00Z`);
    expect(Number.isNaN(writing.getTime())).toBe(false);
    const now = new Date();
    const age = writingAgeDays(writing, now);
    // Future-dated writings are rejected outright (a typo'd or
    // speculative date must not satisfy the bound by going forward).
    expect(age).toBeGreaterThanOrEqual(0);
    expect(age).toBeLessThanOrEqual(RECORD_FRESHNESS_DAYS);
  });

  it("the closed shape: a closed outage record names its recovery pair and holds a fresh dated writing (issue #8236)", () => {
    // Claim 4's closed-shape sibling. The 2027-01-01 closing movement
    // moved the record out of the open state, so the freshness arm
    // above no longer describes the section: the outage is CLOSED,
    // and the contract's closed shape ("When either nightly goes
    // green, the outage is closing") governs. This arm pins that
    // shape in both directions so it cannot rot back to an open-outage
    // framing while the runs it cites stay green, and cannot silently
    // un-close either.
    const section = outageSection(runbook);
    // The section describes the closed state.
    expect(section).toContain("2026-12-19 onward");
    expect(unwrapped(section)).toContain("outage closed at the Jan 1 pair");
    // The recovery run ids are named on both halves, and the
    // recovery-night Link Checker red is attributed to the tracked
    // close-side transport class, not to the engine (so a responder
    // counting reds does not re-open the outage on it).
    expect(section).toContain("53098215335");
    expect(section).toContain("53099097334");
    expect(section).toContain("#8321");
    expect(unwrapped(section)).toContain("a repo-side transport defect");
    // The final night count and the accumulated stale-coverage
    // number the outage leaves behind are the closed shape's
    // required fields.
    expect(section).toContain("thirteen consecutive nights completed red");
    expect(section).toMatch(/128 PRs had merged/);
    // The dated writing of the closed record is still stated and
    // single-valued (the closing change carries it by construction;
    // a future edit that strands it at an older date fails here).
    const dates = extractWritingDates(section);
    expect(dates.length).toBeGreaterThan(0);
    expect(new Set(dates).size).toBe(1);
    expect(dates[0]).toBe("2027-01-01");
    // And the still-open framing is gone: the closed record must not
    // describe the outage as unchanged/standing while naming a
    // recovery pair.
    expect(unwrapped(section)).not.toContain("outage itself is unchanged");
    expect(section).not.toMatch(/every nightly run of both workflows since/);
  });

  it("README index row exists and states the no-issue failure headline", () => {
    // Claim 3b: the index row cannot drift into advertising a runbook
    // whose subject changed. It must keep the two facts an operator
    // skims for: failures file no issue, and the signal is the repo's
    // only external-link check.
    expect(index).toContain("](link-checker-failure-monitoring.md)");
    expect(index).toMatch(
      /link-checker-failure-monitoring\.md\)[^|]*\|[^|]*without filing any issue/
    );
    expect(index).toMatch(
      /link-checker-failure-monitoring\.md\)[^|]*\|[^|]*external-link signal/
    );
    // And the runbook itself must still present the same headline.
    expect(runbook).toContain("only automated external-link quality signal");
  });

  it("scheduled-run tracker close/comment targets are widened (#8321)", () => {
    // Claim 4b: the #7943/#7944 class, close side. A scheduled run has
    // no issue context, so gh-aw's default target "triggering" refuses
    // every close_issue/add_comment the agent emits on a schedule
    // (run 53099097334 died on `Skipping close_issue: Target is
    // "triggering" but not running in issue context` while the scan
    // itself was clean). Both sources' close-issue, and the Link
    // Checker's add-comment, must carry target "*" narrowed by their
    // required-labels; the compiled locks must mirror the same keys
    // (check-aw-lock-drift verifies hashes only, so a lock edited
    // without the keys but with recomputed hashes would pass every
    // other gate while the runtime config stays broken - this arm is
    // the only guard on the lock-side mirror of the keys themselves).
    expect(linkMd).toMatch(/close-issue:\s*\n\s*target: "\*"/);
    expect(linkMd).toMatch(
      /add-comment:\s*\n\s*target: "\*"\s*\n\s*required-labels: \[broken-links\]/
    );
    expect(typoMd).toMatch(/close-issue:\s*\n\s*target: "\*"/);
    const lockMirror = (lockText: string) =>
      lockText.includes(
        '\\"close_issue\\":{\\"max\\":1,\\"required_labels\\":[\\"broken-links\\"],\\"target\\":\\"*\\"}'
      );
    const typoLockMirror = (lockText: string) =>
      lockText.includes(
        '\\"close_issue\\":{\\"max\\":1,\\"required_labels\\":[\\"typos\\"],\\"target\\":\\"*\\"}'
      );
    // Both GH_AW_SAFE_OUTPUTS_CONFIG and GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG
    // lines must carry the widened keys.
    expect(lockMirror(lock)).toBe(true);
    expect(
      lock.includes(
        '\\"add_comment\\":{\\"max\\":1,\\"required_labels\\":[\\"broken-links\\"],\\"target\\":\\"*\\"}'
      )
    ).toBe(true);
    const typoLockText = read(TYPO_LOCK);
    expect(typoLockMirror(typoLockText)).toBe(true);
    // The runbook's detection section must name the class and its
    // signature so the next transport failure is diagnosable.
    expect(runbook).toContain(
      'Skipping close_issue: Target is "triggering" but not'
    );
  });
});
