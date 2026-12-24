#!/bin/sh
# Prepares a fresh checkout or git worktree for development and testing:
# installs dependencies, builds all packages, and downloads the H5P core files,
# the content type cache and the Hub example content used by the tests.
# Steps whose result is already present are skipped, so it is cheap to run
# repeatedly (it is called by the Claude Code SessionStart hook).
set -e
cd "$(dirname "$0")/.."

# Check for npm's install marker instead of the directory: tools like vitest
# create node_modules/.vite in a fresh worktree, which would fake an install.
if [ ! -f node_modules/.package-lock.json ]; then
    npm ci
fi

if [ ! -d packages/h5p-server/build ] || \
    [ ! -f test/data/content-type-cache/real-content-types.json ]; then
    npm run setup
fi

# Always run this: it only downloads packages that are missing, so it also
# completes a download that was interrupted.
npm run download:content
