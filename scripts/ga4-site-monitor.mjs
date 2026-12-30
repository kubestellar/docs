#!/usr/bin/env node
/**
 * CLI entry point for the docs site's GA4 property monitor (issue
 * #8226, the script half; the workflow half landed as part of the same
 * issue's delivery, PR #8229). The pure half lives in
 * scripts/lib/ga4-site-monitor.mjs; this file holds the auth and
 * process plumbing, mirroring the lib-plus-thin-CLI convention
 * scripts/startup-failure-patrol.mjs established.
 *
 * Modes:
 *   node scripts/ga4-site-monitor.mjs query
 *     Authenticates with GA4_SERVICE_ACCOUNT_KEY (a service-account
 *     JSON granted analytics.readonly on the docs property) and
 *     GA4_PROPERTY_ID (the numeric property ID for G-PXWNVQ8D1T),
 *     runs the split report and the event report for every watched
 *     event, evaluates the window against the threshold, and prints
 *     the result as JSON on stdout (the `file` mode's input). Exits 2
 *     with a clear message when either secret is missing, so a
 *     credentials outage fails the run visibly instead of silently
 *     writing nothing (the adoption-collector contract). Exits 1 on a
 *     query error so a dead query never reads as a clean window.
 *   node scripts/ga4-site-monitor.mjs file --result <path>
 *     Reads the query mode's JSON, renders the tracker body from the
 *     lib, and files or comments on the deduplicated tracker issue
 *     (title from trackerTitle()) through `gh` with GH_TOKEN. A
 *     detected window files/comments; a clean window comments the
 *     all-clear on an OPEN tracker and exits 0 when none exists.
 *     Same-titled open trackers reduce to the oldest with a logged
 *     warning (the select-tracker contract, issue #7860). The
 *     ga4-site label is ensured before gh issue create cites it. Never
 *     closes an issue (ending an incident stays a human act).
 *
 * Both modes print the bounded GA4_SITE_MONITOR_SUMMARY record on
 * every exit path (emit-before-exit), including the exit-2 arms: a
 * dead query records status=query_error and a credentials refusal
 * records status=credentials_missing.
 *
 * The GA4 Data API is reached with plain fetch (no dependency): a
 * service-account JWT signed through node:crypto against the OAuth
 * token endpoint, the same flow the console repository's monitors run
 * through the google-auth library. No exporter, no metrics backend,
 * no off-box data flow beyond that read: stdout only.
 */

import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  DEFAULT_LOOKBACK_DAYS,
  WATCHED_EVENTS,
  splitReportBody,
  eventCountBody,
  aggregateOutcomes,
  eventTotal,
  evaluateEvent,
  evaluateWindow,
  trackerTitle,
  renderTrackerBody,
  renderCleanWindowBody,
  renderSummaryRecord,
} from "./lib/ga4-site-monitor.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(SCRIPT_DIR, "..");

