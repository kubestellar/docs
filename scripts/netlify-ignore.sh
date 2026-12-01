#!/bin/bash
# Netlify ignore script — exit 0 to skip build, exit 1 to build.
#
# 1. Skips deploy preview builds for hive snapshot branches.
# 2. Skips production builds when every file changed since the last build is
#    healthz-monitor state. .github/workflows/healthz-monitor.yml commits
#    .github/state/healthz-monitor-status.json to main every 15 minutes so it
#    can count consecutive failures. Nothing in the site reads that file (the
#    monitor itself probes /api/healthz), so rebuilding for it only burns
#    build minutes. It was ~91% of all Netlify builds.
#
# Any doubt (missing refs, git errors, empty diff, any other path) means build.

echo "[netlify-ignore] BRANCH=$BRANCH HEAD=$HEAD CONTEXT=$CONTEXT PULL_REQUEST=$PULL_REQUEST REVIEW_ID=$REVIEW_ID COMMIT_REF=$COMMIT_REF CACHED_COMMIT_REF=$CACHED_COMMIT_REF"

# Check both BRANCH and HEAD — Netlify may use either for the PR branch name
for var in "$BRANCH" "$HEAD"; do
  case "$var" in
    chore/hive-snapshot*)
      echo "[netlify-ignore] Skipping build — hive snapshot branch: $var"
      exit 0
      ;;
  esac
done

# Files that never affect the built site. Exact paths only.
NON_SITE_PATHS=(
  ".github/state/healthz-monitor-status.json"
)

is_production() {
  [ "$CONTEXT" = "production" ] && return 0
  [ -z "$CONTEXT" ] && [ "$BRANCH" = "main" ] && [ "$PULL_REQUEST" != "true" ] && return 0
  return 1
}

only_non_site_changes() {
  [ -n "$CACHED_COMMIT_REF" ] && [ -n "$COMMIT_REF" ] || return 1
  [ "$CACHED_COMMIT_REF" != "$COMMIT_REF" ] || return 1

  local changed
  changed=$(git diff --name-only "$CACHED_COMMIT_REF" "$COMMIT_REF" 2>/dev/null) || return 1
  [ -n "$changed" ] || return 1

  local file allowed match
  while IFS= read -r file; do
    match=false
    for allowed in "${NON_SITE_PATHS[@]}"; do
      if [ "$file" = "$allowed" ]; then
        match=true
        break
      fi
    done
    if [ "$match" != "true" ]; then
      echo "[netlify-ignore] Site-relevant change: $file"
      return 1
    fi
  done <<< "$changed"
  return 0
}

if is_production && only_non_site_changes; then
  echo "[netlify-ignore] Skipping production build: only healthz-monitor state changed between $CACHED_COMMIT_REF and $COMMIT_REF"
  exit 0
fi

echo "[netlify-ignore] Proceeding with build"
exit 1
