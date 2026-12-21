#!/bin/sh
# The fast gate every commit that touches the app passes (about 20 s): types, unit tests, public text, docs and
# folder walls. CI runs the same plus end to end and budgets, but only on push, and nothing is pushed without the
# owner's word, so without this an agent could commit code that does not even type-check. Installed as the clone's
# pre-commit hook by scripts/install-gate.sh; skipping it (--no-verify) is forbidden by AGENTS.md.
set -e
root="$(git rev-parse --show-toplevel)"
git diff --cached --name-only | grep -q '^app/' || exit 0
cd "$root/app"
fail() { echo "gate: $1 failed. Fix it, then commit again." >&2; exit 1; }
npx tsc --noEmit -p . || fail "types (npx tsc --noEmit -p .)"
npx vitest run --reporter=dot >/tmp/vicaria-gate.$$ 2>&1 || { tail -40 /tmp/vicaria-gate.$$ >&2; rm -f /tmp/vicaria-gate.$$; fail "unit tests (npm test)"; }
rm -f /tmp/vicaria-gate.$$
node scripts/public-text.mjs >/dev/null || fail "public text (node scripts/public-text.mjs)"
node scripts/docs-check.mjs >/dev/null || fail "docs (node scripts/docs-check.mjs)"
node scripts/arch-check.mjs >/dev/null || fail "folder walls (node scripts/arch-check.mjs)"
echo "gate ok"