const GA4_DATA_API_BASE = "https://analyticsdata.googleapis.com/v1beta";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The service-account JWT, signed with node:crypto only (no dependency). */
export async function serviceAccountAccessToken(
  serviceAccountKey,
  { fetchImpl = fetch } = {}
) {
  const { createSign, createPrivateKey } = await import("node:crypto");
  const key = JSON.parse(serviceAccountKey);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: OAUTH_TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const b64 = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const unsigned = `${b64(header)}.${b64(claim)}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const signature = signer
    .sign(createPrivateKey(key.private_key))
    .toString("base64url");
  const res = await fetchImpl(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) {
    throw new Error(`token endpoint returned ${res.status}`);
  }
  const body = await res.json();
  return body.access_token;
}

/** One runReport call through plain fetch. */
export async function runReport(
  propertyId,
  accessToken,
  reportBody,
  { fetchImpl = fetch } = {}
) {
  const res = await fetchImpl(
    `${GA4_DATA_API_BASE}/properties/${propertyId}:runReport`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(reportBody),
    }
  );
  if (!res.ok) {
    throw new Error(`runReport returned ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

function usageText() {
  return [
    "usage:",
    "  node scripts/ga4-site-monitor.mjs query",
    "  node scripts/ga4-site-monitor.mjs file --result <path>",
  ].join("\n");
}

/**
 * The testable CLI core: takes injectable argv/env/io (the runCli
 * seam the burst-tracker CLI established), returns a POSIX exit code
 * instead of calling process.exit, and lets tests substitute the gh
 * binary and the fetch implementation so no test needs credentials or
 * network.
 */
export async function runCli({
  argv = process.argv.slice(2),
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
  ghBin = env.GH || "gh",
  fetchImpl = fetch,
} = {}) {
  const [mode, ...rest] = argv;
  const resultFlag = rest.indexOf("--result");
  const lookbackFlag = rest.indexOf("--lookback-days");
  const lookbackDays =
    lookbackFlag >= 0 ? Number(rest[lookbackFlag + 1]) : DEFAULT_LOOKBACK_DAYS;

  if (mode === "query") {
    const serviceAccountKey = env.GA4_SERVICE_ACCOUNT_KEY;
    const propertyId = env.GA4_PROPERTY_ID;
    if (!serviceAccountKey || !propertyId) {
      stderr.write(
        "ga4-site-monitor: GA4_SERVICE_ACCOUNT_KEY and GA4_PROPERTY_ID must both be set (the service account needs analytics.readonly on the docs property, G-PXWNVQ8D1T); exiting 2 so a credentials outage fails the run visibly\n"
      );
      // Emit-before-exit holds on the credentials arm too: the interim
      // red runs (the whole of this monitor's existence until the
      // owner's secrets step, tracked on issue #8258, lands) must
      // leave the same
      // grep-able trace every other path does, with a status that
      // distinguishes the expected credentials red from any other
      // failure without opening the step log.
      stderr.write(
        renderSummaryRecord({
          lookbackDays,
          perEvent: [],
          verdict: { detected: false, detectedEvents: [] },
          action: "unknown",
          statusOverride: "credentials_missing",
        }) + "\n"
      );
      return 2;
    }
    try {
      const accessToken = await serviceAccountAccessToken(serviceAccountKey, {
        fetchImpl,
      });
      const perEvent = [];
      for (const spec of WATCHED_EVENTS) {
        // Per-event split dimension (issue #8286): each watched event
        // names the parameter its own emitter writes — outcome for the
        // two marketplace events, status for contact_form_submit.
        const splitRes = await runReport(
          propertyId,
          accessToken,
          splitReportBody(spec.eventName, {
            lookbackDays,
            outcomeParam: spec.outcomeParam,
          }),
          { fetchImpl }
        );
        const totalRes = await runReport(
          propertyId,
          accessToken,
          eventCountBody(spec.eventName, { lookbackDays }),
          { fetchImpl }
        );
        perEvent.push(
          evaluateEvent(spec, {
            split: aggregateOutcomes(splitRes.rows ?? []),
            eventCount: eventTotal(totalRes.rows ?? []),
          })
        );
      }
      const verdict = evaluateWindow(perEvent);
      stdout.write(
        JSON.stringify({ lookbackDays, perEvent, verdict }, null, 2) + "\n"
      );
      stderr.write(
        renderSummaryRecord({
          lookbackDays,
          perEvent,
          verdict,
          action: "unknown",
        }) + "\n"
      );
      return 0;
    } catch (err) {
      stderr.write(`ga4-site-monitor: query failed: ${err.message}\n`);
      stderr.write(
        renderSummaryRecord({
          lookbackDays,
          perEvent: [],
          verdict: { detected: false, detectedEvents: [] },
          action: "unknown",
          statusOverride: "query_error",
        }) + "\n"
      );
      return 1;
    }
  }

  if (mode === "file") {
    const resultPath = resultFlag >= 0 ? rest[resultFlag + 1] : undefined;
    if (!resultPath || !existsSync(resultPath)) {
      stderr.write(usageText() + "\n");
      return 1;
    }
    const repository = env.REPOSITORY;
    const token = env.GH_TOKEN || env.GITHUB_TOKEN;
    if (!repository || !token) {
      stderr.write(
        "ga4-site-monitor: REPOSITORY and GH_TOKEN (or GITHUB_TOKEN) must be set for file mode\n"
      );
      // Emit-before-exit holds on this credentials arm for the same
      // reason the query mode's does: every exit path leaves the
      // record, and a missing-token refusal names itself rather than
      // reading as a run that produced no trace.
      stderr.write(
        renderSummaryRecord({
          lookbackDays,
          perEvent: [],
          verdict: { detected: false, detectedEvents: [] },
          action: "unknown",
          statusOverride: "credentials_missing",
        }) + "\n"
      );
      return 2;
    }
    const ghEnv = { ...env, GH_TOKEN: token };
    const gh = args => {
      const res = spawnSync(ghBin, args, { encoding: "utf8", env: ghEnv });
      if (res.status !== 0) {
        throw new Error(`gh ${args.join(" ")} failed: ${res.stderr}`);
      }
      return res.stdout.trim();
    };
    try {
      const result = JSON.parse(readFileSync(resultPath, "utf8"));
      const title = trackerTitle();
      // The label the tracker files under must exist before gh issue
      // create cites it: gh validates labels on create and exits
      // non-zero when one is missing, so the first detected window's
      // filing pass would die instead of filing. Idempotent create:
      // an already-exists failure is swallowed (the `|| true` shape
      // every sibling monitor's ensure-label carries). This lives in
      // the CLI rather than a pasted workflow step because the repo's
      // inline-copy drift rule (#7860) already flags five drifted
      // label-create pairs - a sixth paste would trip the tree's
      // drifted-pair pin - and the CLI seat covers both the workflow
      // run and a local file-mode invocation. Any other failure
      // surfaces on the filing pass itself, which is where a missing
      // label is fatal.
      try {
        gh([
          "label",
          "create",
          "ga4-site",
          "--repo",
          repository,
          "--description",
          "Automated: the docs site's GA4 property monitor (ga4-site-monitor.yml)",
          "--color",
          "b60205",
        ]);
      } catch {
        // already exists (or no permission to create): the filing
        // pass below is the authority on whether that is fatal.
      }
      const existing = JSON.parse(
        gh([
          "search",
          "issues",
          `repo:${repository}`,
          "state:open",
          "in:title",
          JSON.stringify(title),
          "--json",
          "number",
          "--limit",
          "5",
        ]) || "[]"
      );
      const numbers = existing.map(i => i.number);
      // The select-tracker contract the patrol landed for exactly
      // this dedup (issue #7860, after console-marketplace #1192/#1238
      // showed a same-titled pair breaking the single-issue
      // assumption): exact-title matches reduce to the lowest number
      // — the oldest open tracker — and a multi-match is announced,
      // not silent. gh search returns best-match relevance order, so
      // the sort is what makes the selection stable across daily runs
      // instead of flapping between two same-titled trackers.
      numbers.sort((a, b) => a - b);
      if (numbers.length > 1) {
        stderr.write(
          `ga4-site-monitor: title dedup matched ${numbers.length} open issues (${numbers.join(", ")}); acting on the oldest only (#${numbers[0]})\n`
        );
      }
      let action;
      // Scratch bodies go to the OS tmpdir (never the checkout): the
      // workflow's runner workspace stays clean and a local run leaves
      // no stray files in the tree.
      const scratchDir = mkdtempSync(join(tmpdir(), "ga4-site-monitor-"));
      try {
        if (result.verdict.detected) {
          const bodyFile = join(scratchDir, "tracker-body.md");
          writeFileSync(
            bodyFile,
            renderTrackerBody(result.perEvent, {
              lookbackDays: result.lookbackDays,
            })
          );
          if (numbers.length > 0) {
            gh([
              "issue",
              "comment",
              String(numbers[0]),
              "--repo",
              repository,
              "--body-file",
              bodyFile,
            ]);
            action = "comment";
          } else {
            gh([
              "issue",
              "create",
              "--repo",
              repository,
              "--title",
              title,
              "--label",
              "ga4-site,bug",
              "--body-file",
              bodyFile,
            ]);
            action = "issue";
          }
        } else if (numbers.length > 0) {
          const bodyFile = join(scratchDir, "clean-body.md");
          writeFileSync(
            bodyFile,
            renderCleanWindowBody({ lookbackDays: result.lookbackDays })
          );
          gh([
            "issue",
            "comment",
            String(numbers[0]),
            "--repo",
            repository,
            "--body-file",
            bodyFile,
          ]);
          action = "clean_window";
        } else {
          action = "none";
        }
      } finally {
        rmSync(scratchDir, { recursive: true, force: true });
      }
      stdout.write(
        renderSummaryRecord({
          lookbackDays: result.lookbackDays,
          perEvent: result.perEvent,
          verdict: result.verdict,
          action,
        }) + "\n"
      );
      return 0;
    } catch (err) {
      stderr.write(`ga4-site-monitor: file failed: ${err.message}\n`);
      return 1;
    }
  }

  stderr.write(usageText() + "\n");
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runCli().then(code => process.exit(code));
}
