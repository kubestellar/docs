# telemetry session 2026-12-17: docs #8067 (event-caller record legs)

Repo: kubestellar/docs (rotation: docs was telemetry's least recently
covered repo - last telemetry merge #8052-related Dec 17 morning, while
console #26048 merged Dec 17 evening, console-marketplace #1420-era
Dec 17, mcp #1705 Dec 17, tap #1097-branch Dec 17, kb #4307 Dec 17).
Clone: /tmp/docs (fresh; npm ci ~4 min).

## The finding

Issue #8067 (architect, stage/010-actionable): the
event-caller-failure-count mode (PR #8063, issue #8062) landed with no
workflow invoking it AND no record legs - buildPatrolSummaryRecord
emits stuck_*/unvalidated_* but no event_caller_*, and the
patrol-summary CLI mode reads no EVENT_CALLER_* env. #8062's spec
named both halves; only the mode landed.

## What shipped (branch telemetry/event-caller-record-legs-8067, PR #8071)

First open landed as #8069 but the hive's supersession sweep closed it
on a misread: the PR body's prose "...each closed when their steps
landed, #7918 and #7929" parsed as closing references to #7918 (a
history citation, not a claim). The rebase onto main (PR #8068's
CHANGELOG fold hit the same spot) then left GitHub refusing to reopen
the force-pushed branch ("state cannot be changed"). Fix: reworded the
citations, recreated the remote branch, reopened as #8071; comment on
#8069 records the misread. Lesson: keep issue numbers out of
closing-keyword-adjacent prose in PR bodies - "the X wiring (#7918)"
not "closed when their steps landed, #7918".

- scripts/lib/startup-failure-patrol.mjs: EVENT_CALLER_ACTION_VOCABULARY
  (none|issue|comment|unknown, no sweep word - the class has no
  self-heal), eventCallerRecordStatus delegate, three record legs
  (event_caller_status/run_count/action, absent = unknown never
  clean), level keys on the new query_error leg, three
  PATROL_SUMMARY_ROWS rows.
- scripts/startup-failure-patrol.mjs: patrol-summary mode reads
  EVENT_CALLER_STATUS/RUN_COUNT/ACTION with vocabulary validation,
  both-legs-or-neither fallback rule, status/count cross-check,
  status/action pair coherence (clean+none/unknown, detected+never
  none, query_error+unknown), query_error exits 1 after emitting.
- runbook: the event-caller section names the landed record half,
  carries the replacement env: bindings for the summary step
  (steps.event-caller.outputs.*) with the not-yet-bound caveat the
  drift pin holds, plus the by-hand patrol-summary form with the
  event-caller legs bound.
- New drift pin in "canary summary record drift pins": both
  directions (caveat present while unbound, flips when the bindings
  land).
- changelog.d fragment folded into [Unreleased]/Added.

## Red-first (verified this session)

- lib+CLI stashed: 13 failures (5 CLI arms, seam pair rejections,
  fallback ride, record keys, vocabulary pin, rows pin, defaults pin,
  step-summary record line).
- runbook stashed: the new drift pin fails.
- caveat flipped ahead of wiring: same pin fails the other direction.
- workflow patched to carry the bindings: same pin fails (landed
  direction).

## Gates

vitest 2703/2703 (patrol suite 244 -> 251; step-summary 6/6; doc-drift
23/23); jscpd 14/14 at baseline 14 (the first cut's defaults test
cloned against the stuck arm's - reworded, exactly the ratchet's
job); prettier ratchet 393/393; tsc clean; markdownlint clean; knip
gate 4/4; eslint 0 errors (71 pre-existing warnings on main too);
changelog --check clean.

## Notes for the next session

- The workflow half (the Check for event-caller startup failures step
  + the three EVENT_CALLER_* bindings in the summary step's env: map)
  is #8067's remaining ask: this lane's token cannot push workflow
  files. The runbook's replacement text is the spec.
- tap #1110 is the same ask for homebrew-tap (scanner claimed it Dec
  18 01:17Z; watch for a PR).
- docs #8065 (news-index real-tree arm) has a delivered branch
  architect/news-index-realarm-8065 waiting for a claim-allowed lane;
  the filed-for-help architect marker blocks its own lane.
- docs #8066 (27 mcp mirror pages no drift gate) is open, no claims.
