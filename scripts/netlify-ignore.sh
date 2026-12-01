#!/bin/bash
# Netlify ignore script — exit 0 to skip build, exit 1 to build.
#
# Skips deploy preview builds for hive snapshot branches.
#
# Anything else (including any doubt) means build.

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

echo "[netlify-ignore] Proceeding with build"
exit 1
