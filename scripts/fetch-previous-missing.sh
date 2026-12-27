#!/usr/bin/env bash
# Fetches the list of missing screenings the CinemaGuide comparison uploaded the
# last time it ran against an earlier release, for
# compare-cinemaguide-screenings.js to tell a screening missing twice in a row
# from one that is only new.
#
# Usage: fetch-previous-missing.sh <current-release-tag> <output-file>
#
# A run against the same release is passed over: it would see the same gaps, so
# it says nothing about whether our next retrieve filled them. With no earlier
# run to read, the file says so (a null release) rather than being left out, and
# an API or download failure fails the script.
#
# Env: GH_TOKEN (actions: read), GITHUB_REPOSITORY, GITHUB_REF_NAME

set -euo pipefail

current_release=$1
output=$2
artifact=cinemaguide-missing

mkdir -p "$(dirname "$output")"

ids=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$artifact&per_page=100" |
  jq -r --arg branch "$GITHUB_REF_NAME" '
    [.artifacts[] | select((.expired | not) and .workflow_run.head_branch == $branch)]
    | sort_by(.created_at) | reverse | .[:10][].id')

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

for id in $ids; do
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > "$work/$id.zip"
  unzip -p "$work/$id.zip" "$artifact.json" > "$work/$id.json"
  release=$(jq -r '.release' "$work/$id.json")
  if [ "$release" != "$current_release" ]; then
    cp "$work/$id.json" "$output"
    echo "Comparing with the run against $release ($(jq '.missing | length' "$output") missing)"
    exit 0
  fi
done

echo "::warning::No earlier CinemaGuide comparison to compare with, so every missing screening counts as new"
echo '{ "release": null, "missing": [] }' > "$output"
