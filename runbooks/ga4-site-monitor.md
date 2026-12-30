# Runbook: The GA4 Site Monitor (client-side failure outcomes)

## Scope

Applies to the docs site's GA4 property (measurement ID `G-PXWNVQ8D1T`,
`src/components/GoogleAnalytics.tsx`) and the monitor that reads it
back: `scripts/ga4-site-monitor.mjs` (script half,
[#8226](https://github.com/kubestellar/docs/issues/8226)) and the
scheduled workflow that runs it (`.github/workflows/ga4-site-monitor.yml`,
daily 07:23 UTC, the issue's workflow half).

The property is the site's only signal that reaches real user sessions:
the docs site is a static Netlify deploy with no server-side request
log, no error tracker, and a `/api/healthz` that checks content
presence, not whether any page's client-side dependencies actually work
in a browser. Every failure an end user hits that the site itself
survives — a blocked registry fetch, a rejected form POST, an install
funnel degrading to its manual arm — lands in GA4 as a bounded outcome
label and nowhere else.

The monitor watches the three outcome-bearing events (each split on
the parameter its emitter writes — `outcome` for the two marketplace
events, `status` for the contact form; see the custom-dimension
caveat below):

| Event                       | Split dimension       | Failure outcomes   | What a burst means                                                              |
| --------------------------- | --------------------- | ------------------ | ------------------------------------------------------------------------------- |
| `marketplace_registry_load` | `customEvent:outcome` | `error`, `timeout` | the marketplace section failing wholesale for visitors (the #8223 CSP instance) |
| `marketplace_install`       | `customEvent:outcome` | `manual_fallback`  | the one-click install degrading to the manual link                              |
| `contact_form_submit`       | `customEvent:status`  | `error`            | contact form submissions failing (Netlify POST rejected)                        |

The full event set the site emits (22 names, 33 call sites) is wider
than the watch list; an event joins the watch list when its emitter
lands a bounded failure outcome and a row here in the same change.

## Current Status

**Both halves landed; the monitor is waiting on the owner's
credentials.**
The query/aggregation/threshold/rendering logic lives in
`scripts/lib/ga4-site-monitor.mjs` (pure functions, tested by
`scripts/lib/ga4-site-monitor.test.mjs` in the Vitest suite at the
repo's scripts/lib coverage floor) with the auth and process plumbing
in the thin CLI `scripts/ga4-site-monitor.mjs` (the lib-plus-CLI
convention `scripts/startup-failure-patrol.mjs` established). The
scheduled workflow (`.github/workflows/ga4-site-monitor.yml`, daily
07:23 UTC) landed as the workflow half of
[#8226](https://github.com/kubestellar/docs/issues/8226). The
repository secrets it needs (`GA4_SERVICE_ACCOUNT_KEY` with
`analytics.readonly` on the property, `GA4_PROPERTY_ID`) are the
remaining owner step, now tracked on
[#8258](https://github.com/kubestellar/docs/issues/8258) (the issue
#8226 closed when PR #8229 landed both halves, taking its owner-step
remainder with it): no agent lane can create the Google service
account or add the secrets. Until they exist, every scheduled run
reddens on the query step's exit 2 (a credentials outage fails the
run visibly instead of silently writing nothing); the first green run
is the signal the owner step is done.

Until the secrets exist, the manual detection command in the next
section is the only way to run the monitor against the property.

## Detecting a Failure Manually

```bash
# Requires GA4_SERVICE_ACCOUNT_KEY (service-account JSON, analytics.readonly
# on the property) and GA4_PROPERTY_ID (the numeric property ID) in env.
node scripts/ga4-site-monitor.mjs query --lookback-days 7
```

Prints the per-event verdicts as JSON and the bounded
`GA4_SITE_MONITOR_SUMMARY:` record line. Exit codes: 0 = window
evaluated (detected or clean), 1 = query error (a dead query never
reads as a clean window), 2 = credentials missing.

## The custom-dimension caveat

The outcome split is **per event**: each watched event's split query
asks for the custom dimension its own emitter writes —
`customEvent:outcome` for `marketplace_registry_load` and
`marketplace_install`, `customEvent:status` for `contact_form_submit`
(whose emitter labels its arms `status`, issue #8286; before that fix
the query asked every event for `customEvent:outcome` and the contact
form's split was dead by construction, reading the same placeholder as
an unregistered dimension no matter what the property held). GA4
serves each dimension only when the property has it registered as a
custom dimension — a GA4-admin UI step under Admin → Custom
definitions, so the owner step registers both `outcome` and `status`.
Nothing in this repository can
verify registration status; the console repository hit the same class
with `http_status` (kubestellar/console#26412). The monitor is designed
for it: the primary query is `eventName` + `eventCount` (always
queryable), the outcome split degrades to recording the event-level
count when the dimension is unregistered, and the record's `splits`
leg names which basis decided (`available` / `unavailable` per event).

While the split reads `unavailable`, the tracker does **not** fire:
the event-level count cannot tell a failure-outcome burst from a
success burst (a `marketplace_install` day of ten-plus `direct_api`
outcomes is the funnel working, not an incident), so an unclassified
count is recorded as degraded context, never acted on. Registering the
dimension upgrades the monitor's resolution without any code change —
until then, the manual query above (whose JSON carries the per-event
`basis` and counts) is the detection path.

## Triage

1. **A CSP/config break (the #8223 class).** One surface fails for
   every visitor while the site stays green. Check
   `next.config.ts`'s `connect-src` against the origins the failing
   surface fetches: the marketplace registry (`raw.githubusercontent.com`),
   the contact form (`self`, Netlify forms), the search API (`self`).
   The GA4 signal is a near-100% failure-outcome rate on one event.
2. **A backend down.** The failing surface's upstream is unavailable
   (the registry's raw GitHub origin, Netlify forms). The GA4 signal is
   a failure burst across all outcomes with a clean start boundary.
3. **An emitter regression.** The event itself disappears or its
   outcome labels change: check the emitter file (the table above links
   each event to its source) and the Vitest suite that pins its bounded
   labels. A renamed outcome label reads as `split: "available"` with a
   zero failure count on the old label — the watch list's
   `failureOutcomes` sets and the emitters move together by
   construction, so a mismatch here means one side landed alone.

## Filing and dedup

The `file` mode (or the workflow's filing step) searches for the open
issue titled `[GA4-Site] docs site client-side failure outcomes
detected`, comments on it when one exists, and creates it labeled
`ga4-site,bug` when none does. The title is the dedup key — it is
pinned by the test suite so a refactor cannot silently change it and
file a duplicate per run. If several same-titled open trackers ever
coexist (a human reopens an old one after the monitor files a new
one), the selection reduces to the oldest open tracker and logs a
warning naming every match — the select-tracker contract the
startup-failure patrol landed for the same dedup class (issue #7860)
— rather than acting on whichever the search's relevance order
returns first. The `ga4-site` label is ensured idempotently by the
CLI's file mode before the create (an already-exists failure is
tolerated), because `gh issue create` exits non-zero when a cited
label does not exist; it lives in the CLI rather than a pasted
workflow step because the repo's inline-copy drift rule (#7860)
already flags the sibling label-create pastes. A clean window
comments the all-clear on the open tracker; closing stays a human
act.

## The record

Every run (manual or scheduled) emits one grep-able line, on every
exit path including the degenerate arms — a dead query, a missing
credentials refusal, and every evaluated window all leave the same
trace:

```text
GA4_SITE_MONITOR_SUMMARY: {"lookback_days":"1","status":"clean","detected_events":"","action":"none","splits":"..."}
```

- `status`: `clean` / `detected` / `query_error` / `credentials_missing`
  — a dead query never reads as clean (exit 1 carries `query_error`),
  and the exit-2 credentials refusal (every scheduled run until the
  owner's secrets step on [#8258](https://github.com/kubestellar/docs/issues/8258) lands) carries `credentials_missing`,
  so the expected interim red is distinguishable from any other
  failure by the record alone.
- `action`: `issue` / `comment` / `clean_window` / `none` / `unknown` —
  absent reads `unknown`, never `none` (an unmeasured arm is not a
  measured did-nothing).
- `splits`: per-event `available` / `unavailable`, naming the basis the
  verdict used.

## The workflow half

Landed as `.github/workflows/ga4-site-monitor.yml` (the workflow half
of [#8226](https://github.com/kubestellar/docs/issues/8226), landed by
the workflows-capable scanner lane; the issue's folded spec and this
runbook moved together). The workflow is a daily 07:23 UTC cron that
checks out the repository, runs `node scripts/ga4-site-monitor.mjs
query --lookback-days 1` with the two secrets, and runs the `file` mode
on the result JSON. A `workflow_dispatch` input widens the lookback for
backfills. The query step's exit 2 on missing credentials reddens the
run visibly, so until the owner adds the secrets every scheduled run
red on that step - never a silent green - and the first green run is
the signal the owner step is done.
