#!/usr/bin/env bash
# The whole suite: types, unit, spec, build, every e2e, budgets. Prints SUITEFAIL lines for failures.
set -x
# listen.e2e needs VIC_STUDIO: a folder with the Studio voice's files (default: where the Mac app keeps them); firstrun.e2e
# needs VIC_GEMMA and VIC_WHISPER (default: a models folder two levels above the repository, laid out as on Hugging Face)
cd "$(dirname "$0")/.."
# Portable: macOS has no timeout(1); use perl's alarm. Java may live in a user folder (no Homebrew).
command -v timeout >/dev/null || timeout() { perl -e 'alarm shift; exec @ARGV' "$@"; }
[ -z "${JAVA_HOME:-}" ] && [ -d "$HOME/.local/jre" ] && JAVA_HOME=$(ls -d "$HOME"/.local/jre/*/Contents/Home 2>/dev/null | head -1) && export PATH="$JAVA_HOME/bin:$PATH"
node scripts/public-text.mjs || echo "SUITEFAIL public-text"
node scripts/docs-check.mjs || echo "SUITEFAIL docs-check"
node scripts/arch-check.mjs || echo "SUITEFAIL arch-check"
npx tsc --noEmit -p . || echo "SUITEFAIL tsc"
npm test >/tmp/unit.log 2>&1 && tail -5 /tmp/unit.log || echo "SUITEFAIL unit"
spec/check.sh > /tmp/tlc.log 2>&1 && tail -2 /tmp/tlc.log || echo "SUITEFAIL tlc"
VIC_BASE=/vicaria/next/ npm run build > /tmp/build.log 2>&1 || echo "SUITEFAIL build"
node e2e/all.mjs || echo "SUITEFAIL e2e"
timeout 900 node bench/run.mjs --json /tmp/bench.json 2>&1 | tail -12; [ ${PIPESTATUS[0]} = 0 ] || echo "SUITEFAIL budgets"
# again in Playwright's WebKit with an iPad profile (install: npx playwright install webkit)
VIC_ENGINE=webkit node e2e/all.mjs || echo "SUITEFAIL webkit"
echo ALLDONE
